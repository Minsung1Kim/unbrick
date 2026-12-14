import {
  STAGE3_HEURISTIC_V0,
  evaluateUnitEconomics,
  round2,
} from '../economics/engine';
import {
  USER_SETTINGS_SELECT,
  mapUserSettingsRow,
  type UserSettingsRow,
} from '../economics/settings';
import {
  getEbayItemDetail,
  searchEbayWatchlist,
  type NormalizedEbaySummary,
} from '../integrations/ebay';
import {
  triageListingWithGemini,
  type InlineImageInput,
  type Stage2Diagnosis,
} from '../integrations/gemini';
import {
  getOrFetchIfixitGuide,
  type IfixitGuideRecord,
} from '../integrations/ifixit';
import {
  getStage1PassThreshold,
  isModalConfigured,
  scoreStage1WithModal,
  scoreStage3WithModal,
} from '../integrations/modal';
import {
  canonicalizeSkuForCompCache,
  getOrFetchSoldComps,
  mapCompCacheRow,
  type CompCacheData,
  type CompCacheDbRow,
} from '../integrations/soldcomps';
import { createAdminClient } from '../supabase/admin';
import type {
  DeviceCategory,
  ExitChannel,
  ListingStatus,
  UserGuardrailSettings,
} from '../types/domain';
import {
  EBAY_PENDING_FIXTURES,
  type PipelineListingCandidate,
} from './ebay-fixtures';

export type PipelineSourceMode = 'auto' | 'fixture' | 'live';

export interface RunVerticalSliceParams {
  userId: string;
  limit?: number;
  maxSoldCompsCalls?: number;
  sourceMode?: PipelineSourceMode;
}

export interface VerticalSliceSummary {
  sourceMode: 'fixture' | 'live';
  processedCount: number;
  skippedDuplicates: number;
  buyCandidates: number;
  needsVerify: number;
  stage1Rejected: number;
  stage2Rejected: number;
  soldCompsCallsUsed: number;
  compSkippedForQuotaCap: number;
  compSkippedForPreBudget: number;
  ifixitHits: number;
  errors: string[];
}

export function resolvePipelineSourceMode(
  requested: PipelineSourceMode = 'auto',
): 'fixture' | 'live' {
  if (requested === 'fixture') {
    return 'fixture';
  }
  const hasEbayKeys = Boolean(
    process.env.EBAY_CLIENT_ID?.trim() &&
      process.env.EBAY_CLIENT_SECRET?.trim(),
  );
  if (requested === 'live') {
    return hasEbayKeys ? 'live' : 'fixture';
  }
  return hasEbayKeys ? 'live' : 'fixture';
}

function determineListingStatus(
  diagnosis: Stage2Diagnosis,
  passesAllGuardrails: boolean,
): ListingStatus {
  if (
    diagnosis.hard_disqualifiers.length > 0 ||
    diagnosis.repair_tier !== 'tier_1_modular'
  ) {
    return 'stage2_rejected';
  }
  if (passesAllGuardrails) {
    return 'buy_candidate';
  }
  if (
    diagnosis.seller_questions.length > 0 &&
    (diagnosis.predicted_fault_code === 'untested_no_charger' ||
      diagnosis.powers_on_evidence === null)
  ) {
    return 'needs_verify';
  }
  return 'stage2_rejected';
}

async function fetchLiveCandidates(
  userId: string,
  limit: number,
  userSettings: UserGuardrailSettings,
  summary: VerticalSliceSummary,
): Promise<PipelineListingCandidate[]> {
  const supabase = createAdminClient();
  const { data: watchlists } = await supabase
    .from('watchlists')
    .select(
      'id, category, query_text, external_category_id, max_ask_price, last_polled_at',
    )
    .eq('user_id', userId)
    .eq('source', 'ebay')
    .eq('is_active', true)
    .limit(10);

  const rules =
    watchlists && watchlists.length > 0
      ? [...(watchlists as Array<{
          id: string;
          category: DeviceCategory;
          query_text: string;
          external_category_id: string | null;
          max_ask_price: number | string;
          last_polled_at?: string | null;
        }>)].sort((a, b) => {
          const aTime = a.last_polled_at ? Date.parse(a.last_polled_at) : 0;
          const bTime = b.last_polled_at ? Date.parse(b.last_polled_at) : 0;
          return aTime - bTime;
        })
      : [
          {
            id: null as string | null,
            category: 'laptop' as DeviceCategory,
            query_text: 'ThinkPad',
            external_category_id: null,
            max_ask_price: userSettings.maxBuyInBudget,
            last_polled_at: null,
          },
        ];

  const perRuleFetch = Math.min(
    25,
    Math.max(4, Math.ceil((limit * 2) / rules.length)),
  );
  const buckets = await Promise.all(
    rules.map(async (rule) => {
      try {
        const searchRes = await searchEbayWatchlist({
          queryText: rule.query_text,
          category: rule.category,
          categoryId: rule.external_category_id ?? undefined,
          maxAskPrice: Number(rule.max_ask_price),
          zipCode: userSettings.zipCode,
          limit: perRuleFetch,
        });
        return searchRes.items.map((itemSummary) => ({
          summary: itemSummary,
          category: rule.category,
          watchlistId: rule.id,
        }));
      } catch (err) {
        summary.errors.push(
          `eBay watchlist search failed (${rule.category}): ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
        return [];
      }
    }),
  );

  // Interleave round-robin across all active watchlists so every category is represented.
  const rawPool: Array<{
    summary: NormalizedEbaySummary;
    category: DeviceCategory;
    watchlistId: string | null;
  }> = [];
  const seenExternalIds = new Set<string>();
  const maxBucketLen = Math.max(0, ...buckets.map((b) => b.length));

  for (let idx = 0; idx < maxBucketLen; idx += 1) {
    for (const bucket of buckets) {
      const item = bucket[idx];
      if (!item || seenExternalIds.has(item.summary.externalId)) continue;
      seenExternalIds.add(item.summary.externalId);
      rawPool.push(item);
    }
  }

  if (rawPool.length === 0) {
    return [];
  }

  // Deduplicate against existing DB listings before slicing to `limit` & running Modal Stage 1.
  const { data: existingRows } = await supabase
    .from('listings')
    .select('external_id')
    .eq('user_id', userId)
    .eq('source', 'ebay')
    .in(
      'external_id',
      rawPool.map((p) => p.summary.externalId),
    );
  const existingIds = new Set(
    ((existingRows ?? []) as Array<{ external_id: string }>).map(
      (r) => r.external_id,
    ),
  );

  const unseenPool = rawPool.filter(
    (p) => !existingIds.has(p.summary.externalId),
  );
  const pass1Items =
    unseenPool.length > 0
      ? unseenPool.slice(0, limit)
      : rawPool.slice(0, limit);

  const stage1MetaById = new Map<
    string,
    { label: string; passProb: number; pass: boolean }
  >();

  if (isModalConfigured()) {
    const uncachedItems = pass1Items.filter(
      (p) => !existingIds.has(p.summary.externalId),
    );
    if (uncachedItems.length > 0) {
      try {
        const s1Res = await scoreStage1WithModal(
          uncachedItems.map((p) => ({
            category: p.category,
            title: p.summary.title,
            condition_desc: p.summary.conditionLabel,
            description: p.summary.shortDescription,
          })),
          getStage1PassThreshold(),
        );
        uncachedItems.forEach((entry, idx) => {
          const pred = s1Res.predictions[idx];
          if (pred) {
            stage1MetaById.set(entry.summary.externalId, {
              label: pred.predicted_label,
              passProb: pred.pass_prob,
              pass: pred.pass_stage1,
            });
          }
        });
      } catch (modalErr) {
        summary.errors.push(
          `Modal Stage 1 pre-filter skipped: ${
            modalErr instanceof Error ? modalErr.message : String(modalErr)
          }`,
        );
      }
    }
  }

  const collected: PipelineListingCandidate[] = [];

  for (const entry of pass1Items) {
    const itemSummary = entry.summary;
    const s1 = stage1MetaById.get(itemSummary.externalId);

    if (s1 && !s1.pass) {
      // Persist Stage 1 reject without hydrating Pass 2 or calling Gemini/SoldComps.
      await supabase.from('listings').upsert(
        {
          user_id: userId,
          watchlist_id: entry.watchlistId,
          source: 'ebay',
          external_id: itemSummary.externalId,
          source_url: itemSummary.sourceUrl,
          category: entry.category,
          title: itemSummary.title,
          raw_description: itemSummary.shortDescription ?? '',
          condition_label: itemSummary.conditionLabel,
          buying_format: itemSummary.buyingFormat,
          ask_price: itemSummary.askPrice,
          inbound_shipping: itemSummary.inboundShipping,
          bid_count: itemSummary.bidCount,
          ends_at: itemSummary.endsAt,
          seller_username: itemSummary.sellerUsername,
          seller_feedback_score: itemSummary.sellerFeedbackScore,
          seller_feedback_pct: itemSummary.sellerFeedbackPct,
          returns_accepted: false,
          image_urls: itemSummary.imageUrls,
          status: 'stage1_rejected',
          stage1_label: s1.label,
          stage1_pass_prob: Number(s1.passProb.toFixed(4)),
          is_demo: false,
        },
        { onConflict: 'user_id,source,external_id', ignoreDuplicates: true },
      );
      summary.stage1Rejected += 1;
      continue;
    }

    let descriptionText = itemSummary.shortDescription ?? '';
    let returnsAccepted = false;
    let mergedImages = itemSummary.imageUrls;

    try {
      const detail = await getEbayItemDetail(itemSummary.externalId);
      descriptionText = detail.descriptionText || descriptionText;
      returnsAccepted = detail.returnsAccepted;
      if (detail.additionalImages.length > 0) {
        mergedImages = Array.from(
          new Set([...itemSummary.imageUrls, ...detail.additionalImages]),
        );
      }
    } catch {
      // Proceed gracefully with Pass 1 summary when Pass 2 detail hydration fails.
    }

    collected.push({
      ...itemSummary,
      source: 'ebay',
      watchlistId: entry.watchlistId,
      imageUrls: mergedImages,
      category: entry.category,
      descriptionText,
      returnsAccepted,
      stage1Label: s1?.label ?? null,
      stage1PassProb:
        s1 !== undefined ? Number(s1.passProb.toFixed(4)) : null,
    });
  }

  return collected;
}

async function getValidCachedComp(
  canonicalSkuKey: string,
): Promise<CompCacheData | null> {
  const supabase = createAdminClient();
  const { data: row, error } = await supabase
    .from('comp_cache')
    .select(
      'sku_key, category, query_used, sample_size, non_boa_count, working_median_price, working_p25_price, working_p75_price, part_out_floor_est, raw_comp_stats, source_provider, fetched_at, expires_at',
    )
    .eq('sku_key', canonicalSkuKey)
    .gt('expires_at', new Date().toISOString())
    .maybeSingle();

  if (error || !row) {
    return null;
  }

  return mapCompCacheRow(row as CompCacheDbRow);
}

export interface EvaluateCandidateResult {
  listingId: string;
  nextStatus: ListingStatus;
  diagnosis: Stage2Diagnosis;
  estPartsCostTotal: number;
  ifixitGuide: IfixitGuideRecord | null;
  compData: CompCacheData | null;
  valuation: ReturnType<typeof evaluateUnitEconomics> | null;
  predictedExitP20: number | null;
  predictedExitP80: number | null;
  pFixCalibrated: number | null;
  modelVersion: string | null;
  soldCompsApiCallMade: boolean;
  skippedCompForCap: boolean;
  skippedCompForPreBudget: boolean;
  ifixitHit: boolean;
  warnings: string[];
}

export async function evaluateAndPersistCandidate(params: {
  supabase: ReturnType<typeof createAdminClient>;
  userId: string;
  userSettings: UserGuardrailSettings;
  candidate: PipelineListingCandidate;
  existingListingId?: string;
  canCallSoldComps: boolean;
  inlineImages?: InlineImageInput[];
  channelOverride?: ExitChannel;
}): Promise<EvaluateCandidateResult> {
  const { supabase, candidate, userSettings } = params;
  const candidateSource = candidate.source ?? 'ebay';
  const warnings: string[] = [];
  let listingId = params.existingListingId;

  if (!listingId) {
    const { data: insertedListing, error: insertErr } = await supabase
      .from('listings')
      .insert({
        user_id: params.userId,
        watchlist_id: candidate.watchlistId ?? null,
        source: candidateSource,
        external_id: candidate.externalId,
        source_url: candidate.sourceUrl,
        category: candidate.category,
        title: candidate.title,
        raw_description: candidate.descriptionText,
        condition_label: candidate.conditionLabel,
        buying_format: candidate.buyingFormat,
        ask_price: candidate.askPrice,
        inbound_shipping: candidate.inboundShipping,
        bid_count: candidate.bidCount,
        ends_at: candidate.endsAt,
        seller_username: candidate.sellerUsername,
        seller_feedback_score: candidate.sellerFeedbackScore,
        seller_feedback_pct: candidate.sellerFeedbackPct,
        returns_accepted: candidate.returnsAccepted,
        image_urls: candidate.imageUrls,
        status: 'ingested',
        stage1_label: candidate.stage1Label ?? null,
        stage1_pass_prob: candidate.stage1PassProb ?? null,
        is_demo: false,
      })
      .select('id')
      .single();

    if (insertErr || !insertedListing) {
      throw new Error(insertErr?.message ?? 'Failed to insert listing row.');
    }
    listingId = (insertedListing as { id: string }).id;
  }

  const triage = await triageListingWithGemini({
    title: candidate.title,
    categoryHint: candidate.category,
    conditionLabel: candidate.conditionLabel,
    askPrice: candidate.askPrice,
    inboundShipping: candidate.inboundShipping,
    descriptionText: candidate.descriptionText,
    shortDescription: candidate.shortDescription,
    imageUrls: candidate.imageUrls,
    inlineImages: params.inlineImages,
  });

  const { diagnosis } = triage;
  const estPartsCostTotal = round2(
    diagnosis.est_parts_needed.reduce(
      (sum, part) => sum + part.est_cost_usd,
      0,
    ),
  );

  const isTier1Clean =
    diagnosis.repair_tier === 'tier_1_modular' &&
    diagnosis.hard_disqualifiers.length === 0;

  const canonicalSkuKey = canonicalizeSkuForCompCache(
    diagnosis.normalized_sku_key,
  );

  let ifixitGuide: IfixitGuideRecord | null = null;
  let ifixitGuideId: number | null = null;
  let compData: CompCacheData | null = null;
  let skippedCompForCap = false;
  let skippedCompForPreBudget = false;
  let soldCompsApiCallMade = false;
  let ifixitHit = false;

  if (isTier1Clean) {
    try {
      const guide = await getOrFetchIfixitGuide(diagnosis.ifixit_search_query);
      if (guide) {
        ifixitGuide = guide;
        ifixitGuideId = guide.guideId;
        ifixitHit = true;
      }
    } catch (ifixitError) {
      warnings.push(
        `iFixit lookup skipped for ${candidate.externalId}: ${
          ifixitError instanceof Error
            ? ifixitError.message
            : String(ifixitError)
        }`,
      );
    }

    const cachedComp = await getValidCachedComp(canonicalSkuKey);
    if (cachedComp) {
      compData = cachedComp;
    } else {
      const effectiveBuyInCap =
        userSettings.categoryBudgetOverrides[diagnosis.category] ??
        userSettings.maxBuyInBudget;
      const totalAcquisitionCost =
        candidate.askPrice + candidate.inboundShipping;
      const endMs = candidate.endsAt
        ? new Date(candidate.endsAt).getTime()
        : NaN;
      const isExpired =
        candidate.endsAt && Number.isFinite(endMs)
          ? endMs <= Date.now()
          : false;

      if (totalAcquisitionCost > effectiveBuyInCap || isExpired) {
        skippedCompForPreBudget = true;
      } else if (params.canCallSoldComps) {
        const compRes = await getOrFetchSoldComps({
          skuKey: canonicalSkuKey,
          normalizedModel: diagnosis.normalized_model,
          category: diagnosis.category,
        });
        if (compRes.source === 'api') {
          soldCompsApiCallMade = true;
        }
        compData = compRes.data;
      } else {
        skippedCompForCap = true;
      }
    }
  }

  const { error: diagErr } = await supabase.from('diagnoses').upsert(
    {
      listing_id: listingId,
      user_id: params.userId,
      schema_version: diagnosis.schema_version,
      llm_model_id: triage.llmModelId,
      normalized_model: diagnosis.normalized_model,
      normalized_sku_key: diagnosis.normalized_sku_key,
      predicted_fault_code: diagnosis.predicted_fault_code,
      fault_summary: diagnosis.fault_summary,
      repair_tier: diagnosis.repair_tier,
      hard_disqualifiers: diagnosis.hard_disqualifiers,
      visual_red_flags: diagnosis.visual_red_flags,
      has_power_cord: diagnosis.has_power_cord,
      powers_on_evidence: diagnosis.powers_on_evidence,
      est_parts_needed: diagnosis.est_parts_needed,
      est_parts_cost_total: estPartsCostTotal,
      est_repair_hours: diagnosis.est_repair_hours,
      seller_questions: diagnosis.seller_questions,
      ifixit_guide_id: ifixitGuideId,
      llm_confidence: Number(diagnosis.confidence.toFixed(3)),
      raw_json: triage.rawJson,
      is_demo: false,
    },
    { onConflict: 'listing_id' },
  );

  if (diagErr) {
    throw new Error(`Failed to persist diagnosis: ${diagErr.message}`);
  }

  let nextStatus: ListingStatus;
  let valuation: ReturnType<typeof evaluateUnitEconomics> | null = null;
  let predictedExitP20: number | null = null;
  let predictedExitP80: number | null = null;
  let pFixCalibrated: number | null = null;
  let modelVersion: string | null = null;

  if (!isTier1Clean || skippedCompForPreBudget) {
    nextStatus = 'stage2_rejected';
  } else if (
    skippedCompForCap ||
    !compData ||
    compData.workingMedianPrice <= 0
  ) {
    nextStatus = 'needs_verify';
  } else {
    const workingMedian = compData.workingMedianPrice;
    const heuristic = STAGE3_HEURISTIC_V0(diagnosis.repair_tier, workingMedian);

    const featureSnapshot = {
      category: diagnosis.category,
      normalized_sku_key: diagnosis.normalized_sku_key,
      canonical_comp_sku_key: compData.skuKey,
      repair_tier: diagnosis.repair_tier,
      predicted_fault_code: diagnosis.predicted_fault_code,
      est_parts_cost_total: estPartsCostTotal,
      est_parts_count: diagnosis.est_parts_needed.length,
      est_repair_hours: diagnosis.est_repair_hours,
      ask_price: candidate.askPrice,
      inbound_shipping: candidate.inboundShipping,
      working_median_price: workingMedian,
      source: candidateSource,
      buying_format: candidate.buyingFormat,
      bid_count: candidate.bidCount,
      seller_feedback_score: candidate.sellerFeedbackScore,
      seller_feedback_pct: candidate.sellerFeedbackPct,
      returns_accepted: candidate.returnsAccepted,
      photo_count:
        candidate.imageUrls.length + (params.inlineImages?.length ?? 0),
      visual_red_flags: diagnosis.visual_red_flags,
      has_power_cord: diagnosis.has_power_cord,
      powers_on_evidence: diagnosis.powers_on_evidence,
      llm_confidence: diagnosis.confidence,
      working_p25_price: compData.workingP25Price,
      working_p75_price: compData.workingP75Price,
      comp_sample_size: compData.sampleSize,
      non_boa_count: compData.nonBoaCount,
      comp_source_provider: compData.sourceProvider,
    };

    modelVersion = heuristic.modelVersion;
    let isBootstrapPrior = true;
    pFixCalibrated = heuristic.pFixCalibrated;
    let predictedExitPrice = heuristic.predictedExitPrice;
    predictedExitP20 =
      compData.workingP20Price !== null && compData.workingP20Price > 0
        ? round2(0.95 * compData.workingP20Price)
        : null;
    predictedExitP80 =
      compData.workingP80Price !== null && compData.workingP80Price > 0
        ? round2(0.95 * compData.workingP80Price)
        : null;

    if (isModalConfigured()) {
      try {
        const modalStage3 = await scoreStage3WithModal([featureSnapshot]);
        const pred = modalStage3.predictions[0];
        if (pred) {
          modelVersion = modalStage3.model_version || 'stage3_v1';
          isBootstrapPrior = false;
          pFixCalibrated = Math.min(1, Math.max(0, pred.p_fix));
          predictedExitPrice = round2(workingMedian * pred.exit_ratio_p50);
          predictedExitP20 = round2(workingMedian * pred.exit_ratio_p20);
          predictedExitP80 = round2(workingMedian * pred.exit_ratio_p80);
        }
      } catch (modalErr) {
        warnings.push(
          `Modal Stage 3 fallback to heuristic_v0 for ${candidate.externalId}: ${
            modalErr instanceof Error ? modalErr.message : String(modalErr)
          }`,
        );
      }
    }

    const econ = evaluateUnitEconomics(
      {
        category: diagnosis.category,
        askPrice: candidate.askPrice,
        inboundShipping: candidate.inboundShipping,
        estPartsCostTotal,
        estRepairHours: diagnosis.est_repair_hours,
        workingMedianPrice: workingMedian,
        predictedExitPrice,
        pFixCalibrated,
        partOutFloorEst: compData.partOutFloorEst,
        channelOverride: params.channelOverride,
        hardDisqualifiers: diagnosis.hard_disqualifiers,
        repairTier: diagnosis.repair_tier,
      },
      userSettings,
    );
    valuation = econ;

    nextStatus = determineListingStatus(diagnosis, econ.passesAllGuardrails);

    const clampedCostRatio = Number.isFinite(econ.costToMedianRatio)
      ? Math.min(9.9999, Number(econ.costToMedianRatio.toFixed(4)))
      : 9.9999;

    const { error: valErr } = await supabase.from('valuations').upsert(
      {
        listing_id: listingId,
        user_id: params.userId,
        comp_sku_key: compData.skuKey,
        working_median_price: workingMedian,
        predicted_exit_price: predictedExitPrice,
        predicted_exit_p20: predictedExitP20,
        predicted_exit_p80: predictedExitP80,
        p_fix_calibrated: pFixCalibrated,
        target_channel: econ.targetChannel,
        est_channel_fee: econ.estChannelFee,
        est_outbound_shipping: econ.estOutboundShipping,
        net_payout_working: econ.netPayoutWorking,
        salvage_gross_est: econ.salvageGrossEst,
        salvage_net_floor: econ.salvageNetFloor,
        total_acquisition_cost: econ.totalAcquisitionCost,
        total_fix_cost: econ.totalFixCost,
        cost_to_median_ratio: clampedCostRatio,
        profit_if_fixed: econ.profitIfFixed,
        profit_if_failed: econ.profitIfFailed,
        expected_profit_ev: econ.expectedProfitEv,
        max_safe_bid: econ.maxSafeBid,
        binding_constraint: econ.bindingConstraint,
        effective_hourly_ev: econ.effectiveHourlyEv,
        passes_all_guardrails: econ.passesAllGuardrails,
        failed_guardrails: econ.failedGuardrails,
        is_demo: false,
      },
      { onConflict: 'listing_id' },
    );

    if (valErr) {
      throw new Error(`Failed to persist valuation: ${valErr.message}`);
    }

    const { error: deletePredErr } = await supabase
      .from('model_predictions')
      .delete()
      .eq('listing_id', listingId)
      .eq('model_version', modelVersion);

    if (deletePredErr) {
      throw new Error(
        `Failed to clear prior model predictions: ${deletePredErr.message}`,
      );
    }

    const { error: predErr } = await supabase.from('model_predictions').insert([
      {
        listing_id: listingId,
        user_id: params.userId,
        model_name: 'fix_prob',
        model_version: modelVersion,
        feature_snapshot: featureSnapshot,
        predicted_value: pFixCalibrated,
        is_bootstrap_prior: isBootstrapPrior,
        is_demo: false,
      },
      {
        listing_id: listingId,
        user_id: params.userId,
        model_name: 'exit_price',
        model_version: modelVersion,
        feature_snapshot: featureSnapshot,
        predicted_value: predictedExitPrice,
        is_bootstrap_prior: isBootstrapPrior,
        is_demo: false,
      },
    ]);

    if (predErr) {
      throw new Error(
        `Failed to persist model_predictions: ${predErr.message}`,
      );
    }
  }

  const { error: statusErr } = await supabase
    .from('listings')
    .update({
      status: nextStatus,
      category: diagnosis.category,
    })
    .eq('id', listingId);

  if (statusErr) {
    throw new Error(`Failed to update listing status: ${statusErr.message}`);
  }

  return {
    listingId,
    nextStatus,
    diagnosis,
    estPartsCostTotal,
    ifixitGuide,
    compData,
    valuation,
    predictedExitP20,
    predictedExitP80,
    pFixCalibrated,
    modelVersion,
    soldCompsApiCallMade,
    skippedCompForCap,
    skippedCompForPreBudget,
    ifixitHit,
    warnings,
  };
}

/**
 * Executes the end-to-end vertical slice for an authenticated operator:
 * candidate fetch -> deduplication -> Gemini Stage 2 triage -> Tier-1 + pre-econ
 * gated iFixit & SoldComps enrichment -> deterministic Stage 3 valuation & audit log.
 */
export async function runVerticalSlice(
  params: RunVerticalSliceParams,
): Promise<VerticalSliceSummary> {
  const limit = Math.min(Math.max(1, Math.trunc(params.limit ?? 8)), 25);
  const maxSoldCompsCalls = Math.max(
    0,
    Math.trunc(params.maxSoldCompsCalls ?? 3),
  );
  const sourceMode = resolvePipelineSourceMode(params.sourceMode ?? 'auto');

  const supabase = createAdminClient();

  const { data: settingsRow } = await supabase
    .from('user_settings')
    .select(USER_SETTINGS_SELECT)
    .eq('user_id', params.userId)
    .maybeSingle();

  const userSettings = mapUserSettingsRow(
    settingsRow as Partial<UserSettingsRow> | null,
    params.userId,
  );

  const summary: VerticalSliceSummary = {
    sourceMode,
    processedCount: 0,
    skippedDuplicates: 0,
    buyCandidates: 0,
    needsVerify: 0,
    stage1Rejected: 0,
    stage2Rejected: 0,
    soldCompsCallsUsed: 0,
    compSkippedForQuotaCap: 0,
    compSkippedForPreBudget: 0,
    ifixitHits: 0,
    errors: [],
  };

  const candidates =
    sourceMode === 'live'
      ? await fetchLiveCandidates(params.userId, limit, userSettings, summary)
      : EBAY_PENDING_FIXTURES.slice(0, limit);

  if (candidates.length === 0) {
    return summary;
  }

  const externalIds = candidates.map((c) => c.externalId);
  const { data: existingListings, error: existingErr } = await supabase
    .from('listings')
    .select('id, external_id, status')
    .eq('user_id', params.userId)
    .eq('source', 'ebay')
    .in('external_id', externalIds);

  if (existingErr) {
    throw new Error(`Failed to check duplicate listings: ${existingErr.message}`);
  }

  const existingByExternalId = new Map<
    string,
    { id: string; status: string }
  >();
  for (const row of (existingListings ?? []) as Array<{
    id: string;
    external_id: string;
    status: string;
  }>) {
    existingByExternalId.set(row.external_id, {
      id: row.id,
      status: row.status,
    });
  }

  for (const candidate of candidates) {
    const existing = existingByExternalId.get(candidate.externalId);
    if (existing && existing.status !== 'ingested') {
      summary.skippedDuplicates += 1;
      continue;
    }

    try {
      const outcome = await evaluateAndPersistCandidate({
        supabase,
        userId: params.userId,
        userSettings,
        candidate,
        existingListingId: existing?.id,
        canCallSoldComps: summary.soldCompsCallsUsed < maxSoldCompsCalls,
      });

      if (outcome.soldCompsApiCallMade) summary.soldCompsCallsUsed += 1;
      if (outcome.skippedCompForCap) summary.compSkippedForQuotaCap += 1;
      if (outcome.skippedCompForPreBudget) summary.compSkippedForPreBudget += 1;
      if (outcome.ifixitHit) summary.ifixitHits += 1;
      if (outcome.warnings.length > 0) summary.errors.push(...outcome.warnings);

      summary.processedCount += 1;
      if (outcome.nextStatus === 'buy_candidate') {
        summary.buyCandidates += 1;
      } else if (outcome.nextStatus === 'needs_verify') {
        summary.needsVerify += 1;
      } else {
        summary.stage2Rejected += 1;
      }
    } catch (itemError) {
      summary.errors.push(
        `${candidate.externalId}: ${
          itemError instanceof Error ? itemError.message : String(itemError)
        }`,
      );
    }
  }

  return summary;
}

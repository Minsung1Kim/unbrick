import { cookies } from 'next/headers';
import { createClient } from '@/lib/supabase/server';
import {
  USER_SETTINGS_SELECT,
  mapUserSettingsRow,
  type UserSettingsRow,
} from '@/lib/economics/settings';
import {
  DEMO_COOKIE_NAME,
  DEMO_USER_ID,
  type DealFeedRow,
  type DeviceCategory,
  type ExitChannel,
  type IfixitToolRef,
  type ListingSource,
  type RepairTier,
} from '@/lib/types/domain';
import { DealsFeedClient } from '@/components/deals/deals-feed-client';

type JoinedRow<T> = T | T[] | null | undefined;

function unwrapOne<T>(value: JoinedRow<T>): T | null {
  if (!value) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

interface RawIfixitJoin {
  guide_id: number;
  title: string;
  difficulty: string;
  guide_url: string;
  tools: IfixitToolRef[] | null;
}

interface RawDiagnosisJoin {
  normalized_model: string;
  predicted_fault_code: string;
  fault_summary: string;
  repair_tier: RepairTier;
  hard_disqualifiers: string[] | null;
  visual_red_flags: {
    missing_screws?: boolean;
    pry_marks?: boolean;
    liquid_damage?: boolean;
    crushed_frame?: boolean;
    prior_repair_attempt?: boolean;
  } | null;
  est_parts_cost_total: number | string;
  est_repair_hours: number | string;
  seller_questions: string[] | null;
  ifixit_guide_cache: JoinedRow<RawIfixitJoin>;
}

interface RawValuationJoin {
  working_median_price: number | string;
  predicted_exit_price: number | string;
  predicted_exit_p20: number | string | null;
  predicted_exit_p80: number | string | null;
  p_fix_calibrated: number | string;
  target_channel: ExitChannel | null;
  est_channel_fee: number | string;
  est_outbound_shipping: number | string;
  net_payout_working: number | string;
  salvage_net_floor: number | string;
  total_acquisition_cost: number | string;
  total_fix_cost: number | string;
  profit_if_fixed: number | string;
  profit_if_failed: number | string;
  expected_profit_ev: number | string;
  max_safe_bid: number | string;
  binding_constraint: 'budget' | 'cost_ratio' | 'salvage_floor' | 'min_ev';
  effective_hourly_ev: number | string;
  passes_all_guardrails: boolean;
  failed_guardrails: string[] | null;
}

interface RawListingQueryRow {
  id: string;
  source: ListingSource;
  source_url: string;
  category: DeviceCategory;
  title: string;
  ask_price: number | string;
  inbound_shipping: number | string;
  buying_format: string;
  image_urls: string[] | null;
  status: string;
  stage1_pass_prob: number | string | null;
  ingested_at: string;
  diagnoses: JoinedRow<RawDiagnosisJoin>;
  valuations: JoinedRow<RawValuationJoin>;
}

const LISTING_FEED_SELECT = `
  id,
  source,
  source_url,
  category,
  title,
  ask_price,
  inbound_shipping,
  buying_format,
  image_urls,
  status,
  stage1_pass_prob,
  ingested_at,
  diagnoses (
    normalized_model,
    predicted_fault_code,
    fault_summary,
    repair_tier,
    hard_disqualifiers,
    visual_red_flags,
    est_parts_cost_total,
    est_repair_hours,
    seller_questions,
    ifixit_guide_cache (
      guide_id,
      title,
      difficulty,
      guide_url,
      tools
    )
  ),
  valuations (
    working_median_price,
    predicted_exit_price,
    predicted_exit_p20,
    predicted_exit_p80,
    p_fix_calibrated,
    target_channel,
    est_channel_fee,
    est_outbound_shipping,
    net_payout_working,
    salvage_net_floor,
    total_acquisition_cost,
    total_fix_cost,
    profit_if_fixed,
    profit_if_failed,
    expected_profit_ev,
    max_safe_bid,
    binding_constraint,
    effective_hourly_ev,
    passes_all_guardrails,
    failed_guardrails
  )
`;

export default async function DealsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const cookieStore = await cookies();
  const isDemoMode = !user && cookieStore.get(DEMO_COOKIE_NAME)?.value === '1';
  const targetUserId = user?.id ?? (isDemoMode ? DEMO_USER_ID : null);

  const [
    { data: settingsRow },
    { data: activeListingRows },
    { data: closedListingRows },
  ] = await Promise.all([
    targetUserId
      ? supabase
          .from('user_settings')
          .select(USER_SETTINGS_SELECT)
          .eq('user_id', targetUserId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    targetUserId
      ? supabase
          .from('listings')
          .select(LISTING_FEED_SELECT)
          .eq('user_id', targetUserId)
          .in('status', [
            'buy_candidate',
            'needs_verify',
            'watching',
            'purchased',
            'ingested',
          ])
          .order('ingested_at', { ascending: false })
          .limit(100)
      : Promise.resolve({ data: [] }),
    targetUserId
      ? supabase
          .from('listings')
          .select(LISTING_FEED_SELECT)
          .eq('user_id', targetUserId)
          .in('status', ['stage2_rejected', 'stage1_rejected', 'archived'])
          .order('ingested_at', { ascending: false })
          .limit(50)
      : Promise.resolve({ data: [] }),
  ]);

  const settings = mapUserSettingsRow(
    settingsRow as Partial<UserSettingsRow> | null,
    targetUserId ?? DEMO_USER_ID,
  );

  const seenIds = new Set<string>();
  const combinedRows: RawListingQueryRow[] = [];
  for (const row of [
    ...((activeListingRows ?? []) as unknown as RawListingQueryRow[]),
    ...((closedListingRows ?? []) as unknown as RawListingQueryRow[]),
  ]) {
    if (!seenIds.has(row.id)) {
      seenIds.add(row.id);
      combinedRows.push(row);
    }
  }

  const deals: DealFeedRow[] = combinedRows.map((row) => {
    const diag = unwrapOne(row.diagnoses);
    const val = unwrapOne(row.valuations);
    const guide = diag ? unwrapOne(diag.ifixit_guide_cache) : null;

    return {
      listing: {
        id: row.id,
        source: row.source,
        sourceUrl: row.source_url,
        category: row.category,
        title: row.title,
        askPrice: Number(row.ask_price),
        inboundShipping: Number(row.inbound_shipping),
        buyingFormat: row.buying_format,
        imageUrls: row.image_urls ?? [],
        status: row.status,
        stage1PassProb:
          row.stage1_pass_prob !== null && row.stage1_pass_prob !== undefined
            ? Number(row.stage1_pass_prob)
            : null,
        ingestedAt: row.ingested_at,
      },
      diagnosis: diag
        ? {
            normalizedModel: diag.normalized_model,
            predictedFaultCode: diag.predicted_fault_code,
            faultSummary: diag.fault_summary,
            repairTier: diag.repair_tier,
            hardDisqualifiers: diag.hard_disqualifiers ?? [],
            visualRedFlags: {
              missingScrews: Boolean(diag.visual_red_flags?.missing_screws),
              pryMarks: Boolean(diag.visual_red_flags?.pry_marks),
              liquidDamage: Boolean(diag.visual_red_flags?.liquid_damage),
              crushedFrame: Boolean(diag.visual_red_flags?.crushed_frame),
              priorRepairAttempt: Boolean(
                diag.visual_red_flags?.prior_repair_attempt,
              ),
            },
            estPartsCostTotal: Number(diag.est_parts_cost_total),
            estRepairHours: Number(diag.est_repair_hours),
            sellerQuestions: diag.seller_questions ?? [],
            ifixitGuide: guide
              ? {
                  guideId: guide.guide_id,
                  title: guide.title,
                  difficulty: guide.difficulty,
                  guideUrl: guide.guide_url,
                  tools: guide.tools ?? [],
                }
              : undefined,
          }
        : null,
      valuation: val
        ? {
            workingMedianPrice: Number(val.working_median_price),
            predictedExitPrice: Number(val.predicted_exit_price),
            predictedExitP20:
              val.predicted_exit_p20 !== null &&
              val.predicted_exit_p20 !== undefined
                ? Number(val.predicted_exit_p20)
                : null,
            predictedExitP80:
              val.predicted_exit_p80 !== null &&
              val.predicted_exit_p80 !== undefined
                ? Number(val.predicted_exit_p80)
                : null,
            pFixCalibrated: Number(val.p_fix_calibrated),
            targetChannel: val.target_channel ?? undefined,
            estChannelFee: Number(val.est_channel_fee),
            estOutboundShipping: Number(val.est_outbound_shipping),
            netPayoutWorking: Number(val.net_payout_working),
            salvageNetFloor: Number(val.salvage_net_floor),
            totalAcquisitionCost: Number(val.total_acquisition_cost),
            totalFixCost: Number(val.total_fix_cost),
            profitIfFixed: Number(val.profit_if_fixed),
            profitIfFailed: Number(val.profit_if_failed),
            expectedProfitEv: Number(val.expected_profit_ev),
            maxSafeBid: Number(val.max_safe_bid),
            bindingConstraint: val.binding_constraint,
            effectiveHourlyEv: Number(val.effective_hourly_ev),
            passesAllGuardrails: val.passes_all_guardrails,
            failedGuardrails: val.failed_guardrails ?? [],
          }
        : null,
    };
  });

  const isEbayConfigured = Boolean(
    process.env.EBAY_CLIENT_ID?.trim() &&
      process.env.EBAY_CLIENT_SECRET?.trim(),
  );

  return (
    <DealsFeedClient
      deals={deals}
      settings={settings}
      isDemoMode={isDemoMode}
      isEbayConfigured={isEbayConfigured}
    />
  );
}

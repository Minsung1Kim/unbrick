import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockFrom,
  mockCreateAdminClient,
  mockTriageListingWithGemini,
  mockGetOrFetchIfixitGuide,
  mockGetOrFetchSoldComps,
  mockSearchEbayWatchlist,
  mockGetEbayItemDetail,
  mockIsModalConfigured,
  mockScoreStage1WithModal,
  mockScoreStage3WithModal,
} = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockCreateAdminClient: vi.fn(),
  mockTriageListingWithGemini: vi.fn(),
  mockGetOrFetchIfixitGuide: vi.fn(),
  mockGetOrFetchSoldComps: vi.fn(),
  mockSearchEbayWatchlist: vi.fn(),
  mockGetEbayItemDetail: vi.fn(),
  mockIsModalConfigured: vi.fn(() => false),
  mockScoreStage1WithModal: vi.fn(),
  mockScoreStage3WithModal: vi.fn(),
}));

vi.mock('../../supabase/admin', () => ({
  createAdminClient: mockCreateAdminClient,
}));

vi.mock('../../integrations/modal', () => ({
  isModalConfigured: mockIsModalConfigured,
  getStage1PassThreshold: () => 0.3,
  scoreStage1WithModal: mockScoreStage1WithModal,
  scoreStage3WithModal: mockScoreStage3WithModal,
}));

vi.mock('../../integrations/ebay', () => ({
  searchEbayWatchlist: mockSearchEbayWatchlist,
  getEbayItemDetail: mockGetEbayItemDetail,
}));

vi.mock('../../integrations/gemini', () => ({
  triageListingWithGemini: mockTriageListingWithGemini,
}));

vi.mock('../../integrations/ifixit', () => ({
  getOrFetchIfixitGuide: mockGetOrFetchIfixitGuide,
}));

vi.mock('../../integrations/soldcomps', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../integrations/soldcomps')>();
  return {
    ...actual,
    getOrFetchSoldComps: mockGetOrFetchSoldComps,
  };
});

import { runVerticalSlice } from '../vertical-slice';
import type { Stage2Diagnosis } from '../../integrations/gemini';

function makeDiagnosis(overrides: Partial<Stage2Diagnosis> = {}): Stage2Diagnosis {
  return {
    schema_version: 'v1.0',
    category: 'laptop',
    normalized_model: 'Lenovo ThinkPad T14 Gen 2',
    normalized_sku_key: 'laptop::lenovo_thinkpad_t14_gen2_i5',
    predicted_fault_code: 'cracked_screen',
    fault_summary: 'Cracked 14" FHD LCD; boots to BIOS.',
    repair_tier: 'tier_1_modular',
    hard_disqualifiers: [],
    visual_red_flags: {
      missing_screws: false,
      pry_marks: false,
      liquid_damage: false,
      crushed_frame: false,
      prior_repair_attempt: false,
    },
    has_power_cord: false,
    powers_on_evidence: true,
    est_parts_needed: [{ part_name: '14" FHD LCD Panel', est_cost_usd: 42 }],
    est_repair_hours: 1.25,
    ifixit_search_query: 'Lenovo ThinkPad T14 Gen 2',
    seller_questions: ['No BIOS password?'],
    confidence: 0.9,
    ...overrides,
  };
}

interface RecordedWrites {
  listingsInserts: Array<Record<string, unknown>>;
  listingsUpserts: Array<Record<string, unknown>>;
  listingsUpdates: Array<Record<string, unknown>>;
  diagnosesUpserts: Array<Record<string, unknown>>;
  valuationsUpserts: Array<Record<string, unknown>>;
  modelPredictionsDeletes: number;
  modelPredictionsInserts: Array<Array<Record<string, unknown>>>;
}

function setupSupabaseMock(
  userSettingsRow: Record<string, unknown> | null = null,
): RecordedWrites {
  const writes: RecordedWrites = {
    listingsInserts: [],
    listingsUpserts: [],
    listingsUpdates: [],
    diagnosesUpserts: [],
    valuationsUpserts: [],
    modelPredictionsDeletes: 0,
    modelPredictionsInserts: [],
  };

  let listingCounter = 0;

  mockFrom.mockImplementation((table: string) => {
    switch (table) {
      case 'watchlists':
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  limit: async () => ({
                    data: [
                      {
                        id: 'watchlist-uuid-1',
                        category: 'laptop',
                        query_text: 'ThinkPad',
                        external_category_id: '177',
                        max_ask_price: 200,
                      },
                    ],
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        };
      case 'user_settings':
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: userSettingsRow,
                error: null,
              }),
            }),
          }),
        };
      case 'listings':
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                in: async () => ({ data: [], error: null }),
              }),
            }),
          }),
          insert: (payload: Record<string, unknown>) => {
            writes.listingsInserts.push(payload);
            listingCounter += 1;
            const id = `listing-uuid-${listingCounter}`;
            return {
              select: () => ({
                single: async () => ({ data: { id }, error: null }),
              }),
            };
          },
          upsert: async (payload: Record<string, unknown>) => {
            writes.listingsUpserts.push(payload);
            return { error: null };
          },
          update: (payload: Record<string, unknown>) => {
            writes.listingsUpdates.push(payload);
            return {
              eq: async () => ({ error: null }),
            };
          },
        };
      case 'comp_cache':
        return {
          select: () => ({
            eq: () => ({
              gt: () => ({
                maybeSingle: async () => ({ data: null, error: null }),
              }),
            }),
          }),
        };
      case 'diagnoses':
        return {
          upsert: async (payload: Record<string, unknown>) => {
            writes.diagnosesUpserts.push(payload);
            return { error: null };
          },
        };
      case 'valuations':
        return {
          upsert: async (payload: Record<string, unknown>) => {
            writes.valuationsUpserts.push(payload);
            return { error: null };
          },
        };
      case 'model_predictions':
        return {
          delete: () => ({
            eq: () => ({
              eq: async () => {
                writes.modelPredictionsDeletes += 1;
                return { error: null };
              },
            }),
          }),
          insert: async (payload: Array<Record<string, unknown>>) => {
            writes.modelPredictionsInserts.push(payload);
            return { error: null };
          },
        };
      default:
        throw new Error(`Unexpected table mock access: ${table}`);
    }
  });

  mockCreateAdminClient.mockReturnValue({ from: mockFrom });
  return writes;
}

describe('Phase 2 Vertical Slice Pipeline', () => {
  beforeEach(() => {
    mockFrom.mockReset();
    mockCreateAdminClient.mockReset();
    mockTriageListingWithGemini.mockReset();
    mockGetOrFetchIfixitGuide.mockReset();
    mockGetOrFetchSoldComps.mockReset();
    mockSearchEbayWatchlist.mockReset();
    mockGetEbayItemDetail.mockReset();
    mockIsModalConfigured.mockReset();
    mockIsModalConfigured.mockReturnValue(false);
    mockScoreStage1WithModal.mockReset();
    mockScoreStage3WithModal.mockReset();
    delete process.env.EBAY_CLIENT_ID;
    delete process.env.EBAY_CLIENT_SECRET;
  });

  it('skips SoldComps and iFixit (0 calls) when Stage 2 outputs hard_disqualifiers or tier_2_board_level', async () => {
    const writes = setupSupabaseMock();

    mockTriageListingWithGemini
      .mockResolvedValueOnce({
        diagnosis: makeDiagnosis({
          normalized_model: 'Apple MacBook Pro 13 M1',
          normalized_sku_key: 'laptop::apple_mbp_13_m1',
          predicted_fault_code: 'activation_bios_lock',
          repair_tier: 'unfixable',
          hard_disqualifiers: ['icloud_activation_lock', 'mdm_enrolled'],
        }),
        llmModelId: 'gemini-3.5-flash-lite',
        rawJson: {},
        imagesAttached: 0,
      })
      .mockResolvedValueOnce({
        diagnosis: makeDiagnosis({
          category: 'pc_gpu',
          normalized_model: 'EVGA RTX 3070 FTW3',
          normalized_sku_key: 'pc_gpu::evga_rtx_3070_ftw3',
          predicted_fault_code: 'gpu_artifact_code43',
          repair_tier: 'tier_2_board_level',
          hard_disqualifiers: [],
        }),
        llmModelId: 'gemini-3.5-flash-lite',
        rawJson: {},
        imagesAttached: 0,
      });

    const summary = await runVerticalSlice({
      userId: 'operator-1',
      limit: 2,
      maxSoldCompsCalls: 3,
      sourceMode: 'fixture',
    });

    expect(mockGetOrFetchSoldComps).not.toHaveBeenCalled();
    expect(mockGetOrFetchIfixitGuide).not.toHaveBeenCalled();
    expect(summary.soldCompsCallsUsed).toBe(0);
    expect(summary.ifixitHits).toBe(0);
    expect(summary.stage2Rejected).toBe(2);
    expect(summary.processedCount).toBe(2);
    expect(writes.diagnosesUpserts).toHaveLength(2);
    expect(writes.valuationsUpserts).toHaveLength(0);
    expect(writes.modelPredictionsInserts).toHaveLength(0);
    expect(writes.listingsUpdates.map((u) => u.status)).toEqual([
      'stage2_rejected',
      'stage2_rejected',
    ]);
  });

  it('enforces maxSoldCompsCalls cap when multiple clean Tier-1 listings miss comp_cache', async () => {
    const writes = setupSupabaseMock();

    mockTriageListingWithGemini
      .mockResolvedValueOnce({
        diagnosis: makeDiagnosis({
          normalized_sku_key: 'laptop::thinkpad_t14_g2',
        }),
        llmModelId: 'gemini-3.5-flash-lite',
        rawJson: {},
        imagesAttached: 0,
      })
      .mockResolvedValueOnce({
        diagnosis: makeDiagnosis({
          category: 'pc_gpu',
          normalized_model: 'ASUS ROG Strix RTX 3080 10GB',
          normalized_sku_key: 'pc_gpu::asus_strix_rtx3080_10gb',
          predicted_fault_code: 'cooling_fan_thermal',
        }),
        llmModelId: 'gemini-3.5-flash-lite',
        rawJson: {},
        imagesAttached: 0,
      })
      .mockResolvedValueOnce({
        diagnosis: makeDiagnosis({
          category: 'audio',
          normalized_model: 'Denon AVR-S760H',
          normalized_sku_key: 'audio::denon_avr_s760h',
          predicted_fault_code: 'other_modular',
        }),
        llmModelId: 'gemini-3.5-flash-lite',
        rawJson: {},
        imagesAttached: 0,
      });

    mockGetOrFetchIfixitGuide.mockResolvedValue(null);
    mockGetOrFetchSoldComps.mockResolvedValueOnce({
      source: 'api',
      stale: false,
      quotaExhausted: false,
      data: {
        skuKey: 'laptop::thinkpad_t14_g2',
        category: 'laptop',
        queryUsed: 'Lenovo ThinkPad T14 Gen 2',
        sampleSize: 12,
        nonBoaCount: 12,
        workingMedianPrice: 320,
        workingP25Price: 295,
        workingP75Price: 345,
        partOutFloorEst: null,
        rawCompStats: {},
        sourceProvider: 'soldcomps',
        fetchedAt: '2026-06-01T12:00:00.000Z',
        expiresAt: '2026-06-08T12:00:00.000Z',
      },
    });

    const summary = await runVerticalSlice({
      userId: 'operator-1',
      limit: 3,
      maxSoldCompsCalls: 1,
      sourceMode: 'fixture',
    });

    expect(mockGetOrFetchSoldComps).toHaveBeenCalledTimes(1);
    expect(summary.soldCompsCallsUsed).toBe(1);
    expect(summary.compSkippedForQuotaCap).toBe(2);
    expect(summary.buyCandidates).toBe(1);
    expect(summary.needsVerify).toBe(2);
    expect(writes.valuationsUpserts).toHaveLength(1);
  });

  it('persists listings, diagnoses, valuations, and heuristic_v0 model_predictions for clean Tier-1 candidates', async () => {
    const writes = setupSupabaseMock();

    const diag = makeDiagnosis();
    mockTriageListingWithGemini.mockResolvedValueOnce({
      diagnosis: diag,
      llmModelId: 'gemini-3.5-flash-lite',
      rawJson: diag,
      imagesAttached: 0,
    });

    mockGetOrFetchIfixitGuide.mockResolvedValueOnce({
      guideId: 145678,
      deviceQuery: 'Lenovo ThinkPad T14 Gen 2',
      title: 'ThinkPad T14 Gen 2 Screen Replacement',
      categoryName: 'ThinkPad',
      difficulty: 'Moderate',
      timeRequiredSec: 2700,
      guideUrl: 'https://www.ifixit.com/Guide/145678',
      tools: [
        { text: 'Phillips #0', url: 'https://www.ifixit.com/Tools' },
      ],
      parts: [],
      steps: [],
      fetchedAt: '2026-06-01T12:00:00.000Z',
      expiresAt: '2026-07-01T12:00:00.000Z',
    });

    mockGetOrFetchSoldComps.mockResolvedValueOnce({
      source: 'api',
      stale: false,
      quotaExhausted: false,
      data: {
        skuKey: 'laptop::lenovo_thinkpad_t14_gen2_i5',
        category: 'laptop',
        queryUsed: 'Lenovo ThinkPad T14 Gen 2',
        sampleSize: 15,
        nonBoaCount: 15,
        workingMedianPrice: 320,
        workingP20Price: 288,
        workingP25Price: 295,
        workingP75Price: 345,
        workingP80Price: 355,
        compIqrRatio: 0.1563,
        boaCount: 0,
        boaRatio: 0,
        partOutFloorEst: null,
        rawCompStats: {},
        sourceProvider: 'soldcomps',
        fetchedAt: '2026-06-01T12:00:00.000Z',
        expiresAt: '2026-06-08T12:00:00.000Z',
      },
    });

    const summary = await runVerticalSlice({
      userId: 'operator-1',
      limit: 1,
      maxSoldCompsCalls: 3,
      sourceMode: 'auto',
    });

    expect(summary).toEqual({
      sourceMode: 'fixture',
      processedCount: 1,
      skippedDuplicates: 0,
      buyCandidates: 1,
      needsVerify: 0,
      stage1Rejected: 0,
      stage2Rejected: 0,
      soldCompsCallsUsed: 1,
      compSkippedForQuotaCap: 0,
      compSkippedForPreBudget: 0,
      ifixitHits: 1,
      errors: [],
    });

    expect(writes.listingsInserts).toHaveLength(1);
    expect(writes.diagnosesUpserts[0]).toMatchObject({
      listing_id: 'listing-uuid-1',
      ifixit_guide_id: 145678,
      est_parts_cost_total: 42,
      repair_tier: 'tier_1_modular',
    });

    expect(writes.valuationsUpserts[0]).toMatchObject({
      listing_id: 'listing-uuid-1',
      comp_sku_key: 'laptop::lenovo_thinkpad_t14_gen2_i5',
      working_median_price: 320,
      predicted_exit_price: 304,
      predicted_exit_p20: 273.6,
      predicted_exit_p80: 337.25,
      p_fix_calibrated: 0.8,
      passes_all_guardrails: true,
    });

    expect(writes.modelPredictionsDeletes).toBe(1);
    expect(writes.modelPredictionsInserts).toHaveLength(1);
    expect(writes.modelPredictionsInserts[0]).toEqual([
      expect.objectContaining({
        listing_id: 'listing-uuid-1',
        model_name: 'fix_prob',
        model_version: 'heuristic_v0',
        predicted_value: 0.8,
        is_bootstrap_prior: true,
        feature_snapshot: expect.objectContaining({
          source: 'ebay',
          buying_format: 'FIXED_PRICE',
          bid_count: 0,
          seller_feedback_score: 1240,
          seller_feedback_pct: 99.6,
          returns_accepted: false,
          photo_count: 0,
          est_parts_count: 1,
          working_p25_price: 295,
          working_p75_price: 345,
          comp_sample_size: 15,
          non_boa_count: 15,
          comp_source_provider: 'soldcomps',
        }),
      }),
      expect.objectContaining({
        listing_id: 'listing-uuid-1',
        model_name: 'exit_price',
        model_version: 'heuristic_v0',
        predicted_value: 304,
        is_bootstrap_prior: true,
      }),
    ]);

    expect(writes.listingsUpdates[0]).toMatchObject({
      status: 'buy_candidate',
      category: 'laptop',
    });
  });

  it('skips SoldComps via pre-econ budget gate when askPrice + inboundShipping exceeds maxBuyInBudget', async () => {
    // Fixture 1 is ThinkPad T14 ($68 + $14 = $82). Lower cap to $75 -> must skip SoldComps.
    const writes = setupSupabaseMock({
      user_id: 'operator-1',
      max_buy_in_budget: 75,
    });

    mockTriageListingWithGemini.mockResolvedValueOnce({
      diagnosis: makeDiagnosis(),
      llmModelId: 'gemini-3.5-flash-lite',
      rawJson: {},
      imagesAttached: 0,
    });
    mockGetOrFetchIfixitGuide.mockResolvedValueOnce(null);

    const summary = await runVerticalSlice({
      userId: 'operator-1',
      limit: 1,
      maxSoldCompsCalls: 3,
      sourceMode: 'fixture',
    });

    expect(mockGetOrFetchSoldComps).not.toHaveBeenCalled();
    expect(summary.soldCompsCallsUsed).toBe(0);
    expect(summary.compSkippedForPreBudget).toBe(1);
    expect(summary.stage2Rejected).toBe(1);
    expect(writes.valuationsUpserts).toHaveLength(0);
    expect(writes.listingsUpdates[0]).toMatchObject({
      status: 'stage2_rejected',
    });
  });

  it('skips SoldComps for expired auction listings and persists watchlist_id on live candidates', async () => {
    process.env.EBAY_CLIENT_ID = 'ebay-id';
    process.env.EBAY_CLIENT_SECRET = 'ebay-secret';

    const writes = setupSupabaseMock();

    mockSearchEbayWatchlist.mockResolvedValueOnce({
      total: 1,
      limit: 25,
      offset: 0,
      items: [
        {
          externalId: 'v1|expired|0',
          sourceUrl: 'https://www.ebay.com/itm/999',
          title: 'ThinkPad T14 Gen 2 Cracked Screen',
          conditionLabel: 'For parts or not working',
          buyingFormat: 'AUCTION',
          askPrice: 65,
          inboundShipping: 14,
          bidCount: 2,
          endsAt: '2020-01-01T00:00:00.000Z',
          sellerUsername: 'seller_a',
          sellerFeedbackScore: 100,
          sellerFeedbackPct: 99.0,
          imageUrls: [],
          shortDescription: 'Cracked screen',
        },
      ],
    });
    mockGetEbayItemDetail.mockResolvedValueOnce({
      itemId: 'v1|expired|0',
      descriptionText: 'Cracked screen, boots fine.',
      conditionDescription: null,
      additionalImages: [],
      localizedAspects: [],
      returnsAccepted: false,
    });

    mockTriageListingWithGemini.mockResolvedValueOnce({
      diagnosis: makeDiagnosis(),
      llmModelId: 'gemini-3.5-flash-lite',
      rawJson: {},
      imagesAttached: 0,
    });
    mockGetOrFetchIfixitGuide.mockResolvedValueOnce(null);

    const summary = await runVerticalSlice({
      userId: 'operator-1',
      limit: 1,
      maxSoldCompsCalls: 3,
      sourceMode: 'live',
    });

    expect(mockGetOrFetchSoldComps).not.toHaveBeenCalled();
    expect(summary.sourceMode).toBe('live');
    expect(summary.compSkippedForPreBudget).toBe(1);
    expect(summary.stage2Rejected).toBe(1);
    expect(writes.listingsInserts[0]).toMatchObject({
      watchlist_id: 'watchlist-uuid-1',
      external_id: 'v1|expired|0',
    });
  });

  it('pre-filters Pass 1 items via Modal Stage 1 and scores Tier-1 items via Modal Stage 3', async () => {
    process.env.EBAY_CLIENT_ID = 'ebay-id';
    process.env.EBAY_CLIENT_SECRET = 'ebay-secret';
    mockIsModalConfigured.mockReturnValue(true);

    const writes = setupSupabaseMock();

    mockSearchEbayWatchlist.mockResolvedValueOnce({
      total: 2,
      limit: 25,
      offset: 0,
      items: [
        {
          externalId: 'v1|junk-box|0',
          sourceUrl: 'https://www.ebay.com/itm/111',
          title: 'ThinkPad T14 Empty Box Only',
          conditionLabel: 'For parts or not working',
          buyingFormat: 'FIXED_PRICE',
          askPrice: 20,
          inboundShipping: 5,
          bidCount: 0,
          endsAt: null,
          sellerUsername: 's1',
          sellerFeedbackScore: 50,
          sellerFeedbackPct: 98.0,
          imageUrls: [],
          shortDescription: 'Cardboard box only',
        },
        {
          externalId: 'v1|pass-t14|0',
          sourceUrl: 'https://www.ebay.com/itm/222',
          title: 'Lenovo ThinkPad T14 Gen 2 Cracked Screen',
          conditionLabel: 'For parts or not working',
          buyingFormat: 'FIXED_PRICE',
          askPrice: 68,
          inboundShipping: 14,
          bidCount: 0,
          endsAt: null,
          sellerUsername: 's2',
          sellerFeedbackScore: 1200,
          sellerFeedbackPct: 99.6,
          imageUrls: [],
          shortDescription: 'Boots to BIOS',
        },
      ],
    });

    mockScoreStage1WithModal.mockResolvedValueOnce({
      model_version: 'distilbert_int8_v1',
      threshold: 0.3,
      predictions: [
        {
          pass_prob: 0.03,
          predicted_label: 'JUNK_ACCESSORY',
          pass_stage1: false,
          probs: { JUNK_ACCESSORY: 0.94, PASS_CANDIDATE: 0.03 },
        },
        {
          pass_prob: 0.91,
          predicted_label: 'PASS_CANDIDATE',
          pass_stage1: true,
          probs: { PASS_CANDIDATE: 0.91 },
        },
      ],
    });

    mockGetEbayItemDetail.mockResolvedValueOnce({
      itemId: 'v1|pass-t14|0',
      descriptionText: 'Boots cleanly to BIOS, cracked LCD.',
      conditionDescription: null,
      additionalImages: [],
      localizedAspects: [],
      returnsAccepted: false,
    });

    mockTriageListingWithGemini.mockResolvedValueOnce({
      diagnosis: makeDiagnosis(),
      llmModelId: 'gemini-3.5-flash-lite',
      rawJson: {},
      imagesAttached: 0,
    });
    mockGetOrFetchIfixitGuide.mockResolvedValueOnce(null);
    mockGetOrFetchSoldComps.mockResolvedValueOnce({
      source: 'api',
      stale: false,
      quotaExhausted: false,
      data: {
        skuKey: 'laptop::lenovo_thinkpad_t14_gen2_i5',
        category: 'laptop',
        queryUsed: 'Lenovo ThinkPad T14 Gen 2',
        sampleSize: 15,
        nonBoaCount: 15,
        workingMedianPrice: 320,
        workingP20Price: 288,
        workingP25Price: 295,
        workingP75Price: 345,
        workingP80Price: 355,
        compIqrRatio: 0.1563,
        boaCount: 0,
        boaRatio: 0,
        partOutFloorEst: null,
        rawCompStats: {},
        sourceProvider: 'soldcomps',
        fetchedAt: '2026-06-01T12:00:00.000Z',
        expiresAt: '2026-06-08T12:00:00.000Z',
      },
    });

    mockScoreStage3WithModal.mockResolvedValueOnce({
      model_version: 'stage3_v1',
      predictions: [
        {
          p_fix: 0.87,
          p_fix_raw: 0.86,
          exit_ratio_p20: 0.88,
          exit_ratio_p50: 0.97,
          exit_ratio_p80: 1.05,
        },
      ],
    });

    const summary = await runVerticalSlice({
      userId: 'operator-1',
      limit: 5,
      maxSoldCompsCalls: 3,
      sourceMode: 'live',
    });

    expect(summary.stage1Rejected).toBe(1);
    expect(summary.processedCount).toBe(1);
    expect(summary.buyCandidates).toBe(1);

    // Stage 1 reject never hydrates Pass 2 or calls Gemini
    expect(mockGetEbayItemDetail).toHaveBeenCalledTimes(1);
    expect(mockGetEbayItemDetail).toHaveBeenCalledWith('v1|pass-t14|0');
    expect(mockTriageListingWithGemini).toHaveBeenCalledTimes(1);

    expect(writes.listingsUpserts[0]).toMatchObject({
      external_id: 'v1|junk-box|0',
      status: 'stage1_rejected',
      stage1_label: 'JUNK_ACCESSORY',
      stage1_pass_prob: 0.03,
    });

    expect(writes.valuationsUpserts[0]).toMatchObject({
      predicted_exit_price: 310.4,
      predicted_exit_p20: 281.6,
      predicted_exit_p80: 336,
      p_fix_calibrated: 0.87,
    });

    expect(writes.modelPredictionsInserts[0]).toEqual([
      expect.objectContaining({
        model_name: 'fix_prob',
        model_version: 'stage3_v1',
        predicted_value: 0.87,
        is_bootstrap_prior: false,
      }),
      expect.objectContaining({
        model_name: 'exit_price',
        model_version: 'stage3_v1',
        predicted_value: 310.4,
        is_bootstrap_prior: false,
      }),
    ]);
  });

  it('falls back gracefully to heuristic_v0 when Modal Stage 3 throws', async () => {
    mockIsModalConfigured.mockReturnValue(true);
    mockScoreStage3WithModal.mockRejectedValueOnce(new Error('Modal timeout'));

    const writes = setupSupabaseMock();
    mockTriageListingWithGemini.mockResolvedValueOnce({
      diagnosis: makeDiagnosis(),
      llmModelId: 'gemini-3.5-flash-lite',
      rawJson: {},
      imagesAttached: 0,
    });
    mockGetOrFetchIfixitGuide.mockResolvedValueOnce(null);
    mockGetOrFetchSoldComps.mockResolvedValueOnce({
      source: 'api',
      stale: false,
      quotaExhausted: false,
      data: {
        skuKey: 'laptop::lenovo_thinkpad_t14_gen2_i5',
        category: 'laptop',
        queryUsed: 'Lenovo ThinkPad T14 Gen 2',
        sampleSize: 15,
        nonBoaCount: 15,
        workingMedianPrice: 320,
        workingP20Price: null,
        workingP25Price: 295,
        workingP75Price: 345,
        workingP80Price: null,
        compIqrRatio: 0.1563,
        boaCount: 0,
        boaRatio: 0,
        partOutFloorEst: null,
        rawCompStats: {},
        sourceProvider: 'soldcomps',
        fetchedAt: '2026-06-01T12:00:00.000Z',
        expiresAt: '2026-06-08T12:00:00.000Z',
      },
    });

    const summary = await runVerticalSlice({
      userId: 'operator-1',
      limit: 1,
      sourceMode: 'fixture',
    });

    expect(summary.processedCount).toBe(1);
    expect(summary.buyCandidates).toBe(1);
    expect(summary.errors[0]).toContain('Modal Stage 3 fallback to heuristic_v0');
    expect(writes.modelPredictionsInserts[0][0]).toMatchObject({
      model_version: 'heuristic_v0',
      is_bootstrap_prior: true,
    });
  });

  it('interleaves live watchlists round-robin and skips already-ingested external IDs', async () => {
    process.env.EBAY_CLIENT_ID = 'ebay-id';
    process.env.EBAY_CLIENT_SECRET = 'ebay-secret';
    mockIsModalConfigured.mockReturnValue(true);

    const writes = setupSupabaseMock();
    // Override watchlists & existing-ID check for this test
    const baseImpl = mockFrom.getMockImplementation()!;
    mockFrom.mockImplementation((table: string) => {
      if (table === 'watchlists') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  limit: async () => ({
                    data: [
                      {
                        id: 'wl-gpu',
                        category: 'pc_gpu',
                        query_text: 'RTX 3080',
                        external_category_id: '27386',
                        max_ask_price: 200,
                        last_polled_at: '2026-12-01T00:00:00Z',
                      },
                      {
                        id: 'wl-laptop',
                        category: 'laptop',
                        query_text: 'ThinkPad T14',
                        external_category_id: '177',
                        max_ask_price: 180,
                        last_polled_at: null,
                      },
                    ],
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        };
      }
      if (table === 'listings') {
        const base = baseImpl('listings') as Record<string, unknown>;
        return {
          ...base,
          select: (cols: string) => {
            if (cols === 'external_id') {
              return {
                eq: () => ({
                  eq: () => ({
                    in: async () => ({
                      data: [{ external_id: 'lap-seen-1' }],
                      error: null,
                    }),
                  }),
                }),
              };
            }
            return (base.select as (c: string) => unknown)(cols);
          },
        };
      }
      return baseImpl(table);
    });

    mockSearchEbayWatchlist
      .mockResolvedValueOnce({
        items: [
          {
            externalId: 'lap-seen-1',
            sourceUrl: 'https://www.ebay.com/itm/1',
            title: 'Already Seen Laptop',
            conditionLabel: 'For parts',
            buyingFormat: 'FIXED_PRICE',
            askPrice: 60,
            inboundShipping: 10,
            bidCount: 0,
            endsAt: null,
            sellerUsername: 's1',
            sellerFeedbackScore: 100,
            sellerFeedbackPct: 99,
            imageUrls: [],
            shortDescription: null,
          },
          {
            externalId: 'lap-fresh-1',
            sourceUrl: 'https://www.ebay.com/itm/2',
            title: 'Fresh ThinkPad T14 Gen 2',
            conditionLabel: 'For parts',
            buyingFormat: 'FIXED_PRICE',
            askPrice: 68,
            inboundShipping: 14,
            bidCount: 0,
            endsAt: null,
            sellerUsername: 's2',
            sellerFeedbackScore: 200,
            sellerFeedbackPct: 99,
            imageUrls: ['https://i.ebayimg.com/images/g/abc/s-l500.jpg'],
            shortDescription: 'Cracked screen',
          },
        ],
      })
      .mockResolvedValueOnce({
        items: [
          {
            externalId: 'gpu-fresh-1',
            sourceUrl: 'https://www.ebay.com/itm/3',
            title: 'RTX 3080 Fan Issue',
            conditionLabel: 'For parts',
            buyingFormat: 'FIXED_PRICE',
            askPrice: 110,
            inboundShipping: 14,
            bidCount: 0,
            endsAt: null,
            sellerUsername: 's3',
            sellerFeedbackScore: 300,
            sellerFeedbackPct: 99,
            imageUrls: [],
            shortDescription: null,
          },
        ],
      });

    mockScoreStage1WithModal.mockResolvedValueOnce({
      model_version: 'distilbert_int8_v1',
      threshold: 0.3,
      predictions: [
        { pass_prob: 0.9, predicted_label: 'PASS_CANDIDATE', pass_stage1: true, probs: {} },
        { pass_prob: 0.85, predicted_label: 'PASS_CANDIDATE', pass_stage1: true, probs: {} },
      ],
    });

    mockGetEbayItemDetail.mockResolvedValue({
      descriptionText: 'Detailed condition description',
      conditionDescription: 'For parts',
      additionalImages: [],
      localizedAspects: {},
      returnsAccepted: false,
    });
    mockTriageListingWithGemini.mockResolvedValue({
      diagnosis: makeDiagnosis(),
      llmModelId: 'gemini-3.5-flash-lite',
      rawJson: {},
      imagesAttached: 0,
    });
    mockGetOrFetchIfixitGuide.mockResolvedValue(null);
    mockGetOrFetchSoldComps.mockResolvedValue({
      source: 'cache',
      stale: false,
      quotaExhausted: false,
      data: {
        skuKey: 'laptop::lenovo_thinkpad_t14_gen2_i5',
        category: 'laptop',
        queryUsed: 'Lenovo ThinkPad T14 Gen 2',
        sampleSize: 15,
        nonBoaCount: 15,
        workingMedianPrice: 320,
        workingP20Price: 280,
        workingP25Price: 295,
        workingP75Price: 345,
        workingP80Price: 355,
        compIqrRatio: 0.1563,
        boaCount: 0,
        boaRatio: 0,
        partOutFloorEst: null,
        rawCompStats: {},
        sourceProvider: 'soldcomps',
        fetchedAt: '2026-06-01T12:00:00.000Z',
        expiresAt: '2026-06-08T12:00:00.000Z',
      },
    });
    mockScoreStage3WithModal.mockResolvedValue({
      model_version: 'stage3_v1',
      predictions: [
        { p_fix: 0.85, p_fix_raw: 0.85, exit_ratio_p20: 0.88, exit_ratio_p50: 0.95, exit_ratio_p80: 1.04 },
      ],
    });

    const summary = await runVerticalSlice({
      userId: 'operator-1',
      limit: 2,
      sourceMode: 'live',
    });

    expect(mockSearchEbayWatchlist).toHaveBeenCalledTimes(2);
    expect(summary.processedCount).toBe(2);
    expect(writes.listingsInserts.map((r) => r.external_id)).toEqual([
      'gpu-fresh-1',
      'lap-fresh-1',
    ]);
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockFrom,
  mockCreateAdminClient,
  mockTriageListingWithGemini,
  mockGetOrFetchIfixitGuide,
  mockGetOrFetchSoldComps,
} = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockCreateAdminClient: vi.fn(),
  mockTriageListingWithGemini: vi.fn(),
  mockGetOrFetchIfixitGuide: vi.fn(),
  mockGetOrFetchSoldComps: vi.fn(),
}));

vi.mock('../../supabase/admin', () => ({
  createAdminClient: mockCreateAdminClient,
}));

vi.mock('../../integrations/gemini', () => ({
  triageListingWithGemini: mockTriageListingWithGemini,
}));

vi.mock('../../integrations/ifixit', () => ({
  getOrFetchIfixitGuide: mockGetOrFetchIfixitGuide,
}));

vi.mock('../../integrations/soldcomps', () => ({
  getOrFetchSoldComps: mockGetOrFetchSoldComps,
}));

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
  listingsUpdates: Array<Record<string, unknown>>;
  diagnosesUpserts: Array<Record<string, unknown>>;
  valuationsUpserts: Array<Record<string, unknown>>;
  modelPredictionsInserts: Array<Array<Record<string, unknown>>>;
}

function setupSupabaseMock(): RecordedWrites {
  const writes: RecordedWrites = {
    listingsInserts: [],
    listingsUpdates: [],
    diagnosesUpserts: [],
    valuationsUpserts: [],
    modelPredictionsInserts: [],
  };

  let listingCounter = 0;

  mockFrom.mockImplementation((table: string) => {
    switch (table) {
      case 'user_settings':
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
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
      stage2Rejected: 0,
      soldCompsCallsUsed: 1,
      compSkippedForQuotaCap: 0,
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
      p_fix_calibrated: 0.8,
      passes_all_guardrails: true,
    });

    expect(writes.modelPredictionsInserts).toHaveLength(1);
    expect(writes.modelPredictionsInserts[0]).toEqual([
      expect.objectContaining({
        listing_id: 'listing-uuid-1',
        model_name: 'fix_prob',
        model_version: 'heuristic_v0',
        predicted_value: 0.8,
        is_bootstrap_prior: true,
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
});

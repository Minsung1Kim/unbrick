import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEMO_USER_ID } from '@/lib/types/domain';

const {
  mockGetUser,
  mockFrom,
  mockStorageFrom,
  mockAdminFrom,
  mockRevalidatePath,
  mockExtractLocal,
  mockAskCopilot,
  mockGenerateCopy,
  mockEvaluateCandidate,
} = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockFrom: vi.fn(),
  mockStorageFrom: vi.fn(),
  mockAdminFrom: vi.fn(),
  mockRevalidatePath: vi.fn(),
  mockExtractLocal: vi.fn(),
  mockAskCopilot: vi.fn(),
  mockGenerateCopy: vi.fn(),
  mockEvaluateCandidate: vi.fn(),
}));

vi.mock('next/cache', () => ({
  revalidatePath: mockRevalidatePath,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: mockGetUser },
    from: mockFrom,
  })),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => ({
    from: mockAdminFrom,
    storage: { from: mockStorageFrom },
  })),
}));

vi.mock('@/lib/integrations/gemini', () => ({
  extractLocalListingFromPaste: mockExtractLocal,
  askRepairCopilot: mockAskCopilot,
  generateResaleListingCopy: mockGenerateCopy,
}));

vi.mock('@/lib/pipeline/vertical-slice', () => ({
  evaluateAndPersistCandidate: mockEvaluateCandidate,
}));

import { POST as localTriagePost } from '@/app/api/triage/local/route';
import { POST as copilotPost } from '@/app/api/copilot/route';
import { POST as resaleCopyPost } from '@/app/api/resale-copy/route';
import { closeRepairAction } from '@/app/(app)/actions/repairs';

describe('Phase 5 API routes & Repair Close-Out', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('enforces 401 and 403 demo guards across /api/triage/local, /api/copilot, and /api/resale-copy', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });

    const r1 = await localTriagePost(
      new Request('http://localhost/api/triage/local', {
        method: 'POST',
        body: JSON.stringify({ pastedText: 'ThinkPad $80' }),
      }),
    );
    const r2 = await copilotPost(
      new Request('http://localhost/api/copilot', {
        method: 'POST',
        body: JSON.stringify({
          repairId: '11111111-1111-4111-8111-111111111111',
          question: 'Help',
        }),
      }),
    );
    const r3 = await resaleCopyPost(
      new Request('http://localhost/api/resale-copy', {
        method: 'POST',
        body: JSON.stringify({
          repairId: '11111111-1111-4111-8111-111111111111',
        }),
      }),
    );

    expect(r1.status).toBe(401);
    expect(r2.status).toBe(401);
    expect(r3.status).toBe(401);

    mockGetUser.mockResolvedValue({ data: { user: { id: DEMO_USER_ID } } });
    const d1 = await localTriagePost(
      new Request('http://localhost/api/triage/local', {
        method: 'POST',
        body: JSON.stringify({ pastedText: 'ThinkPad $80' }),
      }),
    );
    const d2 = await copilotPost(
      new Request('http://localhost/api/copilot', {
        method: 'POST',
        body: JSON.stringify({
          repairId: '11111111-1111-4111-8111-111111111111',
          question: 'Help',
        }),
      }),
    );
    const d3 = await resaleCopyPost(
      new Request('http://localhost/api/resale-copy', {
        method: 'POST',
        body: JSON.stringify({
          repairId: '11111111-1111-4111-8111-111111111111',
        }),
      }),
    );

    expect(d1.status).toBe(403);
    expect(d2.status).toBe(403);
    expect(d3.status).toBe(403);
  });

  it('POST /api/triage/local runs Prompt B -> evaluateAndPersistCandidate with local_cash default and $0 inbound shipping', async () => {
    const operatorId = '22222222-2222-4222-8222-222222222222';
    mockGetUser.mockResolvedValue({ data: { user: { id: operatorId } } });

    mockExtractLocal.mockResolvedValueOnce({
      llmModelId: 'gemini-3.5-flash-lite',
      imagesAttached: 1,
      extraction: {
        source_detected: 'fb_marketplace',
        title: 'Lenovo ThinkPad T14 Gen 2 cracked screen',
        ask_price: 70,
        price_ambiguous: false,
        is_local_pickup_only: true,
        description_clean: 'Cracked display, powers on cleanly.',
        seller_name: 'Sam',
        location_text: 'Irvine, CA',
        category_hint: 'laptop',
      },
    });

    mockAdminFrom.mockReturnValue({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: null }),
        }),
      }),
    });

    mockEvaluateCandidate.mockResolvedValueOnce({
      listingId: '33333333-3333-4333-8333-333333333333',
      nextStatus: 'buy_candidate',
      diagnosis: {
        normalized_model: 'Lenovo ThinkPad T14 Gen 2',
        fault_summary: 'Cracked LCD panel',
        repair_tier: 'tier_1_modular',
        hard_disqualifiers: [],
      },
      estPartsCostTotal: 42,
      ifixitGuide: null,
      compData: null,
      valuation: {
        expectedProfitEv: 112.4,
        maxSafeBid: 86.0,
        effectiveHourlyEv: 89.92,
        passesAllGuardrails: true,
        bindingConstraint: 'cost_ratio',
      },
      predictedExitP20: 270,
      predictedExitP80: 340,
      pFixCalibrated: 0.84,
      modelVersion: 'stage3_v1',
      soldCompsApiCallMade: false,
      skippedCompForCap: false,
      skippedCompForPreBudget: false,
      ifixitHit: false,
      warnings: [],
    });

    const resp = await localTriagePost(
      new Request('http://localhost/api/triage/local', {
        method: 'POST',
        body: JSON.stringify({
          pastedText: 'ThinkPad T14 Gen 2 $70 local pickup',
          images: [{ base64: 'YWJj', mimeType: 'image/webp' }],
        }),
      }),
    );

    expect(resp.status).toBe(200);
    const json = (await resp.json()) as {
      status: string;
      deal: { listingStatus: string; targetChannel: string; inboundShipping: number };
    };
    expect(json.status).toBe('evaluated');
    expect(json.deal.listingStatus).toBe('buy_candidate');
    expect(json.deal.targetChannel).toBe('local_cash');
    expect(json.deal.inboundShipping).toBe(0);

    expect(mockEvaluateCandidate).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: operatorId,
        channelOverride: 'local_cash',
        candidate: expect.objectContaining({
          source: 'fb_marketplace',
          askPrice: 70,
          inboundShipping: 0,
        }),
      }),
    );
    expect(mockRevalidatePath).toHaveBeenCalledWith('/deals');
  });

  it('POST /api/copilot uploads compressed bench photo to bench-photos and saves chat history', async () => {
    const operatorId = '22222222-2222-4222-8222-222222222222';
    const repairId = '11111111-1111-4111-8111-111111111111';
    mockGetUser.mockResolvedValue({ data: { user: { id: operatorId } } });

    const updateEq3 = vi.fn(async () => ({ error: null }));
    const updateMock = vi.fn(() => ({
      eq: () => ({ eq: () => ({ eq: updateEq3 }) }),
    }));

    mockFrom.mockReturnValue({
      select: () => ({
        eq: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: repairId,
                  completed_step_ids: [101],
                  bench_photos: [],
                  copilot_chat_history: [],
                  listings: {
                    title: 'ThinkPad T14',
                    diagnoses: {
                      normalized_model: 'Lenovo ThinkPad T14 Gen 2',
                      fault_summary: 'Cracked LCD',
                    },
                  },
                  ifixit_guide_cache: {
                    guide_id: 9001,
                    title: 'T14 Screen Guide',
                    guide_url: 'https://www.ifixit.com/Guide/9001',
                    tools: [{ text: 'Spudger', url: 'https://www.ifixit.com/Tools' }],
                    steps: [
                      {
                        stepid: 101,
                        orderby: 1,
                        title: 'Remove bottom cover',
                        lines: [{ text_raw: 'Loosen captive screws.' }],
                      },
                    ],
                  },
                },
                error: null,
              }),
            }),
          }),
        }),
      }),
      update: updateMock,
    });

    const uploadMock = vi.fn(async () => ({ error: null }));
    const createSignedUrlMock = vi.fn(async () => ({
      data: { signedUrl: 'https://signed.example.com/bench.webp' },
    }));
    mockStorageFrom.mockReturnValue({
      upload: uploadMock,
      createSignedUrl: createSignedUrlMock,
    });

    mockAskCopilot.mockResolvedValueOnce({
      llmModelId: 'gemini-3.8-flash',
      photoAttached: true,
      reply: {
        referenced_step_number: 1,
        visual_observation: 'Captive screws cleared cleanly.',
        next_action_steps: ['Pry gently along rear hinge clip.'],
        safety_warnings: ['Disable internal battery in BIOS before unplugging.'],
        escalate_to_part_out: false,
        uncertainty_note: null,
      },
    });

    const resp = await copilotPost(
      new Request('http://localhost/api/copilot', {
        method: 'POST',
        body: JSON.stringify({
          repairId,
          question: 'Where do I pry next?',
          photo: { base64: 'YWJj', mimeType: 'image/webp' },
        }),
      }),
    );

    expect(resp.status).toBe(200);
    expect(uploadMock).toHaveBeenCalledTimes(1);
    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        bench_photos: expect.arrayContaining([
          expect.objectContaining({ mimeType: 'image/webp' }),
        ]),
        copilot_chat_history: expect.arrayContaining([
          expect.objectContaining({ role: 'user' }),
          expect.objectContaining({ role: 'assistant' }),
        ]),
      }),
    );
  });

  it('closeRepairAction saves realized P&L and resolves linked model_predictions rows', async () => {
    const operatorId = '22222222-2222-4222-8222-222222222222';
    const repairId = '11111111-1111-4111-8111-111111111111';
    const listingId = '44444444-4444-4444-8444-444444444444';
    mockGetUser.mockResolvedValue({ data: { user: { id: operatorId } } });

    const predUpdates: Array<{ payload: Record<string, unknown>; model: string }> =
      [];

    mockFrom.mockImplementation((table: string) => {
      if (table === 'repairs') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: { id: repairId, listing_id: listingId },
                    error: null,
                  }),
                }),
              }),
            }),
          }),
          update: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  select: () => ({
                    single: async () => ({
                      data: { realized_net_profit: 125.0 },
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          }),
        };
      }

      if (table === 'model_predictions') {
        return {
          update: (payload: Record<string, unknown>) => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  eq: async (_col: string, model: string) => {
                    predUpdates.push({ payload, model });
                    return { error: null };
                  },
                }),
              }),
            }),
          }),
        };
      }

      throw new Error(`Unexpected table ${table}`);
    });

    const result = await closeRepairAction({
      repairId,
      finalStatus: 'fixed_sold',
      actualBuyCost: 68,
      actualInboundShipping: 14,
      actualPartsCost: 42,
      actualRepairHours: 1.25,
      repairSucceeded: true,
      actualExitChannel: 'ebay',
      actualGrossSale: 305,
      actualPlatformFees: 42,
      actualOutboundShipping: 14,
      notes: 'Clean fix',
    });

    expect(result).toEqual({ ok: true, realizedNetProfit: 125 });
    expect(predUpdates).toHaveLength(2);
    expect(predUpdates[0]).toMatchObject({
      model: 'fix_prob',
      payload: { repair_id: repairId, actual_value: 1.0 },
    });
    expect(predUpdates[1]).toMatchObject({
      model: 'exit_price',
      payload: { repair_id: repairId, actual_value: 305 },
    });
    expect(mockRevalidatePath).toHaveBeenCalledWith('/analytics');
  });
});

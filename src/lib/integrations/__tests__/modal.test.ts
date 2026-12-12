import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getStage1PassThreshold,
  isModalConfigured,
  scoreStage1WithModal,
  scoreStage3WithModal,
} from '../modal';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Modal Inference Client', () => {
  const originalEnv = { ...process.env };
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    process.env = { ...originalEnv };
  });

  it('reports configured state and threshold defaults accurately', () => {
    delete process.env.MODAL_ENDPOINT_URL;
    delete process.env.MODAL_INFERENCE_URL;
    delete process.env.UNBRICK_API_SECRET;
    delete process.env.STAGE1_PASS_THRESHOLD;

    expect(isModalConfigured()).toBe(false);
    expect(getStage1PassThreshold()).toBe(0.3);

    process.env.MODAL_ENDPOINT_URL = 'https://example.modal.run';
    process.env.UNBRICK_API_SECRET = 'super-secret-token';
    process.env.STAGE1_PASS_THRESHOLD = '0.35';

    expect(isModalConfigured()).toBe(true);
    expect(getStage1PassThreshold()).toBe(0.35);
  });

  it('calls Modal Stage 1 endpoint with X-Unbrick-Secret and validates response', async () => {
    process.env.MODAL_ENDPOINT_URL = 'https://example.modal.run';
    process.env.UNBRICK_API_SECRET = 'modal-secret-123';

    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        model_version: 'distilbert_int8_v1',
        threshold: 0.3,
        predictions: [
          {
            pass_prob: 0.88,
            predicted_label: 'PASS_CANDIDATE',
            pass_stage1: true,
            probs: {
              PASS_CANDIDATE: 0.88,
              JUNK_ACCESSORY: 0.04,
              HARD_LOCK_OR_LIQUID: 0.04,
              TIER2_BOARD_TRAP: 0.04,
            },
          },
        ],
      }),
    );

    const res = await scoreStage1WithModal(
      [
        {
          category: 'laptop',
          title: 'ThinkPad T14 Gen 2 cracked screen',
          condition_desc: 'For parts',
          description: 'Boots to BIOS',
        },
      ],
      0.3,
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://example.modal.run');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['X-Unbrick-Secret']).toBe(
      'modal-secret-123',
    );
    expect(JSON.parse(init.body as string)).toMatchObject({
      mode: 'stage1',
      threshold: 0.3,
    });
    expect(res.predictions[0].pass_stage1).toBe(true);
    expect(res.predictions[0].pass_prob).toBe(0.88);
  });

  it('calls Modal Stage 3 endpoint and rejects malformed responses via Zod', async () => {
    process.env.MODAL_ENDPOINT_URL = 'https://example.modal.run';
    process.env.UNBRICK_API_SECRET = 'modal-secret-123';

    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        model_version: 'stage3_v1',
        predictions: [
          {
            p_fix: 0.83,
            p_fix_raw: 0.81,
            exit_ratio_p20: 0.88,
            exit_ratio_p50: 0.96,
            exit_ratio_p80: 1.04,
          },
        ],
      }),
    );

    const valid = await scoreStage3WithModal([{ category: 'laptop' }]);
    expect(valid.model_version).toBe('stage3_v1');
    expect(valid.predictions[0].p_fix).toBe(0.83);

    fetchMock.mockResolvedValueOnce(
      jsonResponse({ model_version: 'stage3_v1', predictions: [{ bad: 1 }] }),
    );
    await expect(
      scoreStage3WithModal([{ category: 'laptop' }]),
    ).rejects.toThrow();
  });
});

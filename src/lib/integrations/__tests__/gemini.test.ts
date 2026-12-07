import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGenerateContent, mockGoogleGenAI } = vi.hoisted(() => {
  const mockGenerateContent = vi.fn();
  const mockGoogleGenAI = vi.fn(function MockGoogleGenAI() {
    return {
      models: {
        generateContent: mockGenerateContent,
      },
    };
  });
  return { mockGenerateContent, mockGoogleGenAI };
});

vi.mock('@google/genai', () => ({
  GoogleGenAI: mockGoogleGenAI,
  ThinkingLevel: {
    MINIMAL: 'MINIMAL',
    LOW: 'LOW',
    MEDIUM: 'MEDIUM',
    HIGH: 'HIGH',
  },
}));

import {
  GEMINI_STAGE2_MODEL,
  STAGE2_RESPONSE_JSON_SCHEMA,
  STAGE2_SYSTEM_INSTRUCTION,
  resetGeminiClientCache,
  triageListingWithGemini,
} from '../gemini';

function makeValidDiagnosisJson(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    schema_version: 'v1.0',
    category: 'laptop',
    normalized_model: 'Lenovo ThinkPad T14 Gen 2',
    normalized_sku_key: 'laptop::lenovo_thinkpad_t14_gen2_i5',
    predicted_fault_code: 'cracked_screen',
    fault_summary: 'Cracked 14" FHD LCD panel; boots cleanly to BIOS.',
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
    est_parts_needed: [{ part_name: '14" FHD IPS eDP LCD', est_cost_usd: 42 }],
    est_repair_hours: 1.25,
    ifixit_search_query: 'Lenovo ThinkPad T14 Gen 2',
    seller_questions: ['Can you confirm no BIOS supervisor password is set?'],
    confidence: 0.92,
    ...overrides,
  });
}

describe('Stage 2 Gemini Multimodal Triage', () => {
  const originalEnv = { ...process.env };
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    resetGeminiClientCache();
    mockGenerateContent.mockReset();
    mockGoogleGenAI.mockClear();

    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    process.env = { ...originalEnv };
  });

  it('calls gemini-3.5-flash-lite with ThinkingLevel.MINIMAL, caps images at 3, places text first, and Zod-validates output', async () => {
    fetchMock.mockImplementation(
      async (url: string) =>
        new Response(Buffer.from(`img-bytes-${url}`), {
          status: 200,
          headers: { 'content-type': 'image/jpeg' },
        }),
    );

    mockGenerateContent.mockResolvedValueOnce({
      text: makeValidDiagnosisJson(),
    });

    const result = await triageListingWithGemini({
      title: 'Lenovo ThinkPad T14 Gen 2 Cracked Screen',
      categoryHint: 'laptop',
      conditionLabel: 'For parts or not working',
      askPrice: 68,
      inboundShipping: 14,
      descriptionText: 'Boots to BIOS, cracked LCD.',
      imageUrls: [
        'https://img.example.com/1.jpg',
        'https://img.example.com/2.jpg',
        'https://img.example.com/3.jpg',
        'https://img.example.com/4.jpg',
        'https://img.example.com/5.jpg',
      ],
    });

    // Only the first 3 images are fetched and attached
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(result.imagesAttached).toBe(3);
    expect(result.llmModelId).toBe(GEMINI_STAGE2_MODEL);
    expect(result.diagnosis.normalized_sku_key).toBe(
      'laptop::lenovo_thinkpad_t14_gen2_i5',
    );

    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    const callArg = mockGenerateContent.mock.calls[0][0] as {
      model: string;
      contents: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }>;
      config: {
        systemInstruction: string;
        thinkingConfig: { thinkingLevel: string };
        responseMimeType: string;
        responseJsonSchema: unknown;
      };
    };

    expect(callArg.model).toBe('gemini-3.5-flash-lite');
    expect(callArg.config.thinkingConfig).toEqual({ thinkingLevel: 'MINIMAL' });
    expect(callArg.config.responseMimeType).toBe('application/json');
    expect(callArg.config.responseJsonSchema).toBe(STAGE2_RESPONSE_JSON_SCHEMA);
    expect(callArg.config.systemInstruction).toBe(STAGE2_SYSTEM_INSTRUCTION);

    // Text part strictly BEFORE image inlineData parts
    expect(callArg.contents).toHaveLength(4);
    expect(typeof callArg.contents[0].text).toBe('string');
    expect(callArg.contents[0].text).toContain('Lenovo ThinkPad T14 Gen 2');
    for (let i = 1; i <= 3; i += 1) {
      expect(callArg.contents[i].inlineData?.mimeType).toBe('image/jpeg');
      expect(callArg.contents[i].inlineData?.data).toBeTruthy();
    }
  });

  it('skips unreachable or non-image URLs gracefully without failing triage', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response('Not found', { status: 404 }))
      .mockResolvedValueOnce(
        new Response('<html>bad</html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
      )
      .mockRejectedValueOnce(new Error('network timeout'));

    mockGenerateContent.mockResolvedValueOnce({
      text: makeValidDiagnosisJson(),
    });

    const result = await triageListingWithGemini({
      title: 'ThinkPad T14 Gen 2',
      askPrice: 68,
      inboundShipping: 14,
      imageUrls: [
        'https://img.example.com/missing.jpg',
        'https://img.example.com/html.html',
        'https://img.example.com/timeout.jpg',
      ],
    });

    expect(result.imagesAttached).toBe(0);
    const callArg = mockGenerateContent.mock.calls[0][0] as {
      contents: Array<{ text?: string }>;
    };
    expect(callArg.contents).toHaveLength(1);
    expect(callArg.contents[0].text).toContain('ThinkPad T14 Gen 2');
  });

  it('throws Zod validation error when Gemini returns invalid schema payload', async () => {
    mockGenerateContent.mockResolvedValueOnce({
      text: makeValidDiagnosisJson({
        schema_version: 'v0.9',
        repair_tier: 'magic_fix',
      }),
    });

    await expect(
      triageListingWithGemini({
        title: 'Broken laptop',
        askPrice: 50,
        inboundShipping: 10,
      }),
    ).rejects.toThrow();
  });

  it('falls back to gemini-3.1-flash-lite or gemini-3.5-flash on transient 503 unavailability', async () => {
    mockGenerateContent
      .mockRejectedValueOnce(
        new Error('{"error":{"code":503,"status":"UNAVAILABLE"}}'),
      )
      .mockRejectedValueOnce(
        new Error('{"error":{"code":503,"status":"UNAVAILABLE"}}'),
      )
      .mockResolvedValueOnce({
        text: makeValidDiagnosisJson(),
      });

    const result = await triageListingWithGemini({
      title: 'ThinkPad T14 Gen 2',
      askPrice: 68,
      inboundShipping: 14,
    });

    expect(mockGenerateContent).toHaveBeenCalledTimes(3);
    expect(result.llmModelId).toBe('gemini-3.1-flash-lite');
  });

  it('falls back cleanly when a Gemini model aborts on timeout', async () => {
    const abortErr = new Error('This operation was aborted');
    abortErr.name = 'AbortError';
    mockGenerateContent
      .mockRejectedValueOnce(abortErr)
      .mockResolvedValueOnce({
        text: makeValidDiagnosisJson(),
      });

    const result = await triageListingWithGemini({
      title: 'ThinkPad T14 Gen 2',
      askPrice: 68,
      inboundShipping: 14,
    });

    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
    expect(result.llmModelId).toBe('gemini-3.6-flash');
  });
});

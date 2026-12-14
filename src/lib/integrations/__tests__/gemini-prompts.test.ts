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
  GEMINI_COPILOT_MODEL,
  GEMINI_STAGE2_MODEL,
  askRepairCopilot,
  extractLocalListingFromPaste,
  generateResaleListingCopy,
  resetGeminiClientCache,
} from '../gemini';

describe('Gemini Prompts B, C, and D', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    resetGeminiClientCache();
    mockGenerateContent.mockReset();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('Prompt B extracts messy local listing with text before up to 4 inline images', async () => {
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        source_detected: 'fb_marketplace',
        title: 'Lenovo ThinkPad T14 Gen 2 cracked screen',
        ask_price: 75,
        price_ambiguous: false,
        is_local_pickup_only: true,
        description_clean: 'Cracked LCD panel, boots to BIOS, local pickup.',
        seller_name: 'Alex',
        location_text: 'Irvine, CA',
        category_hint: 'laptop',
      }),
    });

    const images = Array.from({ length: 6 }, (_, i) => ({
      base64: `ZmFrZS1pbWFnZS0ke2l9-${i}`,
      mimeType: 'image/webp',
    }));

    const res = await extractLocalListingFromPaste({
      pastedText: 'ThinkPad T14 Gen 2 $75 pickup in Irvine cracked screen',
      images,
    });

    expect(res.llmModelId).toBe(GEMINI_STAGE2_MODEL);
    expect(res.imagesAttached).toBe(4);
    expect(res.extraction.source_detected).toBe('fb_marketplace');
    expect(res.extraction.ask_price).toBe(75);

    const callArg = mockGenerateContent.mock.calls[0][0] as {
      contents: Array<{ text?: string; inlineData?: unknown }>;
    };
    expect(callArg.contents).toHaveLength(5);
    expect(typeof callArg.contents[0].text).toBe('string');
    expect(callArg.contents[1].inlineData).toBeDefined();
  });

  it('Prompt C runs gemini-3.8-flash grounded in <ifixit_context> and falls back to 3.5-flash-lite on 429', async () => {
    mockGenerateContent
      .mockRejectedValueOnce(new Error('429 RESOURCE_EXHAUSTED'))
      .mockResolvedValueOnce({
        text: JSON.stringify({
          referenced_step_number: 4,
          visual_observation: 'eDP display latch is partially lifted.',
          next_action_steps: [
            'Disconnect internal battery cable first.',
            'Flip the metal locking bail down firmly until flush.',
          ],
          safety_warnings: ['Unplug battery before reseating eDP cable.'],
          escalate_to_part_out: false,
          uncertainty_note: null,
        }),
      });

    const res = await askRepairCopilot({
      deviceModel: 'Lenovo ThinkPad T14 Gen 2',
      faultSummary: 'Cracked 14 inch LCD',
      userQuestion: 'Is this display latch seated properly?',
      ifixitContext: {
        guideTitle: 'ThinkPad T14 Display Replacement',
        guideUrl: 'https://www.ifixit.com/Guide/T14/12345',
        tools: ['Phillips #0', 'Spudger'],
        steps: [
          {
            stepNumber: 4,
            title: 'Disconnect eDP cable',
            text: 'Flip the retaining bracket up and pull straight back.',
          },
        ],
        completedStepNumbers: [1, 2],
      },
      benchPhoto: { base64: 'YWJj', mimeType: 'image/webp' },
    });

    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
    expect(mockGenerateContent.mock.calls[0][0].model).toBe(
      GEMINI_COPILOT_MODEL,
    );
    expect(mockGenerateContent.mock.calls[0][0].config.thinkingConfig).toEqual({
      thinkingLevel: 'LOW',
    });
    expect(mockGenerateContent.mock.calls[1][0].model).toBe(
      GEMINI_STAGE2_MODEL,
    );
    expect(mockGenerateContent.mock.calls[1][0].config.thinkingConfig).toEqual({
      thinkingLevel: 'MINIMAL',
    });
    expect(res.llmModelId).toBe(GEMINI_STAGE2_MODEL);
    expect(res.photoAttached).toBe(true);
    expect(res.reply.referenced_step_number).toBe(4);
    expect(res.reply.escalate_to_part_out).toBe(false);

    const firstPrompt = mockGenerateContent.mock.calls[0][0].contents[0]
      .text as string;
    expect(firstPrompt).toContain('<ifixit_context>');
    expect(firstPrompt).toContain('ThinkPad T14 Display Replacement');
  });

  it('Prompt D generates channel-grounded resale listing copy', async () => {
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        target_channel: 'local_cash',
        listing_title: 'Lenovo ThinkPad T14 Gen 2 14" FHD Laptop — Fresh LCD',
        condition_summary: 'Refurbished, tested working',
        body_markdown: 'Installed brand-new 14" FHD IPS panel and verified BIOS/stress test.',
        testing_checklist: ['Display OK', 'USB-C Charging OK', 'Keyboard OK'],
        disclosure_bullets: ['New aftermarket FHD IPS panel installed.'],
        suggested_list_price_usd: 295,
      }),
    });

    const res = await generateResaleListingCopy({
      deviceModel: 'Lenovo ThinkPad T14 Gen 2',
      category: 'laptop',
      targetChannel: 'local_cash',
      faultSummary: 'Cracked LCD panel',
      repairSucceeded: true,
      partsReplaced: ['14" FHD IPS eDP LCD'],
      notes: 'Passed 30m burn-in',
      suggestedPriceUsd: 295,
    });

    expect(res.llmModelId).toBe(GEMINI_STAGE2_MODEL);
    expect(res.copy.target_channel).toBe('local_cash');
    expect(res.copy.suggested_list_price_usd).toBe(295);
  });
});

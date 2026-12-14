import { GoogleGenAI, ThinkingLevel, type Part } from '@google/genai';
import { z } from 'zod';
import type { DeviceCategory, ExitChannel } from '../types/domain';

if (typeof window !== 'undefined') {
  throw new Error(
    'src/lib/integrations/gemini.ts is server-only and cannot be imported in client bundles.',
  );
}

export const GEMINI_STAGE2_MODEL = 'gemini-3.5-flash-lite';
export const GEMINI_COPILOT_MODEL = 'gemini-3.8-flash';
export const GEMINI_STAGE2_FALLBACK_MODELS = [
  GEMINI_STAGE2_MODEL,
  'gemini-3.6-flash',
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash',
] as const;
export const GEMINI_COPILOT_FALLBACK_MODELS = [
  GEMINI_COPILOT_MODEL,
  GEMINI_STAGE2_MODEL,
  'gemini-3.6-flash',
  'gemini-3.5-flash',
] as const;
const MAX_TRIAGE_IMAGES = 3;
const MAX_LOCAL_PASTE_IMAGES = 4;
const IMAGE_FETCH_TIMEOUT_MS = 5000;
const GEMINI_REQUEST_TIMEOUT_MS = 15000;

export const PREDICTED_FAULT_CODES = [
  'cracked_screen',
  'dead_battery',
  'missing_storage_ram',
  'cooling_fan_thermal',
  'charging_port_modular',
  'keyboard_trackpad',
  'optical_drive_stick',
  'untested_no_charger',
  'cosmetic_hinge_bezel',
  'gpu_artifact_code43',
  'no_power_board_short',
  'liquid_corrosion',
  'activation_bios_lock',
  'other_modular',
  'other_board_level',
] as const;

export const stage2DiagnosisSchema = z.object({
  schema_version: z.literal('v1.0'),
  category: z.enum([
    'pc_gpu',
    'laptop',
    'phone_tablet',
    'console',
    'camera',
    'audio',
  ]),
  normalized_model: z.string().min(1),
  normalized_sku_key: z.string().min(1),
  predicted_fault_code: z.enum(PREDICTED_FAULT_CODES),
  fault_summary: z.string().min(1),
  repair_tier: z.enum(['tier_1_modular', 'tier_2_board_level', 'unfixable']),
  hard_disqualifiers: z.array(z.string()).max(6),
  visual_red_flags: z.object({
    missing_screws: z.boolean(),
    pry_marks: z.boolean(),
    liquid_damage: z.boolean(),
    crushed_frame: z.boolean(),
    prior_repair_attempt: z.boolean(),
  }),
  has_power_cord: z.boolean().nullable(),
  powers_on_evidence: z.boolean().nullable(),
  est_parts_needed: z
    .array(
      z.object({
        part_name: z.string().min(1),
        est_cost_usd: z.number().finite().nonnegative(),
      }),
    )
    .max(5),
  est_repair_hours: z.number().finite().min(0.25).max(10),
  ifixit_search_query: z.string().min(1),
  seller_questions: z.array(z.string()).max(3),
  confidence: z.number().finite().min(0).max(1),
});

export type Stage2Diagnosis = z.infer<typeof stage2DiagnosisSchema>;

export const STAGE2_RESPONSE_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'schema_version',
    'category',
    'normalized_model',
    'normalized_sku_key',
    'predicted_fault_code',
    'fault_summary',
    'repair_tier',
    'hard_disqualifiers',
    'visual_red_flags',
    'has_power_cord',
    'powers_on_evidence',
    'est_parts_needed',
    'est_repair_hours',
    'ifixit_search_query',
    'seller_questions',
    'confidence',
  ],
  properties: {
    schema_version: { type: 'string', enum: ['v1.0'] },
    category: {
      type: 'string',
      enum: [
        'pc_gpu',
        'laptop',
        'phone_tablet',
        'console',
        'camera',
        'audio',
      ],
    },
    normalized_model: { type: 'string' },
    normalized_sku_key: { type: 'string' },
    predicted_fault_code: {
      type: 'string',
      enum: [...PREDICTED_FAULT_CODES],
    },
    fault_summary: { type: 'string' },
    repair_tier: {
      type: 'string',
      enum: ['tier_1_modular', 'tier_2_board_level', 'unfixable'],
    },
    hard_disqualifiers: {
      type: 'array',
      maxItems: 6,
      items: { type: 'string' },
    },
    visual_red_flags: {
      type: 'object',
      additionalProperties: false,
      required: [
        'missing_screws',
        'pry_marks',
        'liquid_damage',
        'crushed_frame',
        'prior_repair_attempt',
      ],
      properties: {
        missing_screws: { type: 'boolean' },
        pry_marks: { type: 'boolean' },
        liquid_damage: { type: 'boolean' },
        crushed_frame: { type: 'boolean' },
        prior_repair_attempt: { type: 'boolean' },
      },
    },
    has_power_cord: { type: ['boolean', 'null'] },
    powers_on_evidence: { type: ['boolean', 'null'] },
    est_parts_needed: {
      type: 'array',
      maxItems: 5,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['part_name', 'est_cost_usd'],
        properties: {
          part_name: { type: 'string' },
          est_cost_usd: { type: 'number', minimum: 0 },
        },
      },
    },
    est_repair_hours: { type: 'number', minimum: 0.25, maximum: 10 },
    ifixit_search_query: { type: 'string' },
    seller_questions: {
      type: 'array',
      maxItems: 3,
      items: { type: 'string' },
    },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
  },
} as const;

export const STAGE2_SYSTEM_INSTRUCTION = `You are a Senior Hardware Triage Engineer evaluating broken/for-parts consumer electronics listings for modular refurbishment profitability.

Analyze the listing title, seller description, and any attached listing photos carefully:
1. Classify the device into one of: pc_gpu, laptop, phone_tablet, console, camera, audio.
2. Normalize the exact commercial model name (normalized_model) and produce a canonical normalized_sku_key formatted strictly as "{category}::{brand}_{model}_{key_spec}" in lowercase snake_case (for example: "laptop::lenovo_thinkpad_t14_gen2_i5" or "pc_gpu::asus_rog_strix_rtx_3080_10gb").
3. Assign repair_tier strictly:
   - "tier_1_modular": Swappable assemblies only (screens, batteries, fans, RAM/SSD, removable power boards, modular flex/ports, blown fuses without board burns).
   - "tier_2_board_level": Micro-soldering, BGA/VRAM/GPU core rework, torn HDMI/USB-C PCB pads, Code 43 artifacts, motherboard liquid corrosion or dead-short diagnostics.
   - "unfixable": Snapped PCB, burned silicon, or economically unviable parts hull.
4. Inspect every attached photo for visual_red_flags: missing_screws, pry_marks, liquid_damage, crushed_frame, prior_repair_attempt.
5. Flag locks or catastrophic board traps in hard_disqualifiers (e.g., "icloud_activation_lock", "mdm_enrolled", "bios_computrace_lock", "bent_cpu_pins", "ripped_pcb_pads", "liquid_board_short").
6. For vague or untested listings (e.g. missing charger, no power confirmation), generate 2-3 polite, concise pre-buy seller_questions to clarify return/power/lock status before bidding.
7. Never fabricate specs not stated or visible in the listing. Return null for has_power_cord or powers_on_evidence whenever uncertain.
8. Output strictly valid JSON matching schema_version "v1.0".`;

let cachedClient: GoogleGenAI | null = null;

/**
 * Lazily initializes the server-only Gemini SDK client.
 */
export function getGeminiClient(): GoogleGenAI {
  if (typeof window !== 'undefined') {
    throw new Error(
      'getGeminiClient() cannot be invoked in a browser environment.',
    );
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('Missing GEMINI_API_KEY environment variable.');
  }

  if (!cachedClient) {
    cachedClient = new GoogleGenAI({ apiKey });
  }

  return cachedClient;
}

export function resetGeminiClientCache(): void {
  cachedClient = null;
}

async function fetchImageAsInlinePart(url: string): Promise<Part | null> {
  try {
    const response = await fetch(url, {
      method: 'GET',
      signal: AbortSignal.timeout(IMAGE_FETCH_TIMEOUT_MS),
    });

    if (!response.ok) {
      return null;
    }

    const rawMime = response.headers.get('content-type') ?? '';
    const mimeType = rawMime.split(';')[0].trim().toLowerCase();
    if (!mimeType.startsWith('image/')) {
      return null;
    }

    const buffer = await response.arrayBuffer();
    if (buffer.byteLength === 0) {
      return null;
    }

    return {
      inlineData: {
        mimeType,
        data: Buffer.from(buffer).toString('base64'),
      },
    };
  } catch {
    return null;
  }
}

export interface TriageListingInput {
  title: string;
  categoryHint?: DeviceCategory;
  conditionLabel?: string | null;
  askPrice: number;
  inboundShipping: number;
  descriptionText?: string | null;
  shortDescription?: string | null;
  imageUrls?: string[];
  inlineImages?: InlineImageInput[];
}

export interface TriageListingResult {
  diagnosis: Stage2Diagnosis;
  llmModelId: string;
  rawJson: Stage2Diagnosis;
  imagesAttached: number;
}

function buildUserPrompt(input: TriageListingInput): string {
  const description =
    input.descriptionText?.trim() ||
    input.shortDescription?.trim() ||
    'No extended description provided.';

  return [
    `Title: ${input.title}`,
    input.categoryHint ? `Category Hint: ${input.categoryHint}` : null,
    input.conditionLabel ? `Condition Label: ${input.conditionLabel}` : null,
    `Ask Price (USD): $${input.askPrice.toFixed(2)}`,
    `Inbound Shipping (USD): $${input.inboundShipping.toFixed(2)}`,
    `Seller Text:\n${description}`,
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
}

function isTransientGeminiAvailabilityError(error: unknown): boolean {
  if (
    error instanceof Error &&
    (error.name === 'AbortError' || error.name === 'TimeoutError')
  ) {
    return true;
  }
  const message =
    error instanceof Error ? error.message : JSON.stringify(error ?? '');
  return (
    message.includes('"code":503') ||
    message.includes('"code":429') ||
    message.includes('UNAVAILABLE') ||
    message.includes('RESOURCE_EXHAUSTED') ||
    message.includes('AbortError') ||
    message.includes('TimeoutError')
  );
}

async function generateStructuredGeminiJson<T>(params: {
  models: readonly string[];
  systemInstruction: string;
  contents: Part[];
  responseJsonSchema: Record<string, unknown>;
  schema: z.ZodType<T>;
  label: string;
  thinkingLevel?: ThinkingLevel;
  timeoutMs?: number;
}): Promise<{ data: T; llmModelId: string }> {
  const client = getGeminiClient();
  let response: Awaited<ReturnType<typeof client.models.generateContent>> | null =
    null;
  let usedModel: string = params.models[0] ?? GEMINI_STAGE2_MODEL;
  let lastError: unknown;

  for (const model of params.models) {
    const resolvedThinkingLevel =
      params.thinkingLevel ??
      (model.includes('flash-lite')
        ? ThinkingLevel.MINIMAL
        : ThinkingLevel.LOW);
    try {
      response = await client.models.generateContent({
        model,
        contents: params.contents,
        config: {
          abortSignal: AbortSignal.timeout(
            params.timeoutMs ?? GEMINI_REQUEST_TIMEOUT_MS,
          ),
          systemInstruction: params.systemInstruction,
          // Gemini 3.x flash-lite supports MINIMAL; full 3.x flash models require LOW+.
          thinkingConfig: {
            thinkingLevel: resolvedThinkingLevel,
          },
          responseMimeType: 'application/json',
          responseJsonSchema: params.responseJsonSchema,
        },
      });
      usedModel = model;
      break;
    } catch (error) {
      lastError = error;
      if (!isTransientGeminiAvailabilityError(error)) {
        throw error;
      }
    }
  }

  if (!response) {
    throw lastError instanceof Error
      ? lastError
      : new Error(`All Gemini ${params.label} models are temporarily unavailable.`);
  }

  const text = response.text?.trim();
  if (!text) {
    throw new Error(`Gemini ${params.label} returned an empty response.`);
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(text);
  } catch (error) {
    throw new Error(
      `Gemini ${params.label} returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  return {
    data: params.schema.parse(parsedJson),
    llmModelId: usedModel,
  };
}

/**
 * Runs Stage 2 multimodal hardware triage using Gemini 3.5 Flash-Lite
 * (with automatic 503/429 fallback to 3.6-flash / 3.1-flash-lite / 3.5-flash),
 * placing the text part strictly before up to 3 image inlineData parts.
 */
export async function triageListingWithGemini(
  input: TriageListingInput,
): Promise<TriageListingResult> {
  const inlineParts: Part[] = (input.inlineImages ?? [])
    .slice(0, MAX_TRIAGE_IMAGES)
    .filter(
      (img) => img.base64.trim().length > 0 && img.mimeType.startsWith('image/'),
    )
    .map((img) => ({
      inlineData: {
        mimeType: img.mimeType,
        data: img.base64,
      },
    }));

  const remainingSlots = Math.max(0, MAX_TRIAGE_IMAGES - inlineParts.length);
  const cappedUrls = (input.imageUrls ?? []).slice(0, remainingSlots);
  const fetchedParts = await Promise.all(
    cappedUrls.map((url) => fetchImageAsInlinePart(url)),
  );
  const imageParts = [
    ...inlineParts,
    ...fetchedParts.filter((part): part is Part => part !== null),
  ];

  // Order contents strictly with text part BEFORE image parts per Gemini best practices.
  const contents: Part[] = [
    { text: buildUserPrompt(input) },
    ...imageParts,
  ];

  const { data: diagnosis, llmModelId } = await generateStructuredGeminiJson({
    models: GEMINI_STAGE2_FALLBACK_MODELS,
    systemInstruction: STAGE2_SYSTEM_INSTRUCTION,
    contents,
    responseJsonSchema: STAGE2_RESPONSE_JSON_SCHEMA,
    schema: stage2DiagnosisSchema,
    label: 'Stage 2 triage',
  });

  return {
    diagnosis,
    llmModelId,
    rawJson: diagnosis,
    imagesAttached: imageParts.length,
  };
}

// ============================================================================
// Prompt B: Local Quick-Paste & Screenshot Extractor
// ============================================================================

export const localPasteExtractionSchema = z.object({
  source_detected: z.enum(['fb_marketplace', 'offerup', 'govdeals', 'manual']),
  title: z.string().min(1),
  ask_price: z.number().finite().nonnegative().nullable(),
  price_ambiguous: z.boolean(),
  is_local_pickup_only: z.boolean(),
  description_clean: z.string().min(1),
  seller_name: z.string().nullable(),
  location_text: z.string().nullable(),
  category_hint: z
    .enum(['pc_gpu', 'laptop', 'phone_tablet', 'console', 'camera', 'audio'])
    .nullable(),
});

export type LocalPasteExtraction = z.infer<typeof localPasteExtractionSchema>;

export const LOCAL_PASTE_RESPONSE_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'source_detected',
    'title',
    'ask_price',
    'price_ambiguous',
    'is_local_pickup_only',
    'description_clean',
    'seller_name',
    'location_text',
    'category_hint',
  ],
  properties: {
    source_detected: {
      type: 'string',
      enum: ['fb_marketplace', 'offerup', 'govdeals', 'manual'],
    },
    title: { type: 'string' },
    ask_price: { type: ['number', 'null'] },
    price_ambiguous: { type: 'boolean' },
    is_local_pickup_only: { type: 'boolean' },
    description_clean: { type: 'string' },
    seller_name: { type: ['string', 'null'] },
    location_text: { type: ['string', 'null'] },
    category_hint: {
      type: ['string', 'null'],
      enum: [
        'pc_gpu',
        'laptop',
        'phone_tablet',
        'console',
        'camera',
        'audio',
        null,
      ],
    },
  },
};

export const LOCAL_PASTE_SYSTEM_INSTRUCTION = `You extract structured hardware listing details from messy Facebook Marketplace, OfferUp, GovDeals, or local classifieds copy-paste text and screenshots.
Rules:
1. Detect source_detected: "fb_marketplace", "offerup", "govdeals", or "manual".
2. Extract clean product title and cleaned description_clean preserving all stated faults, accessories, lock mentions, or lot counts.
3. Extract numeric ask_price in USD. If the post uses "$1234", "$0", "OBO", "Make offer", or bundles multiple items with unclear pricing, set price_ambiguous: true.
4. Set is_local_pickup_only: true unless shipping is explicitly offered.
5. Never invent specs not visible in text or screenshots. Return null for unknown seller_name, location_text, or category_hint.`;

export interface InlineImageInput {
  base64: string;
  mimeType: string;
}

export async function extractLocalListingFromPaste(input: {
  pastedText?: string | null;
  images?: InlineImageInput[];
  askPriceOverride?: number | null;
}): Promise<{
  extraction: LocalPasteExtraction;
  llmModelId: string;
  imagesAttached: number;
}> {
  const imageParts: Part[] = (input.images ?? [])
    .slice(0, MAX_LOCAL_PASTE_IMAGES)
    .filter((img) => img.base64.trim().length > 0 && img.mimeType.startsWith('image/'))
    .map((img) => ({
      inlineData: {
        mimeType: img.mimeType,
        data: img.base64,
      },
    }));

  const textBody = [
    input.pastedText?.trim()
      ? `Raw Pasted Listing Text:\n${input.pastedText.trim()}`
      : 'No raw text pasted; inspect the attached screenshots carefully.',
    input.askPriceOverride !== null && input.askPriceOverride !== undefined
      ? `Operator Ask Price Override (USD): $${input.askPriceOverride.toFixed(2)}`
      : null,
  ]
    .filter((line): line is string => line !== null)
    .join('\n\n');

  const contents: Part[] = [{ text: textBody }, ...imageParts];

  const { data: extraction, llmModelId } = await generateStructuredGeminiJson({
    models: GEMINI_STAGE2_FALLBACK_MODELS,
    systemInstruction: LOCAL_PASTE_SYSTEM_INSTRUCTION,
    contents,
    responseJsonSchema: LOCAL_PASTE_RESPONSE_JSON_SCHEMA,
    schema: localPasteExtractionSchema,
    label: 'Prompt B local paste extraction',
  });

  return {
    extraction,
    llmModelId,
    imagesAttached: imageParts.length,
  };
}

// ============================================================================
// Prompt C: iFixit-Grounded Repair Bench Copilot
// ============================================================================

export const repairCopilotResponseSchema = z.object({
  referenced_step_number: z.number().int().positive().nullable(),
  visual_observation: z.string().min(1),
  next_action_steps: z.array(z.string().min(1)).min(1).max(5),
  safety_warnings: z.array(z.string().min(1)).max(5),
  escalate_to_part_out: z.boolean(),
  uncertainty_note: z.string().nullable(),
});

export type RepairCopilotResponse = z.infer<typeof repairCopilotResponseSchema>;

export const COPILOT_RESPONSE_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'referenced_step_number',
    'visual_observation',
    'next_action_steps',
    'safety_warnings',
    'escalate_to_part_out',
    'uncertainty_note',
  ],
  properties: {
    referenced_step_number: { type: ['integer', 'null'] },
    visual_observation: { type: 'string' },
    next_action_steps: { type: 'array', items: { type: 'string' }, maxItems: 5 },
    safety_warnings: { type: 'array', items: { type: 'string' }, maxItems: 5 },
    escalate_to_part_out: { type: 'boolean' },
    uncertainty_note: { type: ['string', 'null'] },
  },
};

export const REPAIR_COPILOT_SYSTEM_INSTRUCTION = `You are an expert bench electronics repair copilot assisting a technician during hardware disassembly and reassembly.
Rules:
1. Ground every recommendation strictly in the provided <ifixit_context> guide steps/tools and the user's bench photo or question.
2. Reference the exact step number (referenced_step_number) when applicable, or null if no specific guide step matches.
3. Provide 1-5 concise, actionable next_action_steps and always include relevant safety_warnings (battery disconnect, ESD, stripped fasteners, hot-air/capacitor hazards).
4. Set escalate_to_part_out: true if visual evidence or symptoms show torn PCB pads, burned silicon, heavy board corrosion, or unrecoverable damage beyond modular repair.
5. Never hallucinate unseen components. If the photo is blurry or the symptom is ambiguous, explain what needs clearer inspection in uncertainty_note.`;

export interface RepairCopilotInput {
  deviceModel: string;
  faultSummary: string;
  userQuestion: string;
  ifixitContext?: {
    guideTitle: string;
    guideUrl: string;
    tools: string[];
    steps: Array<{ stepNumber: number; title: string; text: string }>;
    completedStepNumbers: number[];
  } | null;
  recentTurns?: Array<{ role: 'user' | 'assistant'; text: string }>;
  benchPhoto?: InlineImageInput | null;
}

export async function askRepairCopilot(input: RepairCopilotInput): Promise<{
  reply: RepairCopilotResponse;
  llmModelId: string;
  photoAttached: boolean;
}> {
  const ctx = input.ifixitContext;
  const ifixitBlock = ctx
    ? [
        '<ifixit_context>',
        `Guide: ${ctx.guideTitle} (${ctx.guideUrl})`,
        `Tools: ${ctx.tools.length > 0 ? ctx.tools.join(', ') : 'Standard precision toolkit'}`,
        `Completed Steps: ${ctx.completedStepNumbers.length > 0 ? ctx.completedStepNumbers.join(', ') : 'None yet'}`,
        'Steps:',
        ...ctx.steps
          .slice(0, 25)
          .map(
            (s) =>
              `  Step ${s.stepNumber}: ${s.title || 'Procedure'} — ${s.text.slice(0, 260)}`,
          ),
        '</ifixit_context>',
      ].join('\n')
    : '<ifixit_context>\nNo linked iFixit guide is attached to this repair; give general modular diagnostics and safety warnings.\n</ifixit_context>';

  const historyBlock =
    input.recentTurns && input.recentTurns.length > 0
      ? [
          'Recent Bench Chat:',
          ...input.recentTurns
            .slice(-4)
            .map((t) => `${t.role.toUpperCase()}: ${t.text}`),
        ].join('\n')
      : null;

  const promptText = [
    `Device: ${input.deviceModel}`,
    `Initial Triage Fault: ${input.faultSummary}`,
    ifixitBlock,
    historyBlock,
    `Technician Question: ${input.userQuestion}`,
  ]
    .filter((v): v is string => Boolean(v))
    .join('\n\n');

  const contents: Part[] = [{ text: promptText }];
  let photoAttached = false;
  if (
    input.benchPhoto &&
    input.benchPhoto.base64.trim().length > 0 &&
    input.benchPhoto.mimeType.startsWith('image/')
  ) {
    contents.push({
      inlineData: {
        mimeType: input.benchPhoto.mimeType,
        data: input.benchPhoto.base64,
      },
    });
    photoAttached = true;
  }

  const { data: reply, llmModelId } = await generateStructuredGeminiJson({
    models: GEMINI_COPILOT_FALLBACK_MODELS,
    systemInstruction: REPAIR_COPILOT_SYSTEM_INSTRUCTION,
    contents,
    responseJsonSchema: COPILOT_RESPONSE_JSON_SCHEMA,
    schema: repairCopilotResponseSchema,
    label: 'Prompt C repair copilot',
    timeoutMs: 25000,
  });

  return { reply, llmModelId, photoAttached };
}

// ============================================================================
// Prompt D: Resale Copywriter
// ============================================================================

export const resaleListingCopySchema = z.object({
  target_channel: z.enum([
    'ebay',
    'ebay_store_pc',
    'jawa',
    'swappa',
    'local_cash',
  ]),
  listing_title: z.string().min(1).max(120),
  condition_summary: z.string().min(1),
  body_markdown: z.string().min(1),
  testing_checklist: z.array(z.string().min(1)).min(1).max(8),
  disclosure_bullets: z.array(z.string().min(1)).max(6),
  suggested_list_price_usd: z.number().finite().positive(),
});

export type ResaleListingCopy = z.infer<typeof resaleListingCopySchema>;

export const RESALE_COPY_RESPONSE_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'target_channel',
    'listing_title',
    'condition_summary',
    'body_markdown',
    'testing_checklist',
    'disclosure_bullets',
    'suggested_list_price_usd',
  ],
  properties: {
    target_channel: {
      type: 'string',
      enum: ['ebay', 'ebay_store_pc', 'jawa', 'swappa', 'local_cash'],
    },
    listing_title: { type: 'string' },
    condition_summary: { type: 'string' },
    body_markdown: { type: 'string' },
    testing_checklist: { type: 'array', items: { type: 'string' }, maxItems: 8 },
    disclosure_bullets: { type: 'array', items: { type: 'string' }, maxItems: 6 },
    suggested_list_price_usd: { type: 'number' },
  },
};

export const RESALE_COPY_SYSTEM_INSTRUCTION = `You write transparent, high-converting hardware resale listing copy grounded strictly in the verified repair bench log.
Rules:
1. Tailor tone and formatting for target_channel (eBay / eBay Store PC <=80 char SEO title, Jawa PC gamer clarity, Swappa strict condition honesty, Local Cash concise pickup summary).
2. Accurately disclose any replaced parts, repairs performed, and current functional/cosmetic condition — never conceal defects or fabricate tests not logged.
3. Distinguish between "Refurbished / Tested Working" (when repair_succeeded is true) and "For Parts / Salvage" (when repair_succeeded is false).`;

export interface GenerateResaleCopyInput {
  deviceModel: string;
  category: DeviceCategory;
  targetChannel: ExitChannel;
  faultSummary: string;
  repairSucceeded: boolean;
  partsReplaced: string[];
  notes?: string | null;
  suggestedPriceUsd: number;
}

export async function generateResaleListingCopy(
  input: GenerateResaleCopyInput,
): Promise<{ copy: ResaleListingCopy; llmModelId: string }> {
  const promptText = [
    `Device Model: ${input.deviceModel}`,
    `Category: ${input.category}`,
    `Target Exit Channel: ${input.targetChannel}`,
    `Initial Fault Summary: ${input.faultSummary}`,
    `Repair Outcome: ${input.repairSucceeded ? 'Fixed / Tested Working' : 'Failed / Selling For Parts'}`,
    `Parts Replaced / Planned: ${input.partsReplaced.length > 0 ? input.partsReplaced.join(', ') : 'None logged'}`,
    `Technician Notes: ${input.notes?.trim() || 'No extra technician notes logged.'}`,
    `Anchor List Price (USD): $${input.suggestedPriceUsd.toFixed(2)}`,
  ].join('\n');

  const { data: copy, llmModelId } = await generateStructuredGeminiJson({
    models: GEMINI_STAGE2_FALLBACK_MODELS,
    systemInstruction: RESALE_COPY_SYSTEM_INSTRUCTION,
    contents: [{ text: promptText }],
    responseJsonSchema: RESALE_COPY_RESPONSE_JSON_SCHEMA,
    schema: resaleListingCopySchema,
    label: 'Prompt D resale copywriter',
  });

  return { copy, llmModelId };
}

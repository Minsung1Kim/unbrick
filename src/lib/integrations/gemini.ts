import { GoogleGenAI, ThinkingLevel, type Part } from '@google/genai';
import { z } from 'zod';
import type { DeviceCategory } from '../types/domain';

if (typeof window !== 'undefined') {
  throw new Error(
    'src/lib/integrations/gemini.ts is server-only and cannot be imported in client bundles.',
  );
}

export const GEMINI_STAGE2_MODEL = 'gemini-3.5-flash-lite';
export const GEMINI_STAGE2_FALLBACK_MODELS = [
  GEMINI_STAGE2_MODEL,
  'gemini-3.6-flash',
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash',
] as const;
const MAX_TRIAGE_IMAGES = 3;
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

/**
 * Runs Stage 2 multimodal hardware triage using Gemini 3.5 Flash-Lite
 * (with automatic 503/429 fallback to 3.1-flash-lite / 3.5-flash),
 * placing the text part strictly before up to 3 image inlineData parts.
 */
export async function triageListingWithGemini(
  input: TriageListingInput,
): Promise<TriageListingResult> {
  const client = getGeminiClient();
  const cappedUrls = (input.imageUrls ?? []).slice(0, MAX_TRIAGE_IMAGES);
  const fetchedParts = await Promise.all(
    cappedUrls.map((url) => fetchImageAsInlinePart(url)),
  );
  const imageParts = fetchedParts.filter(
    (part): part is Part => part !== null,
  );

  // Order contents strictly with text part BEFORE image parts per Gemini best practices.
  const contents: Part[] = [
    { text: buildUserPrompt(input) },
    ...imageParts,
  ];

  let response: Awaited<ReturnType<typeof client.models.generateContent>> | null =
    null;
  let usedModel: string = GEMINI_STAGE2_MODEL;
  let lastError: unknown;

  for (const model of GEMINI_STAGE2_FALLBACK_MODELS) {
    try {
      response = await client.models.generateContent({
        model,
        contents,
        config: {
          abortSignal: AbortSignal.timeout(GEMINI_REQUEST_TIMEOUT_MS),
          systemInstruction: STAGE2_SYSTEM_INSTRUCTION,
          // Gemini 3.x uses thinkingLevel: MINIMAL instead of thinkingBudget: 0 (which triggers 400 INVALID_ARGUMENT).
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
          responseMimeType: 'application/json',
          responseJsonSchema: STAGE2_RESPONSE_JSON_SCHEMA,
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
      : new Error('All Gemini Stage 2 models are temporarily unavailable.');
  }

  const text = response.text?.trim();
  if (!text) {
    throw new Error('Gemini Stage 2 triage returned an empty response.');
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(text);
  } catch (error) {
    throw new Error(
      `Gemini Stage 2 triage returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const diagnosis = stage2DiagnosisSchema.parse(parsedJson);

  return {
    diagnosis,
    llmModelId: usedModel,
    rawJson: diagnosis,
    imagesAttached: imageParts.length,
  };
}

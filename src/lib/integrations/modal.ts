import { z } from 'zod';
import type { DeviceCategory } from '../types/domain';

if (typeof window !== 'undefined') {
  throw new Error(
    'src/lib/integrations/modal.ts is server-only and cannot be imported in client bundles.',
  );
}

const MODAL_TIMEOUT_MS = 15000;
const DEFAULT_STAGE1_PASS_THRESHOLD = 0.3;

const stage1PredictionSchema = z.object({
  pass_prob: z.number().finite().min(0).max(1),
  predicted_label: z.string().min(1),
  pass_stage1: z.boolean(),
  probs: z.record(z.string(), z.number().finite()),
});

const stage1ResponseSchema = z.object({
  model_version: z.string().min(1),
  threshold: z.number().finite(),
  predictions: z.array(stage1PredictionSchema),
});

const stage3PredictionSchema = z.object({
  p_fix: z.number().finite(),
  p_fix_raw: z.number().finite(),
  exit_ratio_p20: z.number().finite(),
  exit_ratio_p50: z.number().finite(),
  exit_ratio_p80: z.number().finite(),
});

const stage3ResponseSchema = z.object({
  model_version: z.string().min(1),
  predictions: z.array(stage3PredictionSchema),
});

export type ModalStage1Response = z.infer<typeof stage1ResponseSchema>;
export type ModalStage3Response = z.infer<typeof stage3ResponseSchema>;

export interface ModalStage1ItemInput {
  category: DeviceCategory;
  title: string;
  condition_desc?: string | null;
  description?: string | null;
}

function getModalEndpointAndSecret(): {
  endpointUrl: string | null;
  secret: string | null;
} {
  const endpointUrl =
    process.env.MODAL_ENDPOINT_URL?.trim() ||
    process.env.MODAL_INFERENCE_URL?.trim() ||
    null;
  const secret = process.env.UNBRICK_API_SECRET?.trim() || null;
  return { endpointUrl, secret };
}

export function isModalConfigured(): boolean {
  const { endpointUrl, secret } = getModalEndpointAndSecret();
  return Boolean(endpointUrl && secret);
}

export function getStage1PassThreshold(): number {
  const raw = process.env.STAGE1_PASS_THRESHOLD?.trim();
  if (!raw) return DEFAULT_STAGE1_PASS_THRESHOLD;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed >= 1) {
    return DEFAULT_STAGE1_PASS_THRESHOLD;
  }
  return parsed;
}

async function callModalEndpoint(payload: Record<string, unknown>): Promise<unknown> {
  const { endpointUrl, secret } = getModalEndpointAndSecret();
  if (!endpointUrl || !secret) {
    throw new Error(
      'Modal inference is not configured (missing MODAL_ENDPOINT_URL or UNBRICK_API_SECRET).',
    );
  }

  const response = await fetch(endpointUrl, {
    method: 'POST',
    signal: AbortSignal.timeout(MODAL_TIMEOUT_MS),
    headers: {
      'Content-Type': 'application/json',
      'X-Unbrick-Secret': secret,
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(
      `Modal inference request failed (${response.status}): ${errText || response.statusText}`,
    );
  }

  return response.json();
}

/**
 * Batch-scores Pass 1 listing summaries via Modal Stage 1 INT8 DistilBERT.
 */
export async function scoreStage1WithModal(
  items: ModalStage1ItemInput[],
  threshold: number = getStage1PassThreshold(),
): Promise<ModalStage1Response> {
  if (items.length === 0) {
    return {
      model_version: 'distilbert_int8_v1',
      threshold,
      predictions: [],
    };
  }

  const rawJson = await callModalEndpoint({
    mode: 'stage1',
    threshold,
    items,
  });

  return stage1ResponseSchema.parse(rawJson);
}

/**
 * Batch-scores Stage 3 tabular feature snapshots via Modal XGBoost + LightGBM quantiles.
 */
export async function scoreStage3WithModal(
  rows: Array<Record<string, unknown>>,
): Promise<ModalStage3Response> {
  if (rows.length === 0) {
    return {
      model_version: 'stage3_v1',
      predictions: [],
    };
  }

  const rawJson = await callModalEndpoint({
    mode: 'stage3',
    rows,
  });

  return stage3ResponseSchema.parse(rawJson);
}

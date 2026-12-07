import { z } from 'zod';
import { createAdminClient } from '../supabase/admin';
import type { IfixitToolRef } from '../types/domain';

const IFIXIT_API_BASE = 'https://www.ifixit.com/api/2.0';
const IFIXIT_TOOLS_FALLBACK_URL = 'https://www.ifixit.com/Tools';
const IFIXIT_PARTS_FALLBACK_URL = 'https://www.ifixit.com/Parts';
const IFIXIT_CACHE_TTL_DAYS = 30;
const IFIXIT_REQUEST_TIMEOUT_MS = 12000;

const IFIXIT_NOISE_WORDS = new Set([
  'replacement',
  'replace',
  'repair',
  'teardown',
  'fix',
  'assembly',
  'screen',
  'lcd',
  'display',
  'battery',
  'fan',
  'fans',
  'cooling',
  'fuse',
  'main',
  'port',
  'hdmi',
  'door',
  'contacts',
  'body',
  'charger',
  'thermal',
  'paste',
]);

const IFIXIT_BRAND_PREFIXES = new Set([
  'lenovo',
  'asus',
  'sony',
  'apple',
  'denon',
  'evga',
  'msi',
  'gigabyte',
  'dell',
  'hp',
  'nintendo',
  'microsoft',
]);

/**
 * Generates up to 3 progressively broader search queries because iFixit's
 * `/api/2.0/search` endpoint uses strict token matching and often returns
 * 0 hits for full SKU + repair-action phrases.
 */
export function buildIfixitSearchCandidates(query: string): string[] {
  const exact = query.trim().replace(/\s+/g, ' ');
  if (!exact) return [];

  const candidates = new Set<string>([exact]);
  const tokens = exact.split(' ');

  const withoutActions = tokens.filter(
    (token) => !IFIXIT_NOISE_WORDS.has(token.toLowerCase()),
  );
  if (withoutActions.length >= 2) {
    candidates.add(withoutActions.join(' '));
  }

  const coreTokens = withoutActions.filter((token, idx) => {
    const lower = token.toLowerCase();
    if (idx === 0 && IFIXIT_BRAND_PREFIXES.has(lower)) return false;
    if (/^\d+(gb|tb|ch|w)$/i.test(lower)) return false;
    if (lower === 'gen') return false;
    if (idx > 0 && withoutActions[idx - 1]?.toLowerCase() === 'gen') {
      return false;
    }
    return true;
  });

  if (coreTokens.length < tokens.length) {
    if (coreTokens.length >= 2) {
      candidates.add(coreTokens.join(' '));
    }
    if (coreTokens.length > 2) {
      candidates.add(coreTokens.slice(-2).join(' '));
    }
  }

  return Array.from(candidates).slice(0, 3);
}

/**
 * iFixit ToS Compliance Notice:
 * Cached guide content in `public.ifixit_guide_cache` is strictly for runtime
 * repair workbench display and RAG attribution with canonical iFixit URLs.
 * It must NEVER be exported into ML training datasets or fine-tuning corpora.
 */

export interface IfixitPartRef {
  text: string;
  url: string;
  thumbnail?: string;
}

export interface IfixitGuideStep {
  stepid: number;
  orderby: number;
  title: string;
  lines: Array<{ text_raw?: string; text_rendered?: string; level?: number }>;
  media: unknown;
}

export interface IfixitGuideRecord {
  guideId: number;
  deviceQuery: string;
  title: string;
  categoryName: string;
  difficulty: string;
  timeRequiredSec: number | null;
  guideUrl: string;
  tools: IfixitToolRef[];
  parts: IfixitPartRef[];
  steps: IfixitGuideStep[];
  fetchedAt: string;
  expiresAt: string;
}

const ifixitSearchResponseSchema = z.object({
  results: z
    .array(
      z
        .object({
          guideid: z.number().int().positive(),
          title: z.string().optional(),
          url: z.string().optional(),
        })
        .passthrough(),
    )
    .optional()
    .default([]),
});

const ifixitToolOrPartSchema = z
  .object({
    text: z.string().optional().default(''),
    url: z.string().optional().nullable(),
    thumbnail: z.string().optional().nullable(),
  })
  .passthrough();

const ifixitStepLineSchema = z
  .object({
    text_raw: z.string().optional(),
    text_rendered: z.string().optional(),
    level: z.number().optional(),
  })
  .passthrough();

const ifixitStepSchema = z
  .object({
    stepid: z.number().int(),
    orderby: z.number().int().optional(),
    title: z.string().optional().nullable(),
    lines: z.array(ifixitStepLineSchema).optional().default([]),
    media: z.unknown().optional(),
  })
  .passthrough();

const ifixitGuideDetailSchema = z
  .object({
    guideid: z.number().int().positive(),
    title: z.string().min(1),
    category: z.string().optional().default('General'),
    difficulty: z.string().optional().default('Moderate'),
    time_required_max: z.number().int().nonnegative().optional().nullable(),
    url: z.string().min(1),
    tools: z.array(ifixitToolOrPartSchema).optional().default([]),
    parts: z.array(ifixitToolOrPartSchema).optional().default([]),
    steps: z.array(ifixitStepSchema).optional().default([]),
  })
  .passthrough();

interface IfixitCacheDbRow {
  guide_id: number;
  device_query: string;
  title: string;
  category_name: string;
  difficulty: string;
  time_required_sec: number | null;
  guide_url: string;
  tools: IfixitToolRef[];
  parts: IfixitPartRef[];
  steps: IfixitGuideStep[];
  fetched_at: string;
  expires_at: string;
}

function getIfixitApiKey(): string {
  const apiKey = process.env.IFIXIT_API_KEY;
  if (!apiKey) {
    throw new Error('Missing IFIXIT_API_KEY environment variable.');
  }
  return apiKey;
}

function normalizeTools(
  rawTools: Array<z.infer<typeof ifixitToolOrPartSchema>>,
): IfixitToolRef[] {
  return rawTools
    .filter((item) => item.text.trim().length > 0)
    .map((item) => {
      const normalized: IfixitToolRef = {
        text: item.text.trim(),
        url:
          item.url && item.url.trim().length > 0
            ? item.url.trim()
            : IFIXIT_TOOLS_FALLBACK_URL,
      };
      if (item.thumbnail && item.thumbnail.trim().length > 0) {
        normalized.thumbnail = item.thumbnail.trim();
      }
      return normalized;
    });
}

function normalizeParts(
  rawParts: Array<z.infer<typeof ifixitToolOrPartSchema>>,
): IfixitPartRef[] {
  return rawParts
    .filter((item) => item.text.trim().length > 0)
    .map((item) => {
      const normalized: IfixitPartRef = {
        text: item.text.trim(),
        url:
          item.url && item.url.trim().length > 0
            ? item.url.trim()
            : IFIXIT_PARTS_FALLBACK_URL,
      };
      if (item.thumbnail && item.thumbnail.trim().length > 0) {
        normalized.thumbnail = item.thumbnail.trim();
      }
      return normalized;
    });
}

function mapIfixitCacheRow(row: IfixitCacheDbRow): IfixitGuideRecord {
  return {
    guideId: row.guide_id,
    deviceQuery: row.device_query,
    title: row.title,
    categoryName: row.category_name,
    difficulty: row.difficulty,
    timeRequiredSec: row.time_required_sec,
    guideUrl: row.guide_url,
    tools: row.tools ?? [],
    parts: row.parts ?? [],
    steps: row.steps ?? [],
    fetchedAt: row.fetched_at,
    expiresAt: row.expires_at,
  };
}

/**
 * Cache-first iFixit API 2.0 guide lookup (`filter=guide`, Bearer auth, 30-day TTL).
 * Preserves canonical guide, tool, and part attribution URLs for workbench use only.
 */
export async function getOrFetchIfixitGuide(
  deviceQuery: string,
): Promise<IfixitGuideRecord | null> {
  const normalizedQuery = deviceQuery.trim();
  if (!normalizedQuery) {
    return null;
  }

  const supabase = createAdminClient();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const { data: cachedRow, error: cacheError } = await supabase
    .from('ifixit_guide_cache')
    .select(
      'guide_id, device_query, title, category_name, difficulty, time_required_sec, guide_url, tools, parts, steps, fetched_at, expires_at',
    )
    .eq('device_query', normalizedQuery)
    .gt('expires_at', nowIso)
    .order('fetched_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (cacheError) {
    throw new Error(
      `Failed to query ifixit_guide_cache: ${cacheError.message}`,
    );
  }

  if (cachedRow) {
    return mapIfixitCacheRow(cachedRow as IfixitCacheDbRow);
  }

  const apiKey = getIfixitApiKey();
  const authHeaders = {
    Authorization: `Bearer ${apiKey}`,
  };

  // Pass 1: Guide Discovery (mandatory filter=guide, progressive broadening up to 3 tries)
  const searchCandidates = buildIfixitSearchCandidates(normalizedQuery);
  let targetGuideId: number | null = null;

  for (const candidateQuery of searchCandidates) {
    const searchUrl = `${IFIXIT_API_BASE}/search/${encodeURIComponent(
      candidateQuery,
    )}?filter=guide&limit=5`;

    const searchResponse = await fetch(searchUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(IFIXIT_REQUEST_TIMEOUT_MS),
      headers: authHeaders,
    });

    if (!searchResponse.ok) {
      const errorText = await searchResponse.text().catch(() => '');
      throw new Error(
        `iFixit search request failed (${searchResponse.status}): ${errorText || searchResponse.statusText}`,
      );
    }

    const searchJson: unknown = await searchResponse.json();
    const searchParsed = ifixitSearchResponseSchema.parse(searchJson);
    if (searchParsed.results.length > 0) {
      targetGuideId = searchParsed.results[0].guideid;
      break;
    }
  }

  if (targetGuideId === null) {
    return null;
  }

  // Pass 2: Guide Hydration
  const guideUrl = `${IFIXIT_API_BASE}/guides/${targetGuideId}`;
  const guideResponse = await fetch(guideUrl, {
    method: 'GET',
    signal: AbortSignal.timeout(IFIXIT_REQUEST_TIMEOUT_MS),
    headers: authHeaders,
  });

  if (!guideResponse.ok) {
    const errorText = await guideResponse.text().catch(() => '');
    throw new Error(
      `iFixit guide hydration failed (${guideResponse.status}): ${errorText || guideResponse.statusText}`,
    );
  }

  const guideJson: unknown = await guideResponse.json();
  const guide = ifixitGuideDetailSchema.parse(guideJson);

  const fetchedAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(
    nowMs + IFIXIT_CACHE_TTL_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();

  const normalizedSteps: IfixitGuideStep[] = guide.steps.map((step, idx) => ({
    stepid: step.stepid,
    orderby: step.orderby ?? idx + 1,
    title: step.title ?? '',
    lines: step.lines,
    media: step.media ?? null,
  }));

  const upsertRow: IfixitCacheDbRow = {
    guide_id: guide.guideid,
    device_query: normalizedQuery,
    title: guide.title,
    category_name: guide.category,
    difficulty: guide.difficulty,
    time_required_sec: guide.time_required_max ?? null,
    guide_url: guide.url,
    tools: normalizeTools(guide.tools),
    parts: normalizeParts(guide.parts),
    steps: normalizedSteps,
    fetched_at: fetchedAt,
    expires_at: expiresAt,
  };

  const { error: upsertError } = await supabase
    .from('ifixit_guide_cache')
    .upsert(upsertRow, { onConflict: 'guide_id' });

  if (upsertError) {
    throw new Error(
      `Failed to upsert ifixit_guide_cache: ${upsertError.message}`,
    );
  }

  return mapIfixitCacheRow(upsertRow);
}

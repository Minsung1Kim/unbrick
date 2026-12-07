import { z } from 'zod';
import { round2 } from '../economics/engine';
import { createAdminClient } from '../supabase/admin';
import type { DeviceCategory } from '../types/domain';

const SOLDCOMPS_BASE_URL = 'https://api.sold-comps.com/v1/scrape';
const DEFAULT_TTL_DAYS = 7;
const EXTENDED_TTL_DAYS = 21;
const EXTEND_TTL_USAGE_THRESHOLD = 15;
const CIRCUIT_BREAKER_USAGE_THRESHOLD = 5;
const BOA_DISCOUNT_FACTOR = 0.88;
const MIN_NON_BOA_FOR_EXCLUSION = 8;
const TRIM_FRACTION = 0.1;

const JUNK_TITLE_KEYWORDS = [
  'parts',
  'broken',
  'cracked',
  'locked',
  'box only',
  'as-is',
] as const;

export interface SoldCompsQuotaState {
  usageRemaining: number | null;
  usageReset: string | null;
}

let latestQuotaState: SoldCompsQuotaState = {
  usageRemaining: null,
  usageReset: null,
};

/**
 * Resets or overrides the module-scoped SoldComps quota state (primarily for tests).
 */
export function resetSoldCompsQuotaState(
  nextState: SoldCompsQuotaState = { usageRemaining: null, usageReset: null },
): void {
  latestQuotaState = { ...nextState };
}

export function getSoldCompsQuotaState(): SoldCompsQuotaState {
  return { ...latestQuotaState };
}

export interface RawSoldCompItem {
  title: string;
  soldPrice: number;
  shippingPrice?: number | null;
  bestOfferAccepted?: boolean | null;
}

export interface AggregatedCompStats {
  workingMedianPrice: number;
  workingP25Price: number;
  workingP75Price: number;
  sampleSize: number;
  nonBoaCount: number;
  usedBoaFallback: boolean;
  droppedJunkCount: number;
}

function computeQuantile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const index = p * (sorted.length - 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  if (lower === upper) {
    return sorted[lower];
  }
  const weight = index - lower;
  return sorted[lower] + (sorted[upper] - sorted[lower]) * weight;
}

function computeExactMedian(sorted: number[]): number {
  const n = sorted.length;
  if (n === 0) return 0;
  const mid = Math.floor(n / 2);
  if (n % 2 === 1) {
    return sorted[mid];
  }
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Filters junk/parts listings, applies the Best Offer Accepted (BOA) outlier rule,
 * performs 10% symmetric trimming, and returns robust working-unit comp quantiles.
 */
export function filterAndAggregateSoldComps(
  rawItems: RawSoldCompItem[],
): AggregatedCompStats {
  let droppedJunkCount = 0;
  const nonBoaPrices: number[] = [];
  const boaPrices: number[] = [];

  for (const item of rawItems) {
    const titleLower = (item.title ?? '').toLowerCase();
    const isJunk = JUNK_TITLE_KEYWORDS.some((keyword) =>
      titleLower.includes(keyword),
    );
    if (isJunk) {
      droppedJunkCount += 1;
      continue;
    }

    const landedPrice = item.soldPrice + (item.shippingPrice ?? 0);
    if (!Number.isFinite(landedPrice) || landedPrice <= 0) {
      continue;
    }

    if (item.bestOfferAccepted === true) {
      boaPrices.push(landedPrice);
    } else {
      nonBoaPrices.push(landedPrice);
    }
  }

  const nonBoaCount = nonBoaPrices.length;
  const usedBoaFallback = nonBoaCount < MIN_NON_BOA_FOR_EXCLUSION;

  const combinedPrices = usedBoaFallback
    ? [
        ...nonBoaPrices,
        ...boaPrices.map((price) => price * BOA_DISCOUNT_FACTOR),
      ]
    : [...nonBoaPrices];

  combinedPrices.sort((a, b) => a - b);

  const n = combinedPrices.length;
  if (n === 0) {
    return {
      workingMedianPrice: 0,
      workingP25Price: 0,
      workingP75Price: 0,
      sampleSize: 0,
      nonBoaCount,
      usedBoaFallback,
      droppedJunkCount,
    };
  }

  const trim = Math.floor(n * TRIM_FRACTION);
  const trimmed =
    n - 2 * trim >= 1 ? combinedPrices.slice(trim, n - trim) : combinedPrices;

  return {
    workingMedianPrice: round2(computeExactMedian(trimmed)),
    workingP25Price: round2(computeQuantile(trimmed, 0.25)),
    workingP75Price: round2(computeQuantile(trimmed, 0.75)),
    sampleSize: trimmed.length,
    nonBoaCount,
    usedBoaFallback,
    droppedJunkCount,
  };
}

const rawApiCompItemSchema = z
  .object({
    title: z.string().optional().default(''),
    soldPrice: z.union([z.number(), z.string()]).optional(),
    sold_price: z.union([z.number(), z.string()]).optional(),
    price: z.union([z.number(), z.string()]).optional(),
    shippingPrice: z.union([z.number(), z.string()]).optional().nullable(),
    shipping_price: z.union([z.number(), z.string()]).optional().nullable(),
    shipping: z.union([z.number(), z.string()]).optional().nullable(),
    bestOfferAccepted: z.boolean().optional().nullable(),
    best_offer_accepted: z.boolean().optional().nullable(),
    bestOffer: z.boolean().optional().nullable(),
  })
  .passthrough();

const soldCompsPayloadSchema = z.union([
  z.array(rawApiCompItemSchema),
  z
    .object({
      results: z.array(rawApiCompItemSchema).optional(),
      items: z.array(rawApiCompItemSchema).optional(),
      listings: z.array(rawApiCompItemSchema).optional(),
      data: z.array(rawApiCompItemSchema).optional(),
    })
    .passthrough(),
]);

function parseOptionalPrice(value: number | string | null | undefined): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const cleaned = value.replace(/[^0-9.-]/g, '');
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeSoldCompsApiPayload(payload: unknown): RawSoldCompItem[] {
  const parsed = soldCompsPayloadSchema.parse(payload);
  const rows = Array.isArray(parsed)
    ? parsed
    : (parsed.results ?? parsed.items ?? parsed.listings ?? parsed.data ?? []);

  return rows.map((row) => ({
    title: row.title ?? '',
    soldPrice: parseOptionalPrice(
      row.soldPrice ?? row.sold_price ?? row.price,
    ),
    shippingPrice: parseOptionalPrice(
      row.shippingPrice ?? row.shipping_price ?? row.shipping,
    ),
    bestOfferAccepted:
      row.bestOfferAccepted ?? row.best_offer_accepted ?? row.bestOffer ?? false,
  }));
}

export interface CompCacheData {
  skuKey: string;
  category: DeviceCategory;
  queryUsed: string;
  sampleSize: number;
  nonBoaCount: number;
  workingMedianPrice: number;
  workingP25Price: number;
  workingP75Price: number;
  partOutFloorEst: number | null;
  rawCompStats: Record<string, unknown>;
  sourceProvider: string;
  fetchedAt: string;
  expiresAt: string;
}

export interface GetOrFetchSoldCompsParams {
  skuKey: string;
  normalizedModel: string;
  category: DeviceCategory;
  forceRefresh?: boolean;
}

export interface GetOrFetchSoldCompsResult {
  source: 'cache' | 'api' | 'stale_cache' | 'none';
  stale: boolean;
  quotaExhausted: boolean;
  data: CompCacheData | null;
}

interface CompCacheDbRow {
  sku_key: string;
  category: DeviceCategory;
  query_used: string;
  sample_size: number;
  non_boa_count: number;
  working_median_price: number | string;
  working_p25_price: number | string;
  working_p75_price: number | string;
  part_out_floor_est: number | string | null;
  raw_comp_stats: Record<string, unknown> | null;
  source_provider: string;
  fetched_at: string;
  expires_at: string;
}

function mapCompCacheRow(row: CompCacheDbRow): CompCacheData {
  return {
    skuKey: row.sku_key,
    category: row.category,
    queryUsed: row.query_used,
    sampleSize: row.sample_size,
    nonBoaCount: row.non_boa_count,
    workingMedianPrice: Number(row.working_median_price),
    workingP25Price: Number(row.working_p25_price),
    workingP75Price: Number(row.working_p75_price),
    partOutFloorEst:
      row.part_out_floor_est !== null && row.part_out_floor_est !== undefined
        ? Number(row.part_out_floor_est)
        : null,
    rawCompStats: row.raw_comp_stats ?? {},
    sourceProvider: row.source_provider,
    fetchedAt: row.fetched_at,
    expiresAt: row.expires_at,
  };
}

function parseUsageRemainingHeader(value: string | null): number | null {
  if (!value) return null;
  const parsed = Number.parseInt(value.trim(), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Cache-first SoldComps lookup with a 7-day normal TTL, 21-day low-quota TTL extension,
 * and a hard circuit breaker when remaining monthly credits drop to <= 5.
 */
export async function getOrFetchSoldComps(
  params: GetOrFetchSoldCompsParams,
): Promise<GetOrFetchSoldCompsResult> {
  const supabase = createAdminClient();

  const { data: existingRow, error: cacheError } = await supabase
    .from('comp_cache')
    .select(
      'sku_key, category, query_used, sample_size, non_boa_count, working_median_price, working_p25_price, working_p75_price, part_out_floor_est, raw_comp_stats, source_provider, fetched_at, expires_at',
    )
    .eq('sku_key', params.skuKey)
    .maybeSingle();

  if (cacheError) {
    throw new Error(`Failed to query comp_cache: ${cacheError.message}`);
  }

  const cachedRow = existingRow as CompCacheDbRow | null;
  const nowMs = Date.now();

  if (
    cachedRow &&
    !params.forceRefresh &&
    new Date(cachedRow.expires_at).getTime() > nowMs
  ) {
    return {
      source: 'cache',
      stale: false,
      quotaExhausted: false,
      data: mapCompCacheRow(cachedRow),
    };
  }

  const dbUsageRemaining =
    typeof cachedRow?.raw_comp_stats?.usageRemaining === 'number'
      ? cachedRow.raw_comp_stats.usageRemaining
      : null;

  let trackedRemaining = latestQuotaState.usageRemaining ?? dbUsageRemaining;

  if (trackedRemaining === null && cachedRow === null) {
    const { data: latestRow } = await supabase
      .from('comp_cache')
      .select('raw_comp_stats')
      .order('fetched_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const latestStats = (
      latestRow as { raw_comp_stats?: Record<string, unknown> | null } | null
    )?.raw_comp_stats;
    if (typeof latestStats?.usageRemaining === 'number') {
      trackedRemaining = latestStats.usageRemaining;
      latestQuotaState = {
        usageRemaining: latestStats.usageRemaining,
        usageReset:
          typeof latestStats.usageReset === 'string'
            ? latestStats.usageReset
            : latestQuotaState.usageReset,
      };
    }
  }

  if (
    trackedRemaining !== null &&
    trackedRemaining <= CIRCUIT_BREAKER_USAGE_THRESHOLD
  ) {
    if (cachedRow) {
      return {
        source: 'stale_cache',
        stale: true,
        quotaExhausted: true,
        data: mapCompCacheRow(cachedRow),
      };
    }
    return {
      source: 'none',
      stale: false,
      quotaExhausted: true,
      data: null,
    };
  }

  const apiKey = process.env.SOLDCOMPS_API_KEY;
  if (!apiKey) {
    throw new Error('Missing SOLDCOMPS_API_KEY environment variable.');
  }

  const url = `${SOLDCOMPS_BASE_URL}?keyword=${encodeURIComponent(
    params.normalizedModel,
  )}&ebaySite=ebay.com&itemCondition=used&count=120&includeCompleteListing=true`;

  const response = await fetch(url, {
    method: 'GET',
    signal: AbortSignal.timeout(15000),
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
  });

  const usageRemaining = parseUsageRemainingHeader(
    response.headers.get('X-Usage-Remaining'),
  );
  const usageReset = response.headers.get('X-Usage-Reset');
  if (usageRemaining !== null || usageReset !== null) {
    latestQuotaState = {
      usageRemaining: usageRemaining ?? latestQuotaState.usageRemaining,
      usageReset: usageReset ?? latestQuotaState.usageReset,
    };
  }

  if (response.status === 429) {
    if (cachedRow) {
      return {
        source: 'stale_cache',
        stale: true,
        quotaExhausted: true,
        data: mapCompCacheRow(cachedRow),
      };
    }
    return {
      source: 'none',
      stale: false,
      quotaExhausted: true,
      data: null,
    };
  }

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(
      `SoldComps request failed (${response.status}): ${errorText || response.statusText}`,
    );
  }

  const rawJson: unknown = await response.json();
  const rawItems = normalizeSoldCompsApiPayload(rawJson);
  const aggregated = filterAndAggregateSoldComps(rawItems);

  const ttlDays =
    usageRemaining !== null && usageRemaining <= EXTEND_TTL_USAGE_THRESHOLD
      ? EXTENDED_TTL_DAYS
      : DEFAULT_TTL_DAYS;
  const fetchedAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(
    nowMs + ttlDays * 24 * 60 * 60 * 1000,
  ).toISOString();

  const rawCompStats: Record<string, unknown> = {
    usageRemaining,
    usageReset,
    droppedJunkCount: aggregated.droppedJunkCount,
    usedBoaFallback: aggregated.usedBoaFallback,
    ttlDays,
  };

  const upsertRow: CompCacheDbRow = {
    sku_key: params.skuKey,
    category: params.category,
    query_used: params.normalizedModel,
    sample_size: aggregated.sampleSize,
    non_boa_count: aggregated.nonBoaCount,
    working_median_price: aggregated.workingMedianPrice,
    working_p25_price: aggregated.workingP25Price,
    working_p75_price: aggregated.workingP75Price,
    part_out_floor_est: null,
    raw_comp_stats: rawCompStats,
    source_provider: 'soldcomps',
    fetched_at: fetchedAt,
    expires_at: expiresAt,
  };

  const { error: upsertError } = await supabase
    .from('comp_cache')
    .upsert(upsertRow, { onConflict: 'sku_key' });

  if (upsertError) {
    throw new Error(`Failed to upsert comp_cache: ${upsertError.message}`);
  }

  return {
    source: 'api',
    stale: false,
    quotaExhausted: false,
    data: mapCompCacheRow(upsertRow),
  };
}

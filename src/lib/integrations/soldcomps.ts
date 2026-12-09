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

const SPEC_NOISE_SUFFIX_PATTERN =
  /(?:_(?:4gb|8gb|16gb|24gb|32gb|64gb|128gb|256gb|512gb|1tb|2tb|4tb|black|silver|gray|grey|white|space_gray|spacegray|midnight|starlight|graphite|blue|gold|red|green|pink))+$/i;

/**
 * Strips trailing memory, storage, and color noise tokens from a SKU key
 * so near-identical configurations share a single `comp_cache` entry.
 */
export function canonicalizeSkuForCompCache(skuKey: string): string {
  const normalized = skuKey
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_');

  const sepIdx = normalized.indexOf('::');
  if (sepIdx === -1) {
    return normalized.replace(SPEC_NOISE_SUFFIX_PATTERN, '').replace(/_+$/, '');
  }

  const prefix = normalized.slice(0, sepIdx + 2);
  const body = normalized.slice(sepIdx + 2);
  const stripped = body.replace(SPEC_NOISE_SUFFIX_PATTERN, '').replace(/_+$/, '');
  return `${prefix}${stripped || body}`;
}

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
  workingP20Price: number;
  workingP25Price: number;
  workingP75Price: number;
  workingP80Price: number;
  compIqrRatio: number;
  sampleSize: number;
  nonBoaCount: number;
  boaCount: number;
  boaRatio: number;
  usedBoaFallback: boolean;
  droppedJunkCount: number;
}

function round4(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 10000) / 10000;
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
  const boaCount = boaPrices.length;
  const totalValid = nonBoaCount + boaCount;
  const boaRatio = totalValid > 0 ? round4(boaCount / totalValid) : 0;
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
      workingP20Price: 0,
      workingP25Price: 0,
      workingP75Price: 0,
      workingP80Price: 0,
      compIqrRatio: 0,
      sampleSize: 0,
      nonBoaCount,
      boaCount,
      boaRatio,
      usedBoaFallback,
      droppedJunkCount,
    };
  }

  const trim = Math.floor(n * TRIM_FRACTION);
  const trimmed =
    n - 2 * trim >= 1 ? combinedPrices.slice(trim, n - trim) : combinedPrices;

  const rawMedian = computeExactMedian(trimmed);
  const rawP20 = computeQuantile(trimmed, 0.2);
  const rawP25 = computeQuantile(trimmed, 0.25);
  const rawP75 = computeQuantile(trimmed, 0.75);
  const rawP80 = computeQuantile(trimmed, 0.8);

  const workingMedianPrice = round2(rawMedian);
  const workingP25Price = round2(rawP25);
  const workingP75Price = round2(rawP75);
  const compIqrRatio =
    workingMedianPrice > 0
      ? round4((workingP75Price - workingP25Price) / workingMedianPrice)
      : 0;

  return {
    workingMedianPrice,
    workingP20Price: round2(rawP20),
    workingP25Price,
    workingP75Price,
    workingP80Price: round2(rawP80),
    compIqrRatio,
    sampleSize: trimmed.length,
    nonBoaCount,
    boaCount,
    boaRatio,
    usedBoaFallback,
    droppedJunkCount,
  };
}

function splitCsvLine(line: string, delimiter: '\t' | ','): string[] {
  if (delimiter === '\t') {
    return line.split('\t').map((cell) => cell.trim());
  }

  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  cells.push(current.trim());
  return cells;
}

function parseCsvMoney(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed === 'free' || trimmed === 'n/a' || trimmed === '-') {
    return 0;
  }
  const cleaned = trimmed.replace(/[^0-9.-]/g, '');
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseCsvBoaFlag(raw: string | undefined): boolean {
  if (!raw) return false;
  const norm = raw.trim().toLowerCase();
  return (
    norm === 'true' ||
    norm === '1' ||
    norm === 'yes' ||
    norm === 'y' ||
    norm === 'boa' ||
    norm === 'best offer' ||
    norm === 'best_offer' ||
    norm === 'accepted'
  );
}

/**
 * Parses pasted Terapeak / eBay Sold CSV or TSV rows into `RawSoldCompItem[]`
 * so operators can seed `comp_cache` manually at $0 API cost.
 */
export function parseManualSoldCompsCsv(rawText: string): RawSoldCompItem[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length === 0) {
    return [];
  }

  const delimiter: '\t' | ',' = lines[0].includes('\t') ? '\t' : ',';
  const firstRow = splitCsvLine(lines[0], delimiter);
  const firstRowLower = firstRow.map((cell) => cell.toLowerCase());

  const titleHeaderIdx = firstRowLower.findIndex((col) =>
    ['title', 'item title', 'listing title', 'item', 'name'].includes(col),
  );
  const priceHeaderIdx = firstRowLower.findIndex((col) =>
    [
      'sold price',
      'sold_price',
      'price',
      'sale price',
      'avg sold price',
      'sold',
    ].includes(col),
  );
  const shipHeaderIdx = firstRowLower.findIndex((col) =>
    ['shipping', 'shipping price', 'shipping_price', 'ship'].includes(col),
  );
  const boaHeaderIdx = firstRowLower.findIndex((col) =>
    [
      'best offer',
      'best_offer',
      'bestofferaccepted',
      'best_offer_accepted',
      'boa',
      'offer',
    ].includes(col),
  );

  const hasHeader = titleHeaderIdx !== -1 || priceHeaderIdx !== -1;
  const startIdx = hasHeader ? 1 : 0;

  const titleIdx = titleHeaderIdx !== -1 ? titleHeaderIdx : 0;
  const priceIdx = priceHeaderIdx !== -1 ? priceHeaderIdx : 1;

  const parsedItems: RawSoldCompItem[] = [];

  for (let i = startIdx; i < lines.length; i += 1) {
    const cells = splitCsvLine(lines[i], delimiter);
    const title = (cells[titleIdx] ?? '').replace(/^"|"$/g, '').trim();
    const soldPrice = parseCsvMoney(cells[priceIdx]);

    if (!title || soldPrice === null || soldPrice <= 0) {
      continue;
    }

    let shippingPrice = 0;
    let bestOfferAccepted = false;

    if (hasHeader) {
      if (shipHeaderIdx !== -1) {
        shippingPrice = parseCsvMoney(cells[shipHeaderIdx]) ?? 0;
      }
      if (boaHeaderIdx !== -1) {
        bestOfferAccepted = parseCsvBoaFlag(cells[boaHeaderIdx]);
      }
    } else {
      const col2 = cells[2];
      const col3 = cells[3];
      if (col2 !== undefined) {
        if (/^(true|false|yes|no|boa|best offer|best_offer)$/i.test(col2)) {
          bestOfferAccepted = parseCsvBoaFlag(col2);
        } else {
          shippingPrice = parseCsvMoney(col2) ?? 0;
        }
      }
      if (col3 !== undefined) {
        bestOfferAccepted = parseCsvBoaFlag(col3);
      }
    }

    parsedItems.push({
      title,
      soldPrice,
      shippingPrice,
      bestOfferAccepted,
    });
  }

  return parsedItems;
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
  workingP20Price: number | null;
  workingP25Price: number;
  workingP75Price: number;
  workingP80Price: number | null;
  compIqrRatio: number | null;
  boaCount: number | null;
  boaRatio: number | null;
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

export interface CompCacheDbRow {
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

export function mapCompCacheRow(row: CompCacheDbRow): CompCacheData {
  const stats = row.raw_comp_stats ?? {};
  const p20 =
    typeof stats.workingP20Price === 'number' ? stats.workingP20Price : null;
  const p80 =
    typeof stats.workingP80Price === 'number' ? stats.workingP80Price : null;
  const iqr =
    typeof stats.compIqrRatio === 'number' ? stats.compIqrRatio : null;
  const boaCount = typeof stats.boaCount === 'number' ? stats.boaCount : null;
  const boaRatio = typeof stats.boaRatio === 'number' ? stats.boaRatio : null;

  return {
    skuKey: row.sku_key,
    category: row.category,
    queryUsed: row.query_used,
    sampleSize: row.sample_size,
    nonBoaCount: row.non_boa_count,
    workingMedianPrice: Number(row.working_median_price),
    workingP20Price: p20,
    workingP25Price: Number(row.working_p25_price),
    workingP75Price: Number(row.working_p75_price),
    workingP80Price: p80,
    compIqrRatio: iqr,
    boaCount,
    boaRatio,
    partOutFloorEst:
      row.part_out_floor_est !== null && row.part_out_floor_est !== undefined
        ? Number(row.part_out_floor_est)
        : null,
    rawCompStats: stats,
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
 * Cache-first SoldComps lookup with canonicalized SKU keys, a 7-day normal TTL,
 * 21-day low-quota TTL extension, and a hard circuit breaker at <= 5 credits.
 */
export async function getOrFetchSoldComps(
  params: GetOrFetchSoldCompsParams,
): Promise<GetOrFetchSoldCompsResult> {
  const supabase = createAdminClient();
  const canonicalSkuKey = canonicalizeSkuForCompCache(params.skuKey);

  const { data: existingRow, error: cacheError } = await supabase
    .from('comp_cache')
    .select(
      'sku_key, category, query_used, sample_size, non_boa_count, working_median_price, working_p25_price, working_p75_price, part_out_floor_est, raw_comp_stats, source_provider, fetched_at, expires_at',
    )
    .eq('sku_key', canonicalSkuKey)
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
    workingP20Price: aggregated.workingP20Price,
    workingP80Price: aggregated.workingP80Price,
    compIqrRatio: aggregated.compIqrRatio,
    boaCount: aggregated.boaCount,
    boaRatio: aggregated.boaRatio,
    ttlDays,
  };

  const upsertRow: CompCacheDbRow = {
    sku_key: canonicalSkuKey,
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

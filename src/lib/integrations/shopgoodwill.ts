import { z } from 'zod';
import { stripHtmlToText } from './ebay';
import type { PipelineListingCandidate } from '../pipeline/ebay-fixtures';
import type { DeviceCategory } from '../types/domain';

if (typeof window !== 'undefined') {
  throw new Error(
    'src/lib/integrations/shopgoodwill.ts is server-only and cannot be imported in client bundles.',
  );
}

const SHOPGOODWILL_SEARCH_URL =
  'https://buyerapi.shopgoodwill.com/api/Search/ItemListing';
const SHOPGOODWILL_DETAIL_BASE =
  'https://buyerapi.shopgoodwill.com/api/itemDetail/GetItemDetailModelByItemId';

const MIN_REQUEST_SPACING_MS = 1500;
const BREAKER_DURATION_MS = 6 * 60 * 60 * 1000;
const CONSECUTIVE_BLOCK_THRESHOLD = 2;
const REQUEST_TIMEOUT_MS = 15000;

let lastRequestAtMs = 0;
let consecutiveBlockedCount = 0;
let breakerOpenUntilMs = 0;

/**
 * Resets the ShopGoodwill rate-limiter clock and 6-hour circuit breaker (for tests).
 */
export function resetShopGoodwillBreaker(): void {
  lastRequestAtMs = 0;
  consecutiveBlockedCount = 0;
  breakerOpenUntilMs = 0;
}

export function getShopGoodwillBreakerState(): {
  isOpen: boolean;
  openUntilMs: number;
  consecutiveBlockedCount: number;
} {
  return {
    isOpen: Date.now() < breakerOpenUntilMs,
    openUntilMs: breakerOpenUntilMs,
    consecutiveBlockedCount,
  };
}

async function waitForRateLimit(): Promise<void> {
  if (lastRequestAtMs > 0) {
    const elapsed = Date.now() - lastRequestAtMs;
    const waitMs = MIN_REQUEST_SPACING_MS - elapsed;
    if (waitMs > 0) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, waitMs);
      });
    }
  }
  lastRequestAtMs = Date.now();
}

function recordRateLimitBlock(): void {
  consecutiveBlockedCount += 1;
  if (consecutiveBlockedCount >= CONSECUTIVE_BLOCK_THRESHOLD) {
    breakerOpenUntilMs = Date.now() + BREAKER_DURATION_MS;
  }
}

function recordSuccessfulResponse(): void {
  consecutiveBlockedCount = 0;
}

const sgwSearchItemSchema = z
  .object({
    itemId: z.union([z.number(), z.string()]),
    title: z.string().optional().default(''),
    currentPrice: z.union([z.number(), z.string()]).optional().nullable(),
    minimumBid: z.union([z.number(), z.string()]).optional().nullable(),
    buyNowPrice: z.union([z.number(), z.string()]).optional().nullable(),
    numBids: z.number().int().nonnegative().optional().nullable(),
    endTime: z.string().optional().nullable(),
    imageURL: z.string().optional().nullable(),
    imageUrl: z.string().optional().nullable(),
    handlingFee: z.union([z.number(), z.string()]).optional().nullable(),
    shippingPrice: z.union([z.number(), z.string()]).optional().nullable(),
    sellerName: z.string().optional().nullable(),
  })
  .passthrough();

const sgwSearchResponseSchema = z
  .object({
    searchResults: z
      .object({
        items: z.array(sgwSearchItemSchema).optional().default([]),
      })
      .optional(),
    items: z.array(sgwSearchItemSchema).optional(),
  })
  .passthrough();

const sgwDetailResponseSchema = z
  .object({
    itemId: z.union([z.number(), z.string()]).optional(),
    description: z.string().optional().nullable(),
    condition: z.string().optional().nullable(),
    handlingPrice: z.union([z.number(), z.string()]).optional().nullable(),
    handlingFee: z.union([z.number(), z.string()]).optional().nullable(),
    shippingPrice: z.union([z.number(), z.string()]).optional().nullable(),
    estimatedShipping: z.union([z.number(), z.string()]).optional().nullable(),
    imageUrlString: z.string().optional().nullable(),
    imageServer: z.string().optional().nullable(),
    sellerCompanyName: z.string().optional().nullable(),
  })
  .passthrough();

function toNumber(val: number | string | null | undefined, fallback = 0): number {
  if (val === null || val === undefined || val === '') return fallback;
  const parsed = Number(val);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function buildShopGoodwillImageUrls(
  primaryImage: string | null | undefined,
  detailImageString: string | null | undefined,
  imageServer: string | null | undefined,
): string[] {
  const urls = new Set<string>();
  const addUrl = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      urls.add(trimmed);
    } else if (imageServer) {
      const base = imageServer.endsWith('/') ? imageServer : `${imageServer}/`;
      urls.add(`${base}${trimmed.replace(/^\/+/, '')}`);
    }
  };

  if (primaryImage) addUrl(primaryImage);
  if (detailImageString) {
    for (const part of detailImageString.split(';')) {
      addUrl(part);
    }
  }
  return Array.from(urls);
}

export interface SearchShopGoodwillParams {
  searchText: string;
  category?: DeviceCategory;
  selectedCategoryIds?: string;
  pageSize?: number;
  includeClosedAuctions?: boolean;
  hydrateDetails?: boolean;
  detailLimit?: number;
  watchlistId?: string | null;
}

export interface SearchShopGoodwillResult {
  items: PipelineListingCandidate[];
  circuitBreakerOpen: boolean;
}

async function fetchShopGoodwillDetail(
  itemId: string,
): Promise<z.infer<typeof sgwDetailResponseSchema> | null> {
  if (Date.now() < breakerOpenUntilMs) {
    return null;
  }

  await waitForRateLimit();
  const response = await fetch(
    `${SHOPGOODWILL_DETAIL_BASE}/${encodeURIComponent(itemId)}`,
    {
      method: 'GET',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: {
        Accept: 'application/json',
      },
    },
  );

  if (response.status === 403 || response.status === 429) {
    recordRateLimitBlock();
    return null;
  }

  if (!response.ok) {
    return null;
  }

  recordSuccessfulResponse();
  const json: unknown = await response.json();
  return sgwDetailResponseSchema.parse(json);
}

/**
 * Rate-limited (>= 1500ms) ShopGoodwill buyer API connector with a 6-hour
 * circuit breaker upon consecutive 403/429 responses.
 */
export async function searchShopGoodwill(
  params: SearchShopGoodwillParams,
): Promise<SearchShopGoodwillResult> {
  if (Date.now() < breakerOpenUntilMs) {
    return { items: [], circuitBreakerOpen: true };
  }

  await waitForRateLimit();

  const catId = params.selectedCategoryIds ?? '7';
  const catNumeric = Number.parseInt(catId, 10) || 7;
  const pageSize = Math.min(Math.max(1, params.pageSize ?? 40), 40);
  const payload = {
    isSize: false,
    isWeddingCatagory: false,
    isMultipleCategoryIds: false,
    isFromHeaderSearch: false,
    layout: '',
    isFromHomePage: false,
    searchText: params.searchText,
    selectedGroup: '',
    selectedCategoryIds: catId,
    selectedSellerIds: '',
    lowPrice: '0',
    highPrice: '999999',
    searchBuyNowOnly: '',
    searchPickupOnly: 'false',
    searchNoPickupOnly: 'false',
    searchOneCentShippingOnly: 'false',
    searchDescriptions: 'false',
    searchClosedAuctions: params.includeClosedAuctions ? 'true' : 'false',
    closedAuctionEndingDate: '1/1/1',
    closedAuctionDaysBack: '7',
    searchCanadaShipping: 'false',
    searchInternationalShippingOnly: 'false',
    sortColumn: '1',
    page: '1',
    pageSize,
    sortDescending: 'false',
    savedSearchId: 0,
    useBuyerApi: true,
    categoryId: catNumeric,
    categoryLevelNo: '1',
    partNumber: '',
    catIds: `-1,${catId}`,
  };

  const response = await fetch(SHOPGOODWILL_SEARCH_URL, {
    method: 'POST',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (response.status === 403 || response.status === 429) {
    recordRateLimitBlock();
    return {
      items: [],
      circuitBreakerOpen: Date.now() < breakerOpenUntilMs,
    };
  }

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(
      `ShopGoodwill search failed (${response.status}): ${errorText || response.statusText}`,
    );
  }

  recordSuccessfulResponse();
  const rawJson: unknown = await response.json();
  const parsed = sgwSearchResponseSchema.parse(rawJson);
  const rawItems = parsed.searchResults?.items ?? parsed.items ?? [];

  const hydrateDetails = params.hydrateDetails ?? true;
  const detailLimit = Math.max(0, params.detailLimit ?? 10);
  const normalized: PipelineListingCandidate[] = [];

  for (let i = 0; i < rawItems.length; i += 1) {
    const item = rawItems[i];
    const itemId = String(item.itemId);
    const detail =
      hydrateDetails && i < detailLimit
        ? await fetchShopGoodwillDetail(itemId)
        : null;

    const askPrice = toNumber(item.currentPrice ?? item.minimumBid, 0);
    const handling = toNumber(
      detail?.handlingPrice ?? detail?.handlingFee ?? item.handlingFee,
      0,
    );
    const shipping = toNumber(
      detail?.shippingPrice ?? detail?.estimatedShipping ?? item.shippingPrice,
      12,
    );
    const buyNow = toNumber(item.buyNowPrice, 0);

    normalized.push({
      externalId: itemId,
      source: 'shopgoodwill',
      watchlistId: params.watchlistId ?? null,
      sourceUrl: `https://shopgoodwill.com/item/${itemId}`,
      category: params.category ?? 'laptop',
      title: item.title,
      conditionLabel: detail?.condition ?? null,
      buyingFormat: buyNow > 0 ? 'FIXED_PRICE' : 'AUCTION',
      askPrice,
      inboundShipping: Math.round((handling + shipping) * 100) / 100,
      bidCount: item.numBids ?? 0,
      endsAt: item.endTime ?? null,
      sellerUsername:
        detail?.sellerCompanyName ?? item.sellerName ?? 'shopgoodwill',
      sellerFeedbackScore: null,
      sellerFeedbackPct: null,
      imageUrls: buildShopGoodwillImageUrls(
        item.imageURL ?? item.imageUrl,
        detail?.imageUrlString,
        detail?.imageServer,
      ),
      shortDescription: null,
      descriptionText: stripHtmlToText(detail?.description),
      returnsAccepted: false,
    });
  }

  return {
    items: normalized,
    circuitBreakerOpen: Date.now() < breakerOpenUntilMs,
  };
}

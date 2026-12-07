import { z } from 'zod';
import type { DeviceCategory } from '../types/domain';

const EBAY_OAUTH_URL = 'https://api.ebay.com/identity/v1/oauth2/token';
const EBAY_BROWSE_BASE_URL = 'https://api.ebay.com/buy/browse/v1';
const EBAY_TOKEN_SAFETY_MARGIN_SEC = 300;

export const DEFAULT_EBAY_CATEGORY_IDS: Record<DeviceCategory, string[]> = {
  pc_gpu: ['27386'],
  laptop: ['177', '111422'],
  phone_tablet: ['9355', '171485'],
  console: ['139971'],
  camera: ['31388'],
  audio: ['14969'],
};

interface CachedEbayToken {
  accessToken: string;
  expiresAt: number;
}

let cachedEbayToken: CachedEbayToken | null = null;

/**
 * Clears the in-memory eBay OAuth token cache (primarily for unit tests).
 */
export function resetEbayTokenCache(): void {
  cachedEbayToken = null;
}

const ebayTokenResponseSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().finite().nonnegative(),
  token_type: z.string().optional(),
});

/**
 * Mints or returns a cached eBay OAuth application token with a 300-second safety margin.
 */
export async function getEbayAccessToken(): Promise<string> {
  if (cachedEbayToken && Date.now() < cachedEbayToken.expiresAt) {
    return cachedEbayToken.accessToken;
  }

  const clientId = process.env.EBAY_CLIENT_ID;
  const clientSecret = process.env.EBAY_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error(
      'Missing EBAY_CLIENT_ID or EBAY_CLIENT_SECRET environment variables.',
    );
  }

  const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString(
    'base64',
  );

  const response = await fetch(EBAY_OAUTH_URL, {
    method: 'POST',
    signal: AbortSignal.timeout(15000),
    headers: {
      Authorization: `Basic ${basicAuth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials&scope=https%3A%2F%2Fapi.ebay.com%2Foauth%2Fapi_scope',
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(
      `eBay OAuth token request failed (${response.status}): ${errorText || response.statusText}`,
    );
  }

  const rawJson: unknown = await response.json();
  const parsed = ebayTokenResponseSchema.parse(rawJson);

  const effectiveTtlMs =
    Math.max(0, parsed.expires_in - EBAY_TOKEN_SAFETY_MARGIN_SEC) * 1000;

  cachedEbayToken = {
    accessToken: parsed.access_token,
    expiresAt: Date.now() + effectiveTtlMs,
  };

  return parsed.access_token;
}

const ebayMoneySchema = z.object({
  value: z.union([z.string(), z.number()]),
  currency: z.string().optional(),
});

const ebayImageSchema = z.object({
  imageUrl: z.string().url(),
});

const ebayItemSummarySchema = z.object({
  itemId: z.string().min(1),
  itemWebUrl: z.string().min(1),
  title: z.string(),
  condition: z.string().optional().nullable(),
  buyingOptions: z.array(z.string()).optional(),
  price: ebayMoneySchema.optional(),
  currentBidPrice: ebayMoneySchema.optional(),
  shippingOptions: z
    .array(
      z.object({
        shippingCostType: z.string().optional(),
        shippingCost: ebayMoneySchema.optional(),
      }),
    )
    .optional(),
  bidCount: z.number().int().nonnegative().optional(),
  itemEndDate: z.string().optional().nullable(),
  seller: z
    .object({
      username: z.string().optional(),
      feedbackScore: z.number().int().optional(),
      feedbackPercentage: z.union([z.string(), z.number()]).optional(),
    })
    .optional(),
  image: ebayImageSchema.optional(),
  thumbnailImages: z.array(ebayImageSchema).optional(),
  additionalImages: z.array(ebayImageSchema).optional(),
  shortDescription: z.string().optional().nullable(),
});

const ebaySearchResponseSchema = z.object({
  total: z.number().int().nonnegative().optional().default(0),
  limit: z.number().int().positive().optional(),
  offset: z.number().int().nonnegative().optional(),
  itemSummaries: z.array(ebayItemSummarySchema).optional().default([]),
});

export interface NormalizedEbaySummary {
  externalId: string;
  sourceUrl: string;
  title: string;
  conditionLabel: string | null;
  buyingFormat: string;
  askPrice: number;
  inboundShipping: number;
  bidCount: number;
  endsAt: string | null;
  sellerUsername: string | null;
  sellerFeedbackScore: number | null;
  sellerFeedbackPct: number | null;
  imageUrls: string[];
  shortDescription: string | null;
}

export interface SearchEbayWatchlistParams {
  queryText: string;
  categoryId?: string;
  category?: DeviceCategory;
  minPrice?: number;
  maxAskPrice: number;
  zipCode?: string;
  limit?: number;
  offset?: number;
}

export interface SearchEbayWatchlistResult {
  items: NormalizedEbaySummary[];
  total: number;
  limit: number;
  offset: number;
}

function parseMoney(value: string | number | undefined): number {
  if (value === undefined) return 0;
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
}

function resolveInboundShipping(
  shippingOptions: z.infer<typeof ebayItemSummarySchema>['shippingOptions'],
): number {
  if (!shippingOptions || shippingOptions.length === 0) {
    return 0;
  }
  const first = shippingOptions[0];
  if (first.shippingCostType?.toUpperCase() === 'FREE') {
    return 0;
  }
  return parseMoney(first.shippingCost?.value);
}

function collectUniqueImages(
  item: z.infer<typeof ebayItemSummarySchema>,
): string[] {
  const seen = new Set<string>();
  const add = (url?: string) => {
    if (url && !seen.has(url)) {
      seen.add(url);
    }
  };
  add(item.image?.imageUrl);
  for (const img of item.thumbnailImages ?? []) {
    add(img.imageUrl);
  }
  for (const img of item.additionalImages ?? []) {
    add(img.imageUrl);
  }
  return Array.from(seen);
}

/**
 * Pass 1: Searches eBay Browse API (`conditionIds:{7000}` for parts / not working)
 * enforcing single category_ids, US location, USD price bounds, and pagination rules.
 */
export async function searchEbayWatchlist(
  params: SearchEbayWatchlistParams,
): Promise<SearchEbayWatchlistResult> {
  const resolvedCategoryId =
    params.categoryId?.trim() ||
    (params.category ? DEFAULT_EBAY_CATEGORY_IDS[params.category][0] : '');

  if (!resolvedCategoryId || resolvedCategoryId.includes(',')) {
    throw new Error(
      'searchEbayWatchlist requires a single non-empty eBay category_ids value.',
    );
  }

  const limit = Math.min(Math.max(1, Math.trunc(params.limit ?? 100)), 200);
  const offset = Math.trunc(params.offset ?? 0);
  if (offset < 0 || offset % limit !== 0) {
    throw new Error(
      `eBay offset (${offset}) must be a non-negative multiple of limit (${limit}).`,
    );
  }

  const minPrice = params.minPrice ?? 15;
  if (params.maxAskPrice < minPrice) {
    throw new Error(
      `maxAskPrice (${params.maxAskPrice}) must be >= minPrice (${minPrice}).`,
    );
  }

  const filter = [
    `price:[${minPrice}..${params.maxAskPrice}]`,
    'priceCurrency:USD',
    'conditionIds:{7000}',
    'buyingOptions:{FIXED_PRICE|AUCTION|BEST_OFFER}',
    'itemLocationCountry:US',
  ].join(',');

  const searchUrl = new URL(`${EBAY_BROWSE_BASE_URL}/item_summary/search`);
  searchUrl.searchParams.set('q', params.queryText);
  searchUrl.searchParams.set('category_ids', resolvedCategoryId);
  searchUrl.searchParams.set('filter', filter);
  searchUrl.searchParams.set('sort', 'newlyListed');
  searchUrl.searchParams.set('fieldgroups', 'EXTENDED');
  searchUrl.searchParams.set('limit', String(limit));
  searchUrl.searchParams.set('offset', String(offset));

  const token = await getEbayAccessToken();
  const zip = params.zipCode?.trim() || '90620';

  const response = await fetch(searchUrl.toString(), {
    method: 'GET',
    signal: AbortSignal.timeout(15000),
    headers: {
      Authorization: `Bearer ${token}`,
      'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US',
      'X-EBAY-C-ENDUSERCTX': `contextualLocation=country%3DUS%2Czip%3D${encodeURIComponent(zip)}`,
    },
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(
      `eBay search request failed (${response.status}): ${errorText || response.statusText}`,
    );
  }

  const rawJson: unknown = await response.json();
  const parsed = ebaySearchResponseSchema.parse(rawJson);

  const items: NormalizedEbaySummary[] = parsed.itemSummaries.map((item) => {
    const priceSource = item.price ?? item.currentBidPrice;
    const feedbackPct =
      item.seller?.feedbackPercentage !== undefined
        ? Number(item.seller.feedbackPercentage)
        : null;

    return {
      externalId: item.itemId,
      sourceUrl: item.itemWebUrl,
      title: item.title,
      conditionLabel: item.condition ?? null,
      buyingFormat: item.buyingOptions?.[0] ?? 'FIXED_PRICE',
      askPrice: parseMoney(priceSource?.value),
      inboundShipping: resolveInboundShipping(item.shippingOptions),
      bidCount: item.bidCount ?? 0,
      endsAt: item.itemEndDate ?? null,
      sellerUsername: item.seller?.username ?? null,
      sellerFeedbackScore: item.seller?.feedbackScore ?? null,
      sellerFeedbackPct:
        feedbackPct !== null && Number.isFinite(feedbackPct)
          ? feedbackPct
          : null,
      imageUrls: collectUniqueImages(item),
      shortDescription: item.shortDescription ?? null,
    };
  });

  return {
    items,
    total: parsed.total,
    limit,
    offset,
  };
}

const ebayItemDetailSchema = z.object({
  itemId: z.string().min(1),
  description: z.string().optional().nullable(),
  conditionDescription: z.string().optional().nullable(),
  image: ebayImageSchema.optional(),
  additionalImages: z.array(ebayImageSchema).optional(),
  localizedAspects: z
    .array(
      z.object({
        name: z.string(),
        value: z.string(),
      }),
    )
    .optional(),
  returnTerms: z
    .object({
      returnsAccepted: z.boolean().optional(),
    })
    .optional(),
});

export interface EbayItemDetail {
  itemId: string;
  descriptionText: string;
  conditionDescription: string | null;
  additionalImages: string[];
  localizedAspects: Array<{ name: string; value: string }>;
  returnsAccepted: boolean;
}

const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/**
 * Strips HTML tags, style/script blocks, and decodes entities into clean plain text.
 */
export function stripHtmlToText(html: string | null | undefined): string {
  if (!html) return '';
  const withoutBlocks = html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, ' ')
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6])\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const decoded = withoutBlocks.replace(
    /&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g,
    (match, entity: string) => {
      if (entity.startsWith('#x') || entity.startsWith('#X')) {
        const code = Number.parseInt(entity.slice(2), 16);
        return Number.isFinite(code) ? String.fromCodePoint(code) : match;
      }
      if (entity.startsWith('#')) {
        const code = Number.parseInt(entity.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : match;
      }
      return NAMED_HTML_ENTITIES[entity.toLowerCase()] ?? match;
    },
  );

  return decoded
    .replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/**
 * Pass 2: Fetches full item description, condition notes, aspects, and return policy
 * for listings that pass Stage 1 triage.
 */
export async function getEbayItemDetail(
  itemId: string,
): Promise<EbayItemDetail> {
  if (!itemId.trim()) {
    throw new Error('getEbayItemDetail requires a non-empty itemId.');
  }

  const token = await getEbayAccessToken();
  const detailUrl = `${EBAY_BROWSE_BASE_URL}/item/${encodeURIComponent(itemId)}`;

  const response = await fetch(detailUrl, {
    method: 'GET',
    signal: AbortSignal.timeout(15000),
    headers: {
      Authorization: `Bearer ${token}`,
      'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US',
    },
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(
      `eBay item detail request failed (${response.status}): ${errorText || response.statusText}`,
    );
  }

  const rawJson: unknown = await response.json();
  const parsed = ebayItemDetailSchema.parse(rawJson);

  const additionalImages = Array.from(
    new Set([
      ...(parsed.image?.imageUrl ? [parsed.image.imageUrl] : []),
      ...(parsed.additionalImages?.map((img) => img.imageUrl) ?? []),
    ]),
  );

  return {
    itemId: parsed.itemId,
    descriptionText: stripHtmlToText(parsed.description),
    conditionDescription: parsed.conditionDescription ?? null,
    additionalImages,
    localizedAspects: parsed.localizedAspects ?? [],
    returnsAccepted: parsed.returnTerms?.returnsAccepted ?? false,
  };
}

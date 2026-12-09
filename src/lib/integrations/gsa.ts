import { z } from 'zod';
import { stripHtmlToText } from './ebay';
import type { PipelineListingCandidate } from '../pipeline/ebay-fixtures';
import type { DeviceCategory } from '../types/domain';

if (typeof window !== 'undefined') {
  throw new Error(
    'src/lib/integrations/gsa.ts is server-only and cannot be imported in client bundles.',
  );
}

const GSA_AUCTIONS_URL = 'https://api.gsa.gov/assets/gsaauctions/v2/auctions';
const REQUEST_TIMEOUT_MS = 15000;

const ELECTRONICS_HINT_PATTERN =
  /\b(laptop|thinkpad|dell|hp|lenovo|macbook|computer|pc|server|gpu|graphics|monitor|camera|sony|canon|nikon|audio|receiver|amplifier|console|tablet|ipad|iphone|electronics|it equipment)\b/i;

const gsaAuctionRowSchema = z
  .object({
    saleNo: z.string().optional(),
    lotNo: z.string().optional(),
    auctionId: z.union([z.string(), z.number()]).optional(),
    itemName: z.string().optional(),
    title: z.string().optional(),
    itemDesc: z.string().optional().nullable(),
    description: z.string().optional().nullable(),
    highBidAmount: z.union([z.number(), z.string()]).optional().nullable(),
    reserveAmount: z.union([z.number(), z.string()]).optional().nullable(),
    currentBid: z.union([z.number(), z.string()]).optional().nullable(),
    biddersCount: z.union([z.number(), z.string()]).optional().nullable(),
    aucEndDt: z.string().optional().nullable(),
    endDate: z.string().optional().nullable(),
    itemURL: z.string().optional().nullable(),
    url: z.string().optional().nullable(),
    imageURL: z.string().optional().nullable(),
    images: z.array(z.string()).optional(),
    fscCode: z.string().optional().nullable(),
    categoryName: z.string().optional().nullable(),
  })
  .passthrough();

const gsaResponseSchema = z.union([
  z.array(gsaAuctionRowSchema),
  z
    .object({
      Results: z.array(gsaAuctionRowSchema).optional(),
      results: z.array(gsaAuctionRowSchema).optional(),
      items: z.array(gsaAuctionRowSchema).optional(),
    })
    .passthrough(),
]);

function toNumber(val: number | string | null | undefined, fallback = 0): number {
  if (val === null || val === undefined || val === '') return fallback;
  const parsed = Number(String(val).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(parsed) ? parsed : fallback;
}

export interface SearchGsaAuctionsParams {
  keyword?: string;
  category?: DeviceCategory;
  limit?: number;
  watchlistId?: string | null;
}

export interface SearchGsaAuctionsResult {
  items: PipelineListingCandidate[];
  skippedReason?: 'missing_gsa_api_key';
}

/**
 * Official GSA Auctions API v2 connector. Returns `{ items: [], skippedReason: 'missing_gsa_api_key' }`
 * gracefully when `GSA_API_KEY` is unset.
 */
export async function searchGsaAuctions(
  params: SearchGsaAuctionsParams = {},
): Promise<SearchGsaAuctionsResult> {
  const apiKey = process.env.GSA_API_KEY?.trim();
  if (!apiKey) {
    return {
      items: [],
      skippedReason: 'missing_gsa_api_key',
    };
  }

  const url = new URL(GSA_AUCTIONS_URL);
  if (params.keyword?.trim()) {
    url.searchParams.set('search', params.keyword.trim());
  }

  const response = await fetch(url.toString(), {
    method: 'GET',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: {
      'x-api-key': apiKey,
      Accept: 'application/json',
    },
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(
      `GSA Auctions request failed (${response.status}): ${errorText || response.statusText}`,
    );
  }

  const rawJson: unknown = await response.json();
  const parsed = gsaResponseSchema.parse(rawJson);
  const rows = Array.isArray(parsed)
    ? parsed
    : (parsed.Results ?? parsed.results ?? parsed.items ?? []);

  const keywordLower = params.keyword?.trim().toLowerCase() ?? '';
  const limit = Math.min(Math.max(1, params.limit ?? 25), 100);
  const items: PipelineListingCandidate[] = [];

  for (const row of rows) {
    if (items.length >= limit) break;

    const title = (row.itemName ?? row.title ?? '').trim();
    const desc = stripHtmlToText(row.itemDesc ?? row.description);
    if (!title) continue;

    const combinedText = `${title} ${desc} ${row.categoryName ?? ''}`;
    if (keywordLower) {
      if (!combinedText.toLowerCase().includes(keywordLower)) {
        continue;
      }
    } else if (!ELECTRONICS_HINT_PATTERN.test(combinedText)) {
      continue;
    }

    const externalId =
      row.auctionId !== undefined
        ? String(row.auctionId)
        : [row.saleNo, row.lotNo].filter(Boolean).join('-') || title;

    const sourceUrl =
      row.itemURL?.trim() ||
      row.url?.trim() ||
      `https://gsaauctions.gov/auctions/preview/${encodeURIComponent(externalId)}`;

    const askPrice = toNumber(
      row.currentBid ?? row.highBidAmount ?? row.reserveAmount,
      0,
    );

    const imageUrls = Array.from(
      new Set([
        ...(row.imageURL ? [row.imageURL] : []),
        ...(row.images ?? []),
      ]),
    );

    items.push({
      externalId,
      source: 'gsa_auctions',
      watchlistId: params.watchlistId ?? null,
      sourceUrl,
      category: params.category ?? 'laptop',
      title,
      conditionLabel: row.categoryName ?? 'Government Surplus',
      buyingFormat: 'AUCTION',
      askPrice,
      inboundShipping: 0,
      bidCount: Math.trunc(toNumber(row.biddersCount, 0)),
      endsAt: row.aucEndDt ?? row.endDate ?? null,
      sellerUsername: 'GSA Auctions',
      sellerFeedbackScore: null,
      sellerFeedbackPct: null,
      imageUrls,
      shortDescription: desc ? desc.slice(0, 220) : null,
      descriptionText: desc,
      returnsAccepted: false,
    });
  }

  return { items };
}

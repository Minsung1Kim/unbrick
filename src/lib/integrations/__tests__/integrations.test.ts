import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockFrom, mockCreateAdminClient } = vi.hoisted(() => {
  const mockFrom = vi.fn();
  const mockCreateAdminClient = vi.fn(() => ({
    from: mockFrom,
  }));
  return { mockFrom, mockCreateAdminClient };
});

vi.mock('../../supabase/admin', () => ({
  createAdminClient: mockCreateAdminClient,
}));

import {
  DEFAULT_EBAY_CATEGORY_IDS,
  getEbayAccessToken,
  getEbayItemDetail,
  resetEbayTokenCache,
  searchEbayWatchlist,
} from '../ebay';
import {
  filterAndAggregateSoldComps,
  getOrFetchSoldComps,
  resetSoldCompsQuotaState,
} from '../soldcomps';
import {
  buildIfixitSearchCandidates,
  getOrFetchIfixitGuide,
} from '../ifixit';

function jsonResponse(
  body: unknown,
  init?: { status?: number; headers?: Record<string, string> },
): Response {
  return new Response(JSON.stringify(body), {
    status: init?.status ?? 200,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
}

describe('Day 3 Integrations', () => {
  const originalEnv = { ...process.env };
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-01T12:00:00.000Z'));

    process.env.EBAY_CLIENT_ID = 'test-ebay-id';
    process.env.EBAY_CLIENT_SECRET = 'test-ebay-secret';
    process.env.SOLDCOMPS_API_KEY = 'test-soldcomps-key';
    process.env.IFIXIT_API_KEY = 'test-ifixit-key';

    resetEbayTokenCache();
    resetSoldCompsQuotaState();
    mockFrom.mockReset();
    mockCreateAdminClient.mockClear();

    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    process.env = { ...originalEnv };
  });

  describe('eBay Browse API client', () => {
    it('caches OAuth token within 300s margin and re-mints once inside the margin window', async () => {
      fetchMock
        .mockResolvedValueOnce(
          jsonResponse({ access_token: 'tok-1', expires_in: 7200 }),
        )
        .mockResolvedValueOnce(
          jsonResponse({ access_token: 'tok-2', expires_in: 7200 }),
        );

      const first = await getEbayAccessToken();
      expect(first).toBe('tok-1');
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const [tokenUrl, tokenInit] = fetchMock.mock.calls[0] as [
        string,
        RequestInit,
      ];
      expect(tokenUrl).toBe('https://api.ebay.com/identity/v1/oauth2/token');
      expect(tokenInit.method).toBe('POST');
      expect((tokenInit.headers as Record<string, string>).Authorization).toBe(
        `Basic ${Buffer.from('test-ebay-id:test-ebay-secret').toString('base64')}`,
      );
      expect(tokenInit.body).toBe(
        'grant_type=client_credentials&scope=https%3A%2F%2Fapi.ebay.com%2Foauth%2Fapi_scope',
      );

      // Still outside the 300s safety margin (6899s elapsed out of 7200s -> 301s left)
      vi.advanceTimersByTime(6899 * 1000);
      const cached = await getEbayAccessToken();
      expect(cached).toBe('tok-1');
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // Cross into the 300s safety margin -> must re-mint
      vi.advanceTimersByTime(2 * 1000);
      const refreshed = await getEbayAccessToken();
      expect(refreshed).toBe('tok-2');
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('enforces conditionIds:{7000}, priceCurrency:USD, single category_ids, and required eBay headers', async () => {
      fetchMock
        .mockResolvedValueOnce(
          jsonResponse({ access_token: 'ebay-bearer', expires_in: 7200 }),
        )
        .mockResolvedValueOnce(
          jsonResponse({
            total: 1,
            itemSummaries: [
              {
                itemId: 'v1|123456789|0',
                itemWebUrl: 'https://www.ebay.com/itm/123456789',
                title: 'Lenovo ThinkPad T14 Gen 2 For Parts No Boot',
                condition: 'For parts or not working',
                buyingOptions: ['FIXED_PRICE', 'BEST_OFFER'],
                price: { value: '68.00', currency: 'USD' },
                shippingOptions: [
                  {
                    shippingCostType: 'FIXED',
                    shippingCost: { value: '14.00', currency: 'USD' },
                  },
                ],
                bidCount: 0,
                seller: {
                  username: 'surplus_tech',
                  feedbackScore: 412,
                  feedbackPercentage: '99.4',
                },
                image: { imageUrl: 'https://i.ebayimg.com/images/g/1.jpg' },
                shortDescription: 'Turns on then shuts off',
              },
            ],
          }),
        );

      const res = await searchEbayWatchlist({
        queryText: 'ThinkPad T14',
        category: 'laptop',
        maxAskPrice: 200,
        zipCode: '90620',
      });

      expect(DEFAULT_EBAY_CATEGORY_IDS.laptop).toEqual(['177', '111422']);
      expect(fetchMock).toHaveBeenCalledTimes(2);

      const [searchUrlStr, searchInit] = fetchMock.mock.calls[1] as [
        string,
        RequestInit,
      ];
      const searchUrl = new URL(searchUrlStr);
      expect(searchUrl.origin + searchUrl.pathname).toBe(
        'https://api.ebay.com/buy/browse/v1/item_summary/search',
      );
      expect(searchUrl.searchParams.get('category_ids')).toBe('177');
      expect(searchUrl.searchParams.get('sort')).toBe('newlyListed');
      expect(searchUrl.searchParams.get('fieldgroups')).toBe('EXTENDED');
      expect(searchUrl.searchParams.get('limit')).toBe('100');
      expect(searchUrl.searchParams.get('offset')).toBe('0');

      const filterParam = searchUrl.searchParams.get('filter') ?? '';
      expect(filterParam).toContain('conditionIds:{7000}');
      expect(filterParam).toContain('priceCurrency:USD');
      expect(filterParam).toContain('price:[15..200]');
      expect(filterParam).toContain('itemLocationCountry:US');
      expect(filterParam).toContain(
        'buyingOptions:{FIXED_PRICE|AUCTION|BEST_OFFER}',
      );

      const headers = searchInit.headers as Record<string, string>;
      expect(headers.Authorization).toBe('Bearer ebay-bearer');
      expect(headers['X-EBAY-C-MARKETPLACE-ID']).toBe('EBAY_US');
      expect(headers['X-EBAY-C-ENDUSERCTX']).toBe(
        'contextualLocation=country%3DUS%2Czip%3D90620',
      );

      expect(res.items).toHaveLength(1);
      expect(res.items[0]).toEqual({
        externalId: 'v1|123456789|0',
        sourceUrl: 'https://www.ebay.com/itm/123456789',
        title: 'Lenovo ThinkPad T14 Gen 2 For Parts No Boot',
        conditionLabel: 'For parts or not working',
        buyingFormat: 'FIXED_PRICE',
        askPrice: 68,
        inboundShipping: 14,
        bidCount: 0,
        endsAt: null,
        sellerUsername: 'surplus_tech',
        sellerFeedbackScore: 412,
        sellerFeedbackPct: 99.4,
        imageUrls: ['https://i.ebayimg.com/images/g/1.jpg'],
        shortDescription: 'Turns on then shuts off',
      });
    });

    it('hydrates Pass 2 item detail and strips HTML cleanly', async () => {
      fetchMock
        .mockResolvedValueOnce(
          jsonResponse({ access_token: 'ebay-bearer', expires_in: 7200 }),
        )
        .mockResolvedValueOnce(
          jsonResponse({
            itemId: 'v1|123|0',
            description:
              '<div><p>USB-C port loose &amp; won&#39;t charge.</p><script>bad()</script><br/>No SSD included.</div>',
            conditionDescription: 'Missing bottom cover screw',
            additionalImages: [
              { imageUrl: 'https://i.ebayimg.com/images/g/detail.jpg' },
            ],
            localizedAspects: [{ name: 'Brand', value: 'Lenovo' }],
            returnTerms: { returnsAccepted: false },
          }),
        );

      const detail = await getEbayItemDetail('v1|123|0');
      expect(detail).toEqual({
        itemId: 'v1|123|0',
        descriptionText: "USB-C port loose & won't charge.\nNo SSD included.",
        conditionDescription: 'Missing bottom cover screw',
        additionalImages: ['https://i.ebayimg.com/images/g/detail.jpg'],
        localizedAspects: [{ name: 'Brand', value: 'Lenovo' }],
        returnsAccepted: false,
      });
    });
  });

  describe('SoldComps client and BOA outlier filter', () => {
    it('drops junk titles, excludes BOA outliers when >= 8 non-BOA exist, and applies 10% symmetric trim', () => {
      const nonBoaItems = [
        100, // trimmed (bottom 10%)
        280,
        300,
        310,
        320,
        320,
        330,
        340,
        360,
        950, // trimmed (top 10%)
      ].map((price, idx) => ({
        title: `Lenovo ThinkPad T14 Gen 2 Working Laptop #${idx}`,
        soldPrice: price - 10,
        shippingPrice: 10,
        bestOfferAccepted: false,
      }));

      const junkAndBoaItems = [
        {
          title: 'ThinkPad T14 FOR PARTS motherboard dead',
          soldPrice: 40,
          shippingPrice: 10,
          bestOfferAccepted: false,
        },
        {
          title: 'ThinkPad T14 broken screen',
          soldPrice: 55,
          shippingPrice: 0,
          bestOfferAccepted: false,
        },
        {
          title: 'ThinkPad T14 cracked hinge',
          soldPrice: 70,
          shippingPrice: 0,
          bestOfferAccepted: false,
        },
        {
          title: 'ThinkPad T14 BIOS locked',
          soldPrice: 80,
          shippingPrice: 0,
          bestOfferAccepted: false,
        },
        {
          title: 'ThinkPad T14 box only empty',
          soldPrice: 15,
          shippingPrice: 5,
          bestOfferAccepted: false,
        },
        {
          title: 'ThinkPad T14 AS-IS untested',
          soldPrice: 65,
          shippingPrice: 0,
          bestOfferAccepted: false,
        },
        // Inflated BOA rows that must be excluded completely since nonBoaCount = 10 >= 8
        {
          title: 'Lenovo ThinkPad T14 Gen 2 Mint',
          soldPrice: 750,
          shippingPrice: 0,
          bestOfferAccepted: true,
        },
        {
          title: 'Lenovo ThinkPad T14 Gen 2 Mint',
          soldPrice: 820,
          shippingPrice: 0,
          bestOfferAccepted: true,
        },
      ];

      const stats = filterAndAggregateSoldComps([
        ...nonBoaItems,
        ...junkAndBoaItems,
      ]);

      // 10 non-BOA -> 10% trim drops 1 low (100) and 1 high (950) -> 8 samples remain
      expect(stats.droppedJunkCount).toBe(6);
      expect(stats.nonBoaCount).toBe(10);
      expect(stats.usedBoaFallback).toBe(false);
      expect(stats.sampleSize).toBe(8);
      // Remaining sorted: [280, 300, 310, 320, 320, 330, 340, 360] -> median = 320
      expect(stats.workingMedianPrice).toBe(320);
      expect(stats.workingP25Price).toBe(307.5);
      expect(stats.workingP75Price).toBe(332.5);
    });

    it('applies 0.88x discount to BOA rows when non-BOA count < 8', () => {
      const stats = filterAndAggregateSoldComps([
        {
          title: 'RTX 3080 Working',
          soldPrice: 400,
          shippingPrice: 0,
          bestOfferAccepted: false,
        },
        {
          title: 'RTX 3080 Working',
          soldPrice: 420,
          shippingPrice: 0,
          bestOfferAccepted: false,
        },
        {
          title: 'RTX 3080 Working',
          soldPrice: 500,
          shippingPrice: 0,
          bestOfferAccepted: true, // discounted to 500 * 0.88 = 440
        },
      ]);

      expect(stats.nonBoaCount).toBe(2);
      expect(stats.usedBoaFallback).toBe(true);
      expect(stats.sampleSize).toBe(3);
      // Sorted: [400, 420, 440] -> median = 420
      expect(stats.workingMedianPrice).toBe(420);
    });

    it('extends cache TTL to 21 days when X-Usage-Remaining <= 15', async () => {
      const upsertMock = vi.fn().mockResolvedValue({ error: null });
      mockFrom.mockReturnValue({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: null, error: null }),
          }),
          order: () => ({
            limit: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
        }),
        upsert: upsertMock,
      });

      fetchMock.mockResolvedValueOnce(
        jsonResponse(
          {
            results: [
              { title: 'RTX 3080 Working', soldPrice: 400, shippingPrice: 10 },
              { title: 'RTX 3080 Working', soldPrice: 410, shippingPrice: 10 },
            ],
          },
          {
            headers: {
              'X-Usage-Remaining': '12',
              'X-Usage-Reset': '2026-07-01T00:00:00Z',
            },
          },
        ),
      );

      const res = await getOrFetchSoldComps({
        skuKey: 'pc_gpu:rtx-3080-10gb',
        normalizedModel: 'RTX 3080 10GB',
        category: 'pc_gpu',
      });

      expect(res.source).toBe('api');
      expect(res.stale).toBe(false);
      expect(res.quotaExhausted).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const [calledUrl, calledInit] = fetchMock.mock.calls[0] as [
        string,
        RequestInit,
      ];
      expect(calledUrl).toContain('keyword=RTX%203080%2010GB');
      expect(calledUrl).toContain('count=120');
      expect((calledInit.headers as Record<string, string>).Authorization).toBe(
        'Bearer test-soldcomps-key',
      );

      expect(upsertMock).toHaveBeenCalledTimes(1);
      const upsertedRow = upsertMock.mock.calls[0][0] as {
        fetched_at: string;
        expires_at: string;
        raw_comp_stats: { ttlDays: number; usageRemaining: number };
      };
      const ttlMs =
        new Date(upsertedRow.expires_at).getTime() -
        new Date(upsertedRow.fetched_at).getTime();
      expect(ttlMs).toBe(21 * 24 * 60 * 60 * 1000);
      expect(upsertedRow.raw_comp_stats.ttlDays).toBe(21);
      expect(upsertedRow.raw_comp_stats.usageRemaining).toBe(12);
    });

    it('trips quota circuit breaker at usageRemaining <= 5 and falls back to stale comp_cache', async () => {
      resetSoldCompsQuotaState({
        usageRemaining: 5,
        usageReset: '2026-07-01T00:00:00Z',
      });

      const staleRow = {
        sku_key: 'laptop:thinkpad-t14-gen2',
        category: 'laptop',
        query_used: 'ThinkPad T14 Gen 2',
        sample_size: 14,
        non_boa_count: 14,
        working_median_price: '320.00',
        working_p25_price: '295.00',
        working_p75_price: '345.00',
        part_out_floor_est: null,
        raw_comp_stats: { usageRemaining: 5 },
        source_provider: 'soldcomps',
        fetched_at: '2026-05-15T12:00:00.000Z',
        expires_at: '2026-05-22T12:00:00.000Z', // expired
      };

      mockFrom.mockReturnValue({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: staleRow, error: null }),
          }),
        }),
      });

      const res = await getOrFetchSoldComps({
        skuKey: 'laptop:thinkpad-t14-gen2',
        normalizedModel: 'ThinkPad T14 Gen 2',
        category: 'laptop',
      });

      expect(fetchMock).not.toHaveBeenCalled();
      expect(res.source).toBe('stale_cache');
      expect(res.stale).toBe(true);
      expect(res.quotaExhausted).toBe(true);
      expect(res.data?.workingMedianPrice).toBe(320);
    });

    it('checks most recent comp_cache row on cold-start cache miss and halts if usageRemaining <= 5', async () => {
      mockFrom.mockReturnValue({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: null, error: null }),
          }),
          order: () => ({
            limit: () => ({
              maybeSingle: async () => ({
                data: { raw_comp_stats: { usageRemaining: 3 } },
                error: null,
              }),
            }),
          }),
        }),
      });

      const res = await getOrFetchSoldComps({
        skuKey: 'console::sony_ps5_disc',
        normalizedModel: 'PlayStation 5 Disc',
        category: 'console',
      });

      expect(fetchMock).not.toHaveBeenCalled();
      expect(res).toEqual({
        source: 'none',
        stale: false,
        quotaExhausted: true,
        data: null,
      });
    });
  });

  describe('iFixit API 2.0 client', () => {
    it('sends Bearer auth + filter=guide, preserves canonical URLs, and applies fallback tool/part directory URLs', async () => {
      const upsertMock = vi.fn().mockResolvedValue({ error: null });
      mockFrom.mockReturnValue({
        select: () => ({
          eq: () => ({
            gt: () => ({
              order: () => ({
                limit: () => ({
                  maybeSingle: async () => ({ data: null, error: null }),
                }),
              }),
            }),
          }),
        }),
        upsert: upsertMock,
      });

      fetchMock
        .mockResolvedValueOnce(
          jsonResponse({
            results: [
              {
                guideid: 145678,
                title: 'Lenovo ThinkPad T14 Gen 2 Battery Replacement',
              },
            ],
          }),
        )
        .mockResolvedValueOnce(
          jsonResponse({
            guideid: 145678,
            title: 'Lenovo ThinkPad T14 Gen 2 Battery Replacement',
            category: 'Lenovo ThinkPad T14 Gen 2',
            difficulty: 'Easy',
            time_required_max: 900,
            url: 'https://www.ifixit.com/Guide/Lenovo+ThinkPad+T14+Gen+2+Battery+Replacement/145678',
            tools: [
              {
                text: 'Phillips #0 Screwdriver',
                url: 'https://www.ifixit.com/products/phillips-0-screwdriver',
              },
              {
                text: 'Plastic Spudger',
                url: null,
              },
            ],
            parts: [
              {
                text: 'T14 Gen 2 Replacement Battery',
                url: '',
              },
            ],
            steps: [
              {
                stepid: 1,
                orderby: 1,
                title: 'Loosen captive bottom screws',
                lines: [{ text_raw: 'Unscrew eight Phillips screws.' }],
              },
            ],
          }),
        );

      const guide = await getOrFetchIfixitGuide('Lenovo ThinkPad T14 Gen 2');

      expect(fetchMock).toHaveBeenCalledTimes(2);
      const [searchUrl, searchInit] = fetchMock.mock.calls[0] as [
        string,
        RequestInit,
      ];
      expect(searchUrl).toBe(
        'https://www.ifixit.com/api/2.0/search/Lenovo%20ThinkPad%20T14%20Gen%202?filter=guide&limit=5',
      );
      expect((searchInit.headers as Record<string, string>).Authorization).toBe(
        'Bearer test-ifixit-key',
      );

      const [detailUrl, detailInit] = fetchMock.mock.calls[1] as [
        string,
        RequestInit,
      ];
      expect(detailUrl).toBe('https://www.ifixit.com/api/2.0/guides/145678');
      expect((detailInit.headers as Record<string, string>).Authorization).toBe(
        'Bearer test-ifixit-key',
      );

      expect(guide).not.toBeNull();
      expect(guide?.guideUrl).toBe(
        'https://www.ifixit.com/Guide/Lenovo+ThinkPad+T14+Gen+2+Battery+Replacement/145678',
      );
      expect(guide?.tools).toEqual([
        {
          text: 'Phillips #0 Screwdriver',
          url: 'https://www.ifixit.com/products/phillips-0-screwdriver',
        },
        {
          text: 'Plastic Spudger',
          url: 'https://www.ifixit.com/Tools',
        },
      ]);
      expect(guide?.parts).toEqual([
        {
          text: 'T14 Gen 2 Replacement Battery',
          url: 'https://www.ifixit.com/Parts',
        },
      ]);

      expect(upsertMock).toHaveBeenCalledTimes(1);
      const cachedPayload = upsertMock.mock.calls[0][0] as {
        fetched_at: string;
        expires_at: string;
      };
      const ttlMs =
        new Date(cachedPayload.expires_at).getTime() -
        new Date(cachedPayload.fetched_at).getTime();
      expect(ttlMs).toBe(30 * 24 * 60 * 60 * 1000);
    });

    it('returns null gracefully when iFixit search yields zero guides', async () => {
      mockFrom.mockReturnValue({
        select: () => ({
          eq: () => ({
            gt: () => ({
              order: () => ({
                limit: () => ({
                  maybeSingle: async () => ({ data: null, error: null }),
                }),
              }),
            }),
          }),
        }),
      });

      fetchMock.mockResolvedValueOnce(jsonResponse({ results: [] }));

      const guide = await getOrFetchIfixitGuide('Obscure Unknown Device XYZ');
      expect(guide).toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('broadens long Gemini iFixit queries progressively until guides match', async () => {
      const candidates = buildIfixitSearchCandidates(
        'Lenovo ThinkPad T14 Gen 2 Screen Replacement',
      );
      expect(candidates).toEqual([
        'Lenovo ThinkPad T14 Gen 2 Screen Replacement',
        'Lenovo ThinkPad T14 Gen 2',
        'ThinkPad T14',
      ]);
      expect(
        buildIfixitSearchCandidates('ASUS ROG Strix RTX 3080 Fan Replacement'),
      ).toEqual([
        'ASUS ROG Strix RTX 3080 Fan Replacement',
        'ASUS ROG Strix RTX 3080',
        'ROG Strix RTX 3080',
      ]);

      const upsertMock = vi.fn().mockResolvedValue({ error: null });
      mockFrom.mockReturnValue({
        select: () => ({
          eq: () => ({
            gt: () => ({
              order: () => ({
                limit: () => ({
                  maybeSingle: async () => ({ data: null, error: null }),
                }),
              }),
            }),
          }),
        }),
        upsert: upsertMock,
      });

      fetchMock
        .mockResolvedValueOnce(jsonResponse({ results: [] }))
        .mockResolvedValueOnce(jsonResponse({ results: [] }))
        .mockResolvedValueOnce(
          jsonResponse({ results: [{ guideid: 200043, title: 'ThinkPad T14' }] }),
        )
        .mockResolvedValueOnce(
          jsonResponse({
            guideid: 200043,
            title: 'Lenovo ThinkPad T14 Display Replacement',
            category: 'Lenovo ThinkPad T14',
            difficulty: 'Moderate',
            time_required_max: 1800,
            url: 'https://www.ifixit.com/Guide/Lenovo+ThinkPad+T14+Display/200043',
            tools: [{ text: 'Phillips #0 Screwdriver', url: null }],
            parts: [],
            steps: [],
          }),
        );

      const guide = await getOrFetchIfixitGuide(
        'Lenovo ThinkPad T14 Gen 2 Screen Replacement',
      );

      expect(fetchMock).toHaveBeenCalledTimes(4);
      expect(guide?.guideId).toBe(200043);
      expect(guide?.tools[0].url).toBe('https://www.ifixit.com/Tools');
    });
  });
});

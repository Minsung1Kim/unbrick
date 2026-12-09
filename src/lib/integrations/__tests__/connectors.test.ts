import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  canonicalizeSkuForCompCache,
  filterAndAggregateSoldComps,
  parseManualSoldCompsCsv,
} from '../soldcomps';
import {
  getShopGoodwillBreakerState,
  resetShopGoodwillBreaker,
  searchShopGoodwill,
} from '../shopgoodwill';
import { searchGsaAuctions } from '../gsa';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Phase 3A SoldComps Hardening & Connectors', () => {
  const originalEnv = { ...process.env };
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-01T12:00:00.000Z'));
    resetShopGoodwillBreaker();
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    process.env = { ...originalEnv };
  });

  describe('SoldComps canonicalization, quantiles, and manual CSV parser', () => {
    it('canonicalizes trailing RAM, storage, and color tokens on SKU keys', () => {
      expect(
        canonicalizeSkuForCompCache(
          'laptop::lenovo_thinkpad_t14_gen2_16gb_512gb_black',
        ),
      ).toBe('laptop::lenovo_thinkpad_t14_gen2');

      expect(
        canonicalizeSkuForCompCache(
          'phone_tablet::apple_iphone_13_pro_256gb_silver',
        ),
      ).toBe('phone_tablet::apple_iphone_13_pro');

      expect(
        canonicalizeSkuForCompCache('laptop::dell_xps_13_9310_32gb_1tb_gray'),
      ).toBe('laptop::dell_xps_13_9310');
    });

    it('computes workingP20Price, workingP80Price, compIqrRatio, boaCount, and boaRatio', () => {
      const items = [
        ...[280, 290, 300, 310, 320, 330, 340, 350].map((soldPrice, i) => ({
          title: `ThinkPad T14 Working #${i}`,
          soldPrice,
          shippingPrice: 0,
          bestOfferAccepted: false,
        })),
        {
          title: 'ThinkPad T14 Working BOA #1',
          soldPrice: 400,
          shippingPrice: 0,
          bestOfferAccepted: true,
        },
        {
          title: 'ThinkPad T14 Working BOA #2',
          soldPrice: 420,
          shippingPrice: 0,
          bestOfferAccepted: true,
        },
      ];

      const stats = filterAndAggregateSoldComps(items);
      expect(stats.nonBoaCount).toBe(8);
      expect(stats.boaCount).toBe(2);
      expect(stats.boaRatio).toBe(0.2);
      expect(stats.sampleSize).toBe(8);
      expect(stats.workingMedianPrice).toBe(315);
      expect(stats.workingP20Price).toBe(294);
      expect(stats.workingP25Price).toBe(297.5);
      expect(stats.workingP75Price).toBe(332.5);
      expect(stats.workingP80Price).toBe(336);
      expect(stats.compIqrRatio).toBeCloseTo((332.5 - 297.5) / 315, 4);
    });

    it('parses manual CSV and tab-separated Terapeak/eBay sold rows', () => {
      const csv = `Title, Sold Price, Shipping, Best Offer
"Lenovo ThinkPad T14 Gen 2, 16GB", $315.00, 14.00, false
Lenovo ThinkPad T14 Gen 2 Working, 325.00, Free, yes`;

      const parsedCsv = parseManualSoldCompsCsv(csv);
      expect(parsedCsv).toEqual([
        {
          title: 'Lenovo ThinkPad T14 Gen 2, 16GB',
          soldPrice: 315,
          shippingPrice: 14,
          bestOfferAccepted: false,
        },
        {
          title: 'Lenovo ThinkPad T14 Gen 2 Working',
          soldPrice: 325,
          shippingPrice: 0,
          bestOfferAccepted: true,
        },
      ]);

      const tsv = `EVGA RTX 3080 FTW3\t395.00\t15.00\tfalse\nASUS Strix RTX 3080\t410.00\t0`;
      expect(parseManualSoldCompsCsv(tsv)).toEqual([
        {
          title: 'EVGA RTX 3080 FTW3',
          soldPrice: 395,
          shippingPrice: 15,
          bestOfferAccepted: false,
        },
        {
          title: 'ASUS Strix RTX 3080',
          soldPrice: 410,
          shippingPrice: 0,
          bestOfferAccepted: false,
        },
      ]);
    });
  });

  describe('ShopGoodwill connector', () => {
    it('normalizes search + detail hydration and enforces >=1500ms spacing', async () => {
      fetchMock
        .mockResolvedValueOnce(
          jsonResponse({
            searchResults: {
              items: [
                {
                  itemId: 99112233,
                  title: 'Lenovo ThinkPad T14 Lot Untested',
                  currentPrice: 65,
                  numBids: 3,
                  endTime: '2026-07-02T18:00:00.000Z',
                  imageURL: 'https://sgw.example.com/thumb.jpg',
                },
              ],
            },
          }),
        )
        .mockResolvedValueOnce(
          jsonResponse({
            itemId: 99112233,
            description: '<p>Powers on to BIOS &amp; missing SSD.</p>',
            condition: 'Good',
            handlingPrice: 4.5,
            estimatedShipping: 11.25,
          }),
        );

      const promise = searchShopGoodwill({
        searchText: 'ThinkPad T14',
        category: 'laptop',
      });
      await vi.advanceTimersByTimeAsync(1500);
      const res = await promise;

      expect(res.circuitBreakerOpen).toBe(false);
      expect(res.items).toHaveLength(1);
      expect(res.items[0]).toMatchObject({
        externalId: '99112233',
        source: 'shopgoodwill',
        sourceUrl: 'https://shopgoodwill.com/item/99112233',
        category: 'laptop',
        askPrice: 65,
        inboundShipping: 15.75,
        bidCount: 3,
        descriptionText: 'Powers on to BIOS & missing SSD.',
      });

      const [searchUrl, searchInit] = fetchMock.mock.calls[0] as [
        string,
        RequestInit,
      ];
      expect(searchUrl).toBe(
        'https://buyerapi.shopgoodwill.com/api/Search/ItemListing',
      );
      expect(JSON.parse(searchInit.body as string)).toMatchObject({
        selectedCategoryIds: '7',
        pageSize: 40,
        searchText: 'ThinkPad T14',
      });
    });

    it('opens 6-hour circuit breaker on consecutive 403/429 responses', async () => {
      fetchMock
        .mockResolvedValueOnce(jsonResponse({ error: 'blocked' }, 429))
        .mockResolvedValueOnce(jsonResponse({ error: 'forbidden' }, 403));

      const first = await searchShopGoodwill({ searchText: 'GPU' });
      expect(first.circuitBreakerOpen).toBe(false);

      const secondPromise = searchShopGoodwill({ searchText: 'GPU' });
      await vi.advanceTimersByTimeAsync(1500);
      const second = await secondPromise;
      expect(second.circuitBreakerOpen).toBe(true);
      expect(getShopGoodwillBreakerState().isOpen).toBe(true);

      // Subsequent call must short-circuit without hitting fetch
      const third = await searchShopGoodwill({ searchText: 'GPU' });
      expect(third).toEqual({ items: [], circuitBreakerOpen: true });
      expect(fetchMock).toHaveBeenCalledTimes(2);

      // Advance 6 hours -> breaker closes
      await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000 + 1);
      expect(getShopGoodwillBreakerState().isOpen).toBe(false);
    });
  });

  describe('GSA Auctions connector', () => {
    it('skips gracefully when GSA_API_KEY is unset', async () => {
      delete process.env.GSA_API_KEY;
      const res = await searchGsaAuctions({ keyword: 'laptop' });
      expect(res).toEqual({ items: [], skippedReason: 'missing_gsa_api_key' });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('sends x-api-key header and normalizes GSA electronics lots', async () => {
      process.env.GSA_API_KEY = 'test-gsa-key';
      fetchMock.mockResolvedValueOnce(
        jsonResponse({
          Results: [
            {
              saleNo: '91QSCI',
              lotNo: '104',
              itemName: 'Lot of 2 Dell Latitude Laptops Untested',
              itemDesc: '<p>No AC adapters included</p>',
              currentBid: '140.00',
              biddersCount: 4,
              aucEndDt: '2026-07-05T17:00:00.000Z',
              itemURL: 'https://gsaauctions.gov/auctions/preview/91QSCI-104',
            },
            {
              saleNo: '91QSCI',
              lotNo: '205',
              itemName: 'Office Wooden Desk',
              itemDesc: 'Oak desk',
              currentBid: '50.00',
            },
          ],
        }),
      );

      const res = await searchGsaAuctions({ category: 'laptop' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('https://api.gsa.gov/assets/gsaauctions/v2/auctions');
      expect((init.headers as Record<string, string>)['x-api-key']).toBe(
        'test-gsa-key',
      );

      expect(res.items).toHaveLength(1);
      expect(res.items[0]).toMatchObject({
        externalId: '91QSCI-104',
        source: 'gsa_auctions',
        askPrice: 140,
        inboundShipping: 0,
        bidCount: 4,
        descriptionText: 'No AC adapters included',
      });
    });
  });
});

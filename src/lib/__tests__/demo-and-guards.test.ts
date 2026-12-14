import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEMO_USER_ID } from '@/lib/types/domain';

const { mockGetUser, mockRevalidatePath } = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockRevalidatePath: vi.fn(),
}));

vi.mock('next/cache', () => ({
  revalidatePath: mockRevalidatePath,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: mockGetUser },
  })),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => {
    throw new Error('Admin client must never be called by demo/unauth users');
  }),
}));

import { saveGuardrailSettings } from '@/app/(app)/actions/settings';
import {
  createWatchlistAction,
  deleteWatchlistAction,
  importManualCompCsvAction,
  seedStarterWatchlistsAction,
  toggleWatchlistActiveAction,
} from '@/app/(app)/actions/watchlists';
import { updateListingStatusAction } from '@/app/(app)/actions/deals';
import {
  closeRepairAction,
  toggleRepairStepAction,
  updateRepairStatusAction,
} from '@/app/(app)/actions/repairs';

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      results.push(full);
    }
  }
  return results;
}

describe('Phase 6 Demo Guards, Security Audit & Seed Integrity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ['unauthenticated', null],
    ['demo user', { id: DEMO_USER_ID }],
  ])(
    'rejects all mutating Server Actions for %s',
    async (_label, userValue) => {
      mockGetUser.mockResolvedValue({ data: { user: userValue } });

      const guardrailsRes = await saveGuardrailSettings({
        maxBuyInBudget: 250,
        maxTotalCostRatio: 0.4,
        minExpectedProfitEv: 45,
        minHourlyRateTarget: 35,
        enforceSalvageFloor: true,
        targetExitChannel: 'ebay',
        zipCode: '90620',
        ebayFvfRate: 0.136,
        jawaFeeRate: 0.12,
        estBuyerSalesTaxRate: 0.075,
      });
      expect(guardrailsRes.ok).toBe(false);

      const createWlRes = await createWatchlistAction({
        name: 'Test Watchlist',
        source: 'ebay',
        category: 'laptop',
        queryText: 'ThinkPad T14',
        maxAskPrice: 180,
      });
      expect(createWlRes.ok).toBe(false);

      const toggleWlRes = await toggleWatchlistActiveAction({
        id: '10000000-0000-4000-8000-000000000001',
        isActive: false,
      });
      expect(toggleWlRes.ok).toBe(false);

      const deleteWlRes = await deleteWatchlistAction({
        id: '10000000-0000-4000-8000-000000000001',
      });
      expect(deleteWlRes.ok).toBe(false);

      const seedWlRes = await seedStarterWatchlistsAction();
      expect(seedWlRes.ok).toBe(false);

      const csvRes = await importManualCompCsvAction({
        skuKey: 'laptop::thinkpad_t14',
        category: 'laptop',
        queryUsed: 'ThinkPad T14',
        rawCsv: 'ThinkPad T14, 320, 14, false',
      });
      expect(csvRes.ok).toBe(false);

      const dealStatusRes = await updateListingStatusAction({
        listingId: '20000000-0000-4000-8000-000000000001',
        nextStatus: 'purchased',
      });
      expect(dealStatusRes.ok).toBe(false);

      const repairStatusRes = await updateRepairStatusAction({
        repairId: '30000000-0000-4000-8000-000000000001',
        nextStatus: 'testing',
      });
      expect(repairStatusRes.ok).toBe(false);

      const toggleStepRes = await toggleRepairStepAction({
        repairId: '30000000-0000-4000-8000-000000000001',
        completedStepIds: [9001011],
      });
      expect(toggleStepRes.ok).toBe(false);

      const closeRepairRes = await closeRepairAction({
        repairId: '30000000-0000-4000-8000-000000000001',
        finalStatus: 'fixed_sold',
        actualBuyCost: 68,
        actualInboundShipping: 14,
        actualPartsCost: 42,
        actualRepairHours: 1.25,
        repairSucceeded: true,
        actualExitChannel: 'ebay',
        actualGrossSale: 305,
        actualPlatformFees: 42,
        actualOutboundShipping: 14,
        notes: 'Attempted unauthorized close',
      });
      expect(closeRepairRes.ok).toBe(false);
    },
  );

  it('uses zero next/image imports across src/ to preserve Vercel Hobby transform quota', () => {
    const files = collectTsFiles(path.join(REPO_ROOT, 'src'));
    expect(files.length).toBeGreaterThan(20);

    const offenders = files.filter((filePath) => {
      if (filePath.includes('__tests__')) return false;
      const content = fs.readFileSync(filePath, 'utf-8');
      return /from\s+['"]next\/image['"]/.test(content);
    });
    expect(offenders).toEqual([]);
  });

  it('validates supabase/seed_demo.sql is idempotent, demo-scoped, and secret-free', () => {
    const seedPath = path.join(REPO_ROOT, 'supabase', 'seed_demo.sql');
    const sql = fs.readFileSync(seedPath, 'utf-8');

    expect(sql).toContain(DEMO_USER_ID);
    expect(sql).not.toMatch(/(insert\s+into|update|delete\s+from)\s+auth\.users/i);
    expect(sql).not.toMatch(/(AIza[0-9A-Za-z_-]{20}|sb_secret_|eyJhbGciOi)/);
    expect(sql).toMatch(/on conflict .* do nothing/i);

    // Expect all 6 categories & required demo counts
    for (const cat of [
      'pc_gpu',
      'laptop',
      'phone_tablet',
      'console',
      'camera',
      'audio',
    ]) {
      expect(sql).toContain(`'${cat}'`);
    }

    const listingIds = sql.match(/'20000000-0000-4000-8000-0000000000\d{2}'::uuid/g) ?? [];
    expect(new Set(listingIds).size).toBe(18);

    const repairIds = sql.match(/'30000000-0000-4000-8000-0000000000\d{2}'::uuid/g) ?? [];
    expect(new Set(repairIds).size).toBe(8);

    const predIds = sql.match(/'40000000-0000-4000-8000-0000000000\d{2}'::uuid/g) ?? [];
    expect(new Set(predIds).size).toBe(12);

    // Ensure zero dead placeholder marketplace URLs exist in seed SQL or fixtures
    expect(sql).not.toMatch(
      /ebay\.com\/itm\/demo-|shopgoodwill\.com\/item\/demo-|gsaauctions\.gov\/demo-/i,
    );
    const fixturesRaw = fs.readFileSync(
      path.join(REPO_ROOT, 'src', 'lib', 'pipeline', 'ebay-fixtures.ts'),
      'utf-8',
    );
    expect(fixturesRaw).not.toMatch(/ebay\.com\/itm\/10000000/i);
  });
});

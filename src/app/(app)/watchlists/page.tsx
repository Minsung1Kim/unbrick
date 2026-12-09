import { cookies } from 'next/headers';
import { createClient } from '@/lib/supabase/server';
import {
  DEMO_COOKIE_NAME,
  DEMO_USER_ID,
  type DeviceCategory,
  type ListingSource,
} from '@/lib/types/domain';
import type { WatchlistRecord } from '@/app/(app)/actions/watchlists';
import { ManualCompCsvImporter } from '@/components/watchlists/manual-comp-csv-importer';
import { SoldCompsQuotaMeter } from '@/components/watchlists/soldcomps-quota-meter';
import { WatchlistCrudTable } from '@/components/watchlists/watchlist-crud-table';
import { Badge } from '@/components/ui/badge';

interface RawWatchlistRow {
  id: string;
  name: string;
  source: ListingSource;
  category: DeviceCategory;
  query_text: string;
  external_category_id: string | null;
  max_ask_price: number | string;
  exclude_keywords: string[] | null;
  is_active: boolean;
  last_polled_at: string | null;
  created_at: string;
}

export default async function WatchlistsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const cookieStore = await cookies();
  const isDemoMode = !user && cookieStore.get(DEMO_COOKIE_NAME)?.value === '1';
  const targetUserId = user?.id ?? (isDemoMode ? DEMO_USER_ID : null);

  const [
    { data: watchlistRows },
    { data: latestSoldCompsRow },
    { count: cachedSkuCount },
  ] = await Promise.all([
    targetUserId
      ? supabase
          .from('watchlists')
          .select(
            'id, name, source, category, query_text, external_category_id, max_ask_price, exclude_keywords, is_active, last_polled_at, created_at',
          )
          .eq('user_id', targetUserId)
          .order('created_at', { ascending: false })
      : Promise.resolve({ data: [] }),
    supabase
      .from('comp_cache')
      .select('raw_comp_stats, fetched_at')
      .eq('source_provider', 'soldcomps')
      .order('fetched_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('comp_cache')
      .select('sku_key', { count: 'exact', head: true }),
  ]);

  const watchlists: WatchlistRecord[] = (
    (watchlistRows ?? []) as RawWatchlistRow[]
  ).map((row) => ({
    id: row.id,
    name: row.name,
    source: row.source,
    category: row.category,
    queryText: row.query_text,
    externalCategoryId: row.external_category_id,
    maxAskPrice: Number(row.max_ask_price),
    excludeKeywords: row.exclude_keywords ?? [],
    isActive: row.is_active,
    lastPolledAt: row.last_polled_at,
    createdAt: row.created_at,
  }));

  const latestStats = (
    latestSoldCompsRow as {
      raw_comp_stats?: Record<string, unknown> | null;
      fetched_at?: string;
    } | null
  )?.raw_comp_stats;

  const usageRemaining =
    typeof latestStats?.usageRemaining === 'number'
      ? latestStats.usageRemaining
      : null;
  const usageReset =
    typeof latestStats?.usageReset === 'string'
      ? latestStats.usageReset
      : null;
  const lastFetchedAt =
    (latestSoldCompsRow as { fetched_at?: string } | null)?.fetched_at ?? null;

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold tracking-tight">
            Watchlists &amp; Comps Quota
          </h1>
          <p className="text-[13px] text-ink-muted">
            Manage automated marketplace polling rules, track SoldComps credits,
            and seed manual comps at $0 cost.
          </p>
        </div>
        {isDemoMode && (
          <Badge variant="verify">Recruiter Demo Mode · Read-Only</Badge>
        )}
      </div>

      <SoldCompsQuotaMeter
        usageRemaining={usageRemaining}
        usageReset={usageReset}
        lastFetchedAt={lastFetchedAt}
        cachedSkuCount={cachedSkuCount ?? 0}
      />

      <WatchlistCrudTable watchlists={watchlists} isDemoMode={isDemoMode} />

      <ManualCompCsvImporter isDemoMode={isDemoMode} />
    </div>
  );
}

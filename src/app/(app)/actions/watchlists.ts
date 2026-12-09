'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import {
  canonicalizeSkuForCompCache,
  filterAndAggregateSoldComps,
  parseManualSoldCompsCsv,
} from '@/lib/integrations/soldcomps';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { DEMO_USER_ID, type DeviceCategory, type ListingSource } from '@/lib/types/domain';

const DEVICE_CATEGORY_ENUM = z.enum([
  'pc_gpu',
  'laptop',
  'phone_tablet',
  'console',
  'camera',
  'audio',
]);

const LISTING_SOURCE_ENUM = z.enum([
  'ebay',
  'shopgoodwill',
  'govdeals',
  'gsa_auctions',
  'fb_marketplace',
  'offerup',
  'manual',
]);

const createWatchlistSchema = z.object({
  name: z.string().trim().min(2).max(80),
  source: LISTING_SOURCE_ENUM.default('ebay'),
  category: DEVICE_CATEGORY_ENUM,
  queryText: z.string().trim().min(1).max(160),
  externalCategoryId: z.string().trim().max(32).optional().nullable(),
  maxAskPrice: z.number().finite().min(5).max(10000),
  excludeKeywords: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
});

const toggleWatchlistSchema = z.object({
  id: z.string().uuid(),
  isActive: z.boolean(),
});

const deleteWatchlistSchema = z.object({
  id: z.string().uuid(),
});

const importManualCsvSchema = z.object({
  skuKey: z.string().trim().min(3).max(120),
  category: DEVICE_CATEGORY_ENUM,
  queryUsed: z.string().trim().min(2).max(160),
  rawCsv: z.string().trim().min(3).max(50000),
});

export interface WatchlistRecord {
  id: string;
  name: string;
  source: ListingSource;
  category: DeviceCategory;
  queryText: string;
  externalCategoryId: string | null;
  maxAskPrice: number;
  excludeKeywords: string[];
  isActive: boolean;
  lastPolledAt: string | null;
  createdAt: string;
}

const STARTER_WATCHLISTS: Array<{
  name: string;
  source: ListingSource;
  category: DeviceCategory;
  queryText: string;
  externalCategoryId: string;
  maxAskPrice: number;
}> = [
  {
    name: 'PC GPUs · RTX 3070/3080 Parts',
    source: 'ebay',
    category: 'pc_gpu',
    queryText: 'RTX (3070,3080,6800) -box -fan -bracket',
    externalCategoryId: '27386',
    maxAskPrice: 200,
  },
  {
    name: 'Business Laptops · ThinkPad T14/X1',
    source: 'ebay',
    category: 'laptop',
    queryText: 'ThinkPad (T14,X1,T480) -screen -hinge -keyboard',
    externalCategoryId: '177',
    maxAskPrice: 180,
  },
  {
    name: 'Phones & Tablets · Unlocked Repair',
    source: 'ebay',
    category: 'phone_tablet',
    queryText: 'iPad Pro OR Galaxy Tab -icloud -locked -box',
    externalCategoryId: '9355',
    maxAskPrice: 175,
  },
  {
    name: 'Consoles · PS5 / Switch OLED',
    source: 'ebay',
    category: 'console',
    queryText: 'PS5 OR Nintendo Switch OLED -controller -box -shell',
    externalCategoryId: '139971',
    maxAskPrice: 200,
  },
  {
    name: 'Mirrorless Cameras · Sony / Canon',
    source: 'ebay',
    category: 'camera',
    queryText: 'Sony a7 OR Canon EOS R -lens -strap -battery',
    externalCategoryId: '31388',
    maxAskPrice: 250,
  },
  {
    name: 'AV Receivers & Audio · Denon / Marantz',
    source: 'ebay',
    category: 'audio',
    queryText: 'Denon AVR OR Marantz -remote -manual -antenna',
    externalCategoryId: '14969',
    maxAskPrice: 150,
  },
];

async function requireOperatorUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { ok: false as const, error: 'Authentication required.' };
  }
  if (user.id === DEMO_USER_ID) {
    return {
      ok: false as const,
      error:
        'Recruiter Demo Mode is read-only. Sign in as an operator to modify watchlists or caches.',
    };
  }
  return { ok: true as const, supabase, user };
}

export async function createWatchlistAction(
  input: z.infer<typeof createWatchlistSchema>,
): Promise<
  | { ok: true; watchlist: WatchlistRecord }
  | { ok: false; error: string }
> {
  const parsed = createWatchlistSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Invalid watchlist input.',
    };
  }

  const auth = await requireOperatorUser();
  if (!auth.ok) return auth;

  const { data, error } = await auth.supabase
    .from('watchlists')
    .insert({
      user_id: auth.user.id,
      name: parsed.data.name,
      source: parsed.data.source,
      category: parsed.data.category,
      query_text: parsed.data.queryText,
      external_category_id: parsed.data.externalCategoryId?.trim() || null,
      max_ask_price: parsed.data.maxAskPrice,
      exclude_keywords: parsed.data.excludeKeywords ?? [],
      is_active: true,
      is_demo: false,
    })
    .select(
      'id, name, source, category, query_text, external_category_id, max_ask_price, exclude_keywords, is_active, last_polled_at, created_at',
    )
    .single();

  if (error || !data) {
    return { ok: false, error: error?.message ?? 'Failed to create watchlist.' };
  }

  revalidatePath('/watchlists');
  return {
    ok: true,
    watchlist: {
      id: data.id,
      name: data.name,
      source: data.source,
      category: data.category,
      queryText: data.query_text,
      externalCategoryId: data.external_category_id,
      maxAskPrice: Number(data.max_ask_price),
      excludeKeywords: data.exclude_keywords ?? [],
      isActive: data.is_active,
      lastPolledAt: data.last_polled_at,
      createdAt: data.created_at,
    },
  };
}

export async function toggleWatchlistActiveAction(
  input: z.infer<typeof toggleWatchlistSchema>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = toggleWatchlistSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Invalid toggle payload.',
    };
  }

  const auth = await requireOperatorUser();
  if (!auth.ok) return auth;

  const { error } = await auth.supabase
    .from('watchlists')
    .update({ is_active: parsed.data.isActive })
    .eq('id', parsed.data.id)
    .eq('user_id', auth.user.id)
    .eq('is_demo', false);

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath('/watchlists');
  return { ok: true };
}

export async function deleteWatchlistAction(
  input: z.infer<typeof deleteWatchlistSchema>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = deleteWatchlistSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Invalid watchlist ID.',
    };
  }

  const auth = await requireOperatorUser();
  if (!auth.ok) return auth;

  const { error } = await auth.supabase
    .from('watchlists')
    .delete()
    .eq('id', parsed.data.id)
    .eq('user_id', auth.user.id)
    .eq('is_demo', false);

  if (error) {
    return { ok: false, error: error.message };
  }

  revalidatePath('/watchlists');
  return { ok: true };
}

export async function seedStarterWatchlistsAction(): Promise<
  { ok: true; insertedCount: number } | { ok: false; error: string }
> {
  const auth = await requireOperatorUser();
  if (!auth.ok) return auth;

  const { data: existing, error: fetchErr } = await auth.supabase
    .from('watchlists')
    .select('category, external_category_id, name')
    .eq('user_id', auth.user.id)
    .eq('is_demo', false);

  if (fetchErr) {
    return { ok: false, error: fetchErr.message };
  }

  const existingKeys = new Set(
    (existing ?? []).map(
      (row) => `${row.category}::${row.external_category_id ?? row.name}`,
    ),
  );

  const missingRows = STARTER_WATCHLISTS.filter(
    (starter) =>
      !existingKeys.has(
        `${starter.category}::${starter.externalCategoryId}`,
      ),
  ).map((starter) => ({
    user_id: auth.user.id,
    name: starter.name,
    source: starter.source,
    category: starter.category,
    query_text: starter.queryText,
    external_category_id: starter.externalCategoryId,
    max_ask_price: starter.maxAskPrice,
    exclude_keywords: [],
    is_active: true,
    is_demo: false,
  }));

  if (missingRows.length === 0) {
    return { ok: true, insertedCount: 0 };
  }

  const { error: insertErr } = await auth.supabase
    .from('watchlists')
    .insert(missingRows);

  if (insertErr) {
    return { ok: false, error: insertErr.message };
  }

  revalidatePath('/watchlists');
  return { ok: true, insertedCount: missingRows.length };
}

export async function importManualCompCsvAction(
  input: z.infer<typeof importManualCsvSchema>,
): Promise<
  | {
      ok: true;
      skuKey: string;
      sampleSize: number;
      workingMedianPrice: number;
      workingP25Price: number;
      workingP75Price: number;
    }
  | { ok: false; error: string }
> {
  const parsed = importManualCsvSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Invalid manual CSV input.',
    };
  }

  const auth = await requireOperatorUser();
  if (!auth.ok) return auth;

  const rawItems = parseManualSoldCompsCsv(parsed.data.rawCsv);
  if (rawItems.length === 0) {
    return {
      ok: false,
      error:
        'No valid sold comp rows parsed. Provide lines like "Title, 320.00, 14.00, false".',
    };
  }

  const agg = filterAndAggregateSoldComps(rawItems);
  if (agg.sampleSize === 0 || agg.workingMedianPrice <= 0) {
    return {
      ok: false,
      error:
        'All rows were filtered out as junk/parts or non-positive prices.',
    };
  }

  const canonicalSkuKey = canonicalizeSkuForCompCache(parsed.data.skuKey);
  const nowMs = Date.now();
  const fetchedAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(
    nowMs + 14 * 24 * 60 * 60 * 1000,
  ).toISOString();

  const admin = createAdminClient();
  const { error: upsertErr } = await admin.from('comp_cache').upsert(
    {
      sku_key: canonicalSkuKey,
      category: parsed.data.category,
      query_used: parsed.data.queryUsed,
      sample_size: agg.sampleSize,
      non_boa_count: agg.nonBoaCount,
      working_median_price: agg.workingMedianPrice,
      working_p25_price: agg.workingP25Price,
      working_p75_price: agg.workingP75Price,
      part_out_floor_est: null,
      raw_comp_stats: {
        droppedJunkCount: agg.droppedJunkCount,
        usedBoaFallback: agg.usedBoaFallback,
        workingP20Price: agg.workingP20Price,
        workingP80Price: agg.workingP80Price,
        compIqrRatio: agg.compIqrRatio,
        boaCount: agg.boaCount,
        boaRatio: agg.boaRatio,
        importedByUserId: auth.user.id,
      },
      source_provider: 'manual_csv',
      fetched_at: fetchedAt,
      expires_at: expiresAt,
    },
    { onConflict: 'sku_key' },
  );

  if (upsertErr) {
    return { ok: false, error: upsertErr.message };
  }

  revalidatePath('/watchlists');
  return {
    ok: true,
    skuKey: canonicalSkuKey,
    sampleSize: agg.sampleSize,
    workingMedianPrice: agg.workingMedianPrice,
    workingP25Price: agg.workingP25Price,
    workingP75Price: agg.workingP75Price,
  };
}

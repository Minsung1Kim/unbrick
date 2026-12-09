'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, Sparkles, Trash2 } from 'lucide-react';
import {
  createWatchlistAction,
  deleteWatchlistAction,
  seedStarterWatchlistsAction,
  toggleWatchlistActiveAction,
  type WatchlistRecord,
} from '@/app/(app)/actions/watchlists';
import type { DeviceCategory, ListingSource } from '@/lib/types/domain';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

interface WatchlistCrudTableProps {
  watchlists: WatchlistRecord[];
  isDemoMode: boolean;
}

const CATEGORY_OPTIONS: Array<{ value: DeviceCategory; label: string }> = [
  { value: 'pc_gpu', label: 'PC / GPU' },
  { value: 'laptop', label: 'Laptop' },
  { value: 'phone_tablet', label: 'Phone / Tablet' },
  { value: 'console', label: 'Console' },
  { value: 'camera', label: 'Camera' },
  { value: 'audio', label: 'Audio' },
];

const SOURCE_OPTIONS: Array<{ value: ListingSource; label: string }> = [
  { value: 'ebay', label: 'eBay' },
  { value: 'shopgoodwill', label: 'ShopGoodwill' },
  { value: 'gsa_auctions', label: 'GSA Auctions' },
];

const DEFAULT_LEAF_CATEGORY: Record<DeviceCategory, string> = {
  pc_gpu: '27386',
  laptop: '177',
  phone_tablet: '9355',
  console: '139971',
  camera: '31388',
  audio: '14969',
};

export function WatchlistCrudTable({
  watchlists,
  isDemoMode,
}: WatchlistCrudTableProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{
    kind: 'ok' | 'error';
    text: string;
  } | null>(null);

  const [name, setName] = useState('');
  const [source, setSource] = useState<ListingSource>('ebay');
  const [category, setCategory] = useState<DeviceCategory>('laptop');
  const [queryText, setQueryText] = useState('');
  const [externalCategoryId, setExternalCategoryId] = useState('177');
  const [maxAskPrice, setMaxAskPrice] = useState('200');

  function handleCategoryChange(nextCategory: DeviceCategory) {
    setCategory(nextCategory);
    if (source === 'ebay') {
      setExternalCategoryId(DEFAULT_LEAF_CATEGORY[nextCategory]);
    }
  }

  function handleSeedStarters() {
    if (isDemoMode || isPending) return;
    setFeedback(null);
    startTransition(async () => {
      const res = await seedStarterWatchlistsAction();
      if (!res.ok) {
        setFeedback({ kind: 'error', text: res.error });
        return;
      }
      setFeedback({
        kind: 'ok',
        text:
          res.insertedCount > 0
            ? `Seeded ${res.insertedCount} starter watchlists across 6 hardware categories.`
            : 'All 6 starter category watchlists are already configured.',
      });
      router.refresh();
    });
  }

  function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    if (isDemoMode || isPending) return;
    setFeedback(null);

    startTransition(async () => {
      const res = await createWatchlistAction({
        name,
        source,
        category,
        queryText,
        externalCategoryId: externalCategoryId.trim() || null,
        maxAskPrice: Number(maxAskPrice) || 200,
      });

      if (!res.ok) {
        setFeedback({ kind: 'error', text: res.error });
        return;
      }

      setName('');
      setQueryText('');
      setFeedback({ kind: 'ok', text: `Watchlist "${res.watchlist.name}" added.` });
      router.refresh();
    });
  }

  function handleToggle(id: string, currentActive: boolean) {
    if (isDemoMode || isPending) return;
    setFeedback(null);
    startTransition(async () => {
      const res = await toggleWatchlistActiveAction({
        id,
        isActive: !currentActive,
      });
      if (!res.ok) {
        setFeedback({ kind: 'error', text: res.error });
        return;
      }
      router.refresh();
    });
  }

  function handleDelete(id: string) {
    if (isDemoMode || isPending) return;
    setFeedback(null);
    startTransition(async () => {
      const res = await deleteWatchlistAction({ id });
      if (!res.ok) {
        setFeedback({ kind: 'error', text: res.error });
        return;
      }
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      <Card className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold tracking-tight">
              Automated Sourcing Watchlists
            </h2>
            <p className="text-xs text-[#71717A]">
              Configure multi-source polling queries and leaf category IDs.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isDemoMode || isPending}
            onClick={handleSeedStarters}
          >
            <Sparkles className="h-3.5 w-3.5" />
            Seed 6-Category Starter Watchlists
          </Button>
        </div>

        {feedback && (
          <div
            className={`rounded-md border px-3 py-2 text-xs ${
              feedback.kind === 'ok'
                ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]'
                : 'border-[#FECACA] bg-[#FEF2F2] text-[#DC2626]'
            }`}
          >
            {feedback.text}
          </div>
        )}

        <form
          onSubmit={handleCreate}
          className="grid gap-3 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-3.5 sm:grid-cols-2 lg:grid-cols-6"
        >
          <div className="space-y-1 lg:col-span-2">
            <label
              htmlFor="wl-name"
              className="block text-[11px] font-medium text-[#71717A]"
            >
              Watchlist Name
            </label>
            <Input
              id="wl-name"
              placeholder="ThinkPad T14 / X1 Parts"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={isDemoMode || isPending}
              required
              className="h-8 text-xs"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="wl-source"
              className="block text-[11px] font-medium text-[#71717A]"
            >
              Source
            </label>
            <select
              id="wl-source"
              value={source}
              onChange={(e) => setSource(e.target.value as ListingSource)}
              disabled={isDemoMode || isPending}
              className="flex h-8 w-full rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-2 text-xs text-[#09090B]"
            >
              {SOURCE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="wl-category"
              className="block text-[11px] font-medium text-[#71717A]"
            >
              Category
            </label>
            <select
              id="wl-category"
              value={category}
              onChange={(e) =>
                handleCategoryChange(e.target.value as DeviceCategory)
              }
              disabled={isDemoMode || isPending}
              className="flex h-8 w-full rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-2 text-xs text-[#09090B]"
            >
              {CATEGORY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="wl-ext-cat"
              className="block text-[11px] font-medium text-[#71717A]"
            >
              Leaf Cat ID
            </label>
            <Input
              id="wl-ext-cat"
              value={externalCategoryId}
              onChange={(e) => setExternalCategoryId(e.target.value)}
              disabled={isDemoMode || isPending}
              className="h-8 font-mono text-xs tabular-nums"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="wl-max-ask"
              className="block text-[11px] font-medium text-[#71717A]"
            >
              Max Ask ($)
            </label>
            <Input
              id="wl-max-ask"
              type="number"
              min={5}
              max={10000}
              step={5}
              value={maxAskPrice}
              onChange={(e) => setMaxAskPrice(e.target.value)}
              disabled={isDemoMode || isPending}
              required
              className="h-8 font-mono text-xs tabular-nums"
            />
          </div>

          <div className="space-y-1 sm:col-span-2 lg:col-span-5">
            <label
              htmlFor="wl-query"
              className="block text-[11px] font-medium text-[#71717A]"
            >
              Query Text
            </label>
            <Input
              id="wl-query"
              placeholder='ThinkPad (T14,X1) -box -screen'
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              disabled={isDemoMode || isPending}
              required
              className="h-8 font-mono text-xs"
            />
          </div>

          <div className="flex items-end">
            <Button
              type="submit"
              size="sm"
              disabled={isDemoMode || isPending}
              className="w-full"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Rule
            </Button>
          </div>
        </form>

        {/* Table */}
        {watchlists.length === 0 ? (
          <div className="rounded-md border border-dashed border-[#E4E4E7] p-6 text-center text-xs text-[#71717A]">
            No watchlists configured yet. Click{' '}
            <span className="font-medium text-[#09090B]">
              Seed 6-Category Starter Watchlists
            </span>{' '}
            above to create default eBay condition 7000 rules.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-[#E4E4E7]">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#E4E4E7] bg-[#FAFAFA] text-[11px] font-medium uppercase tracking-wider text-[#71717A]">
                  <th className="px-3.5 py-2">Watchlist</th>
                  <th className="px-3 py-2">Source / Cat</th>
                  <th className="px-3 py-2">Query</th>
                  <th className="px-3 py-2 text-right">Max Ask</th>
                  <th className="px-3 py-2 text-center">Active</th>
                  <th className="px-3.5 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7] bg-[#FFFFFF]">
                {watchlists.map((wl) => (
                  <tr key={wl.id}>
                    <td className="px-3.5 py-2.5 font-medium text-[#09090B]">
                      {wl.name}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span className="font-mono text-[11px] uppercase">
                        {wl.source}
                      </span>{' '}
                      <span className="font-mono text-[11px] text-[#71717A]">
                        · {wl.category}
                        {wl.externalCategoryId
                          ? ` (${wl.externalCategoryId})`
                          : ''}
                      </span>
                    </td>
                    <td className="max-w-xs truncate px-3 py-2.5 font-mono text-[11px] text-[#71717A]">
                      {wl.queryText}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      ${wl.maxAskPrice.toFixed(2)}
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={wl.isActive}
                        disabled={isDemoMode || isPending}
                        onClick={() => handleToggle(wl.id, wl.isActive)}
                        className="cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Badge variant={wl.isActive ? 'pass' : 'default'}>
                          {wl.isActive ? 'Active' : 'Paused'}
                        </Badge>
                      </button>
                    </td>
                    <td className="px-3.5 py-2.5 text-right">
                      <button
                        type="button"
                        disabled={isDemoMode || isPending}
                        onClick={() => handleDelete(wl.id)}
                        aria-label={`Delete watchlist ${wl.name}`}
                        className="rounded p-1 text-[#71717A] hover:bg-[#FEF2F2] hover:text-[#DC2626] disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Play } from 'lucide-react';
import { evaluateUnitEconomics } from '@/lib/economics/engine';
import type { DealFeedRow, UserGuardrailSettings } from '@/lib/types/domain';
import type { VerticalSliceSummary } from '@/lib/pipeline/vertical-slice';
import { useGuardrailsContext } from '@/components/economics/guardrails-context';
import { SafeListingImage } from './safe-listing-image';
import {
  DealInspectorSheet,
  type EvaluatedDealRow,
} from './deal-inspector-sheet';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

interface DealsFeedClientProps {
  deals: DealFeedRow[];
  settings: UserGuardrailSettings;
  isDemoMode: boolean;
  isEbayConfigured: boolean;
}

type StatusFilter = 'all' | 'buy' | 'verify' | 'watch' | 'purchased' | 'reject';
type SortOption = 'ev_desc' | 'hourly_desc' | 'newest';

function resolveVerdict(
  row: DealFeedRow,
  passesLiveGuardrails: boolean | null,
): EvaluatedDealRow['computedVerdict'] {
  const status = row.listing.status;

  if (status === 'watching') {
    return { bucket: 'watch', label: 'WATCH', variant: 'verify' };
  }
  if (status === 'purchased') {
    return { bucket: 'purchased', label: 'PURCHASED', variant: 'pass' };
  }
  if (status === 'archived') {
    return { bucket: 'reject', label: 'ARCHIVED', variant: 'default' };
  }
  if (status === 'stage1_rejected') {
    return { bucket: 'reject', label: 'REJECT', variant: 'reject' };
  }
  if (status === 'ingested' && !row.diagnosis) {
    return { bucket: 'reject', label: 'INGESTED', variant: 'default' };
  }

  const diag = row.diagnosis;
  if (
    diag &&
    (diag.hardDisqualifiers.length > 0 || diag.repairTier !== 'tier_1_modular')
  ) {
    return { bucket: 'reject', label: 'REJECT', variant: 'reject' };
  }

  if (passesLiveGuardrails === true) {
    return { bucket: 'buy', label: 'BUY', variant: 'pass' };
  }
  if (passesLiveGuardrails === false) {
    if (
      status === 'needs_verify' ||
      (diag && diag.sellerQuestions.length > 0 && status !== 'stage2_rejected')
    ) {
      return { bucket: 'verify', label: 'VERIFY', variant: 'verify' };
    }
    return { bucket: 'reject', label: 'REJECT', variant: 'reject' };
  }

  if (status === 'buy_candidate') {
    return { bucket: 'buy', label: 'BUY', variant: 'pass' };
  }
  if (status === 'needs_verify') {
    return { bucket: 'verify', label: 'VERIFY', variant: 'verify' };
  }
  return { bucket: 'reject', label: 'REJECT', variant: 'reject' };
}

function formatMoney(value: number): string {
  const abs = Math.abs(value).toFixed(2);
  return value < 0 ? `-$${abs}` : `$${abs}`;
}

function formatSignedMoney(value: number): string {
  const abs = Math.abs(value).toFixed(2);
  return value < 0 ? `-$${abs}` : `+$${abs}`;
}

export function DealsFeedClient({
  deals,
  settings: initialSettings,
  isDemoMode,
  isEbayConfigured,
}: DealsFeedClientProps) {
  const router = useRouter();
  const guardrailsCtx = useGuardrailsContext();
  const settings = guardrailsCtx?.settings ?? initialSettings;

  const [filter, setFilter] = useState<StatusFilter>('all');
  const [sortBy, setSortBy] = useState<SortOption>('ev_desc');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [runSummary, setRunSummary] = useState<VerticalSliceSummary | null>(
    null,
  );
  const [runError, setRunError] = useState<string | null>(null);

  const evaluatedDeals = useMemo<EvaluatedDealRow[]>(() => {
    return deals.map((row) => {
      if (!row.valuation) {
        return {
          ...row,
          computedVerdict: resolveVerdict(row, null),
        };
      }

      const liveEval = evaluateUnitEconomics(
        {
          category: row.listing.category,
          askPrice: row.listing.askPrice,
          inboundShipping: row.listing.inboundShipping,
          estPartsCostTotal: row.diagnosis?.estPartsCostTotal ?? 0,
          estRepairHours: row.diagnosis?.estRepairHours ?? 1,
          workingMedianPrice: row.valuation.workingMedianPrice,
          predictedExitPrice: row.valuation.predictedExitPrice,
          pFixCalibrated: row.valuation.pFixCalibrated,
          partOutFloorEst: null,
          hardDisqualifiers: row.diagnosis?.hardDisqualifiers,
          repairTier: row.diagnosis?.repairTier,
        },
        settings,
      );

      return {
        ...row,
        valuation: {
          ...row.valuation,
          targetChannel: liveEval.targetChannel,
          estChannelFee: liveEval.estChannelFee,
          estOutboundShipping: liveEval.estOutboundShipping,
          netPayoutWorking: liveEval.netPayoutWorking,
          salvageNetFloor: liveEval.salvageNetFloor,
          totalAcquisitionCost: liveEval.totalAcquisitionCost,
          totalFixCost: liveEval.totalFixCost,
          costToMedianRatio: liveEval.costToMedianRatio,
          profitIfFixed: liveEval.profitIfFixed,
          profitIfFailed: liveEval.profitIfFailed,
          expectedProfitEv: liveEval.expectedProfitEv,
          maxSafeBid: liveEval.maxSafeBid,
          bindingConstraint: liveEval.bindingConstraint,
          bidConstraints: liveEval.bidConstraints,
          effectiveHourlyEv: liveEval.effectiveHourlyEv,
          passesAllGuardrails: liveEval.passesAllGuardrails,
          failedGuardrails: liveEval.failedGuardrails,
        },
        computedVerdict: resolveVerdict(row, liveEval.passesAllGuardrails),
      };
    });
  }, [deals, settings]);

  const counts = useMemo(() => {
    let buy = 0;
    let verify = 0;
    let watch = 0;
    let purchased = 0;
    let reject = 0;
    let positiveEv = 0;

    for (const row of evaluatedDeals) {
      const bucket = row.computedVerdict.bucket;
      if (bucket === 'buy') buy += 1;
      else if (bucket === 'verify') verify += 1;
      else if (bucket === 'watch') watch += 1;
      else if (bucket === 'purchased') purchased += 1;
      else reject += 1;

      if (row.valuation && row.valuation.expectedProfitEv > 0) {
        positiveEv += 1;
      }
    }
    return {
      all: evaluatedDeals.length,
      buy,
      verify,
      watch,
      purchased,
      reject,
      positiveEv,
    };
  }, [evaluatedDeals]);

  const filteredAndSortedDeals = useMemo(() => {
    const subset =
      filter === 'all'
        ? evaluatedDeals
        : evaluatedDeals.filter((row) => row.computedVerdict.bucket === filter);

    const copy = [...subset];
    copy.sort((a, b) => {
      if (sortBy === 'newest') {
        return (
          new Date(b.listing.ingestedAt).getTime() -
          new Date(a.listing.ingestedAt).getTime()
        );
      }
      if (sortBy === 'hourly_desc') {
        const aHourly = a.valuation?.effectiveHourlyEv ?? -Infinity;
        const bHourly = b.valuation?.effectiveHourlyEv ?? -Infinity;
        if (bHourly !== aHourly) return bHourly - aHourly;
      }
      const aEv = a.valuation?.expectedProfitEv ?? -Infinity;
      const bEv = b.valuation?.expectedProfitEv ?? -Infinity;
      if (bEv !== aEv) return bEv - aEv;
      return (
        new Date(b.listing.ingestedAt).getTime() -
        new Date(a.listing.ingestedAt).getTime()
      );
    });
    return copy;
  }, [evaluatedDeals, filter, sortBy]);

  const selectedDeal = useMemo(
    () =>
      evaluatedDeals.find((row) => row.listing.id === selectedId) ?? null,
    [evaluatedDeals, selectedId],
  );

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }

      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (event.key === 'Escape') {
        setSelectedId(null);
        return;
      }

      if (filteredAndSortedDeals.length === 0) return;

      if (event.key === 'j' || event.key === 'J') {
        event.preventDefault();
        const currentIdx = filteredAndSortedDeals.findIndex(
          (row) => row.listing.id === selectedId,
        );
        const nextIdx =
          currentIdx < 0
            ? 0
            : Math.min(currentIdx + 1, filteredAndSortedDeals.length - 1);
        setSelectedId(filteredAndSortedDeals[nextIdx].listing.id);
      } else if (event.key === 'k' || event.key === 'K') {
        event.preventDefault();
        const currentIdx = filteredAndSortedDeals.findIndex(
          (row) => row.listing.id === selectedId,
        );
        const prevIdx =
          currentIdx <= 0 ? 0 : Math.max(currentIdx - 1, 0);
        setSelectedId(filteredAndSortedDeals[prevIdx].listing.id);
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [filteredAndSortedDeals, selectedId]);

  async function handleRunSlice() {
    if (isDemoMode || isRunning) return;
    setIsRunning(true);
    setRunError(null);
    setRunSummary(null);

    try {
      const response = await fetch('/api/ingest/slice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: 8, maxSoldCompsCalls: 3 }),
      });

      const payload = (await response.json()) as
        | VerticalSliceSummary
        | { error?: string };

      if (!response.ok) {
        setRunError(
          'error' in payload && payload.error
            ? payload.error
            : 'Vertical slice run failed.',
        );
        return;
      }

      setRunSummary(payload as VerticalSliceSummary);
      router.refresh();
    } catch (error) {
      setRunError(
        error instanceof Error ? error.message : 'Network error running slice.',
      );
    } finally {
      setIsRunning(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold tracking-tight">
            Deal Feed
          </h1>
          <p className="text-[13px] text-ink-muted">
            Multimodal Stage 2 triage + live deterministic Stage 3 +EV ranking.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={isEbayConfigured ? 'pass' : 'verify'}>
            {isEbayConfigured
              ? 'eBay: Live'
              : 'eBay: Pending Key (Fixture Mode)'}
          </Badge>
          {isDemoMode && <Badge variant="verify">Read-Only Demo</Badge>}
          <Button
            type="button"
            size="sm"
            disabled={isDemoMode || isRunning}
            onClick={handleRunSlice}
            title={
              isDemoMode
                ? 'Ingestion is disabled in Read-Only Demo Mode'
                : 'Ingest and evaluate up to 8 listings'
            }
          >
            {isRunning ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            {isRunning ? 'Running Slice...' : 'Run Vertical Slice'}
          </Button>
        </div>
      </div>

      {/* 4 KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="space-y-1 p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">
            Active +EV Deals
          </div>
          <div className="font-mono text-lg font-semibold tabular-nums">
            {counts.positiveEv}
          </div>
          <div className="font-mono text-[11px] text-ink-muted tabular-nums">
            {counts.all} total listings loaded
          </div>
        </Card>

        <Card className="space-y-1 p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">
            Buy Candidates
          </div>
          <div className="font-mono text-lg font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
            {counts.buy}
          </div>
          <div className="font-mono text-[11px] text-ink-muted tabular-nums">
            Passes live guardrails
          </div>
        </Card>

        <Card className="space-y-1 p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">
            Needs Verify / Watch
          </div>
          <div className="font-mono text-lg font-semibold text-amber-600 dark:text-amber-400 tabular-nums">
            {counts.verify} · {counts.watch}
          </div>
          <div className="font-mono text-[11px] text-ink-muted tabular-nums">
            {counts.purchased} purchased
          </div>
        </Card>

        <Card className="space-y-1 p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">
            Max Cost Ratio / Min EV
          </div>
          <div className="font-mono text-lg font-semibold tabular-nums">
            {(settings.maxTotalCostRatio * 100).toFixed(0)}% · +$
            {settings.minExpectedProfitEv.toFixed(0)}
          </div>
          <div className="font-mono text-[11px] text-ink-muted tabular-nums">
            Cap ${settings.maxBuyInBudget.toFixed(0)} ·{' '}
            {settings.targetExitChannel}
          </div>
        </Card>
      </div>

      {/* Slice Run Result Banner */}
      {runError && (
        <div className="rounded-md border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {runError}
        </div>
      )}
      {runSummary && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3.5 py-2 font-mono text-xs text-emerald-800 tabular-nums dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
          Slice complete ({runSummary.sourceMode}): processed{' '}
          {runSummary.processedCount}, skipped {runSummary.skippedDuplicates}{' '}
          duplicates · {runSummary.buyCandidates} BUY · {runSummary.needsVerify}{' '}
          VERIFY · {runSummary.stage2Rejected} REJECT · SoldComps calls:{' '}
          {runSummary.soldCompsCallsUsed} · iFixit hits: {runSummary.ifixitHits}
          {runSummary.compSkippedForPreBudget > 0
            ? ` · pre-budget skipped: ${runSummary.compSkippedForPreBudget}`
            : ''}
          {runSummary.errors.length > 0
            ? ` · ${runSummary.errors.length} warning(s): ${runSummary.errors[0]}`
            : ''}
        </div>
      )}

      {/* Status Filter Pills & Sort Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { key: 'all', label: 'All', count: counts.all },
              { key: 'buy', label: 'BUY', count: counts.buy },
              { key: 'verify', label: 'VERIFY', count: counts.verify },
              { key: 'watch', label: 'Watch', count: counts.watch },
              { key: 'purchased', label: 'Purchased', count: counts.purchased },
              { key: 'reject', label: 'REJECT', count: counts.reject },
            ] as const
          ).map((pill) => {
            const active = filter === pill.key;
            return (
              <button
                key={pill.key}
                type="button"
                onClick={() => setFilter(pill.key)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                  active
                    ? 'border-zinc-900 bg-zinc-900 text-zinc-50 dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                    : 'border-border-hairline bg-surface text-ink-muted hover:text-ink-primary'
                }`}
              >
                <span>{pill.label}</span>
                <span className="font-mono text-[11px] tabular-nums opacity-80">
                  {pill.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="hidden items-center gap-2 text-[11px] text-ink-muted md:flex">
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-border-hairline bg-surface px-1 py-0.5 font-mono text-[10px] text-ink-primary">
                J
              </kbd>
              <kbd className="rounded border border-border-hairline bg-surface px-1 py-0.5 font-mono text-[10px] text-ink-primary">
                K
              </kbd>
              <span>step</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-border-hairline bg-surface px-1 py-0.5 font-mono text-[10px] text-ink-primary">
                Esc
              </kbd>
              <span>close</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-border-hairline bg-surface px-1 py-0.5 font-mono text-[10px] text-ink-primary">
                ⌘K
              </kbd>
              <span>jump</span>
            </span>
          </div>

          <div className="flex items-center gap-2">
            <label
              htmlFor="deals-sort-select"
              className="text-[11px] font-medium uppercase tracking-wider text-ink-muted"
            >
              Sort
            </label>
            <select
              id="deals-sort-select"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              className="h-8 rounded-md border border-border-hairline bg-surface px-2.5 text-xs text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]"
            >
              <option value="ev_desc">Highest +EV</option>
              <option value="hourly_desc">Highest $/hr</option>
              <option value="newest">Newest</option>
            </select>
          </div>
        </div>
      </div>

      {/* Deals Table */}
      <Card className="overflow-hidden">
        {filteredAndSortedDeals.length === 0 ? (
          <div className="p-8 text-center text-[13px] text-ink-muted">
            No listings match this filter yet. Click{' '}
            <span className="font-medium text-ink-primary">
              Run Vertical Slice
            </span>{' '}
            or press{' '}
            <kbd className="rounded border border-border-hairline bg-canvas px-1 py-0.5 font-mono text-[10px] text-ink-primary">
              ⌘K
            </kbd>{' '}
            to quick-paste a local listing.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border-hairline bg-canvas text-[11px] font-medium uppercase tracking-wider text-ink-muted">
                  <th className="px-4 py-2.5">Device &amp; Fault</th>
                  <th className="px-3 py-2.5">Source</th>
                  <th className="px-3 py-2.5 text-right">Ask / Max Bid</th>
                  <th className="px-3 py-2.5 text-right">Ratio / Fix</th>
                  <th className="px-3 py-2.5 text-right">+EV ($/hr)</th>
                  <th className="px-4 py-2.5 text-right">Verdict</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-hairline">
                {filteredAndSortedDeals.map((row) => {
                  const verdict = row.computedVerdict;
                  const isSelected = row.listing.id === selectedId;
                  const thumb = row.listing.imageUrls[0];
                  const totalAsk =
                    row.listing.askPrice + row.listing.inboundShipping;
                  const costRatio = row.valuation?.costToMedianRatio;
                  const salvageCovered =
                    row.valuation !== null &&
                    row.valuation.salvageNetFloor >= totalAsk;

                  return (
                    <tr
                      key={row.listing.id}
                      onClick={() => setSelectedId(row.listing.id)}
                      className={`cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-blue-50/70 shadow-[inset_3px_0_0_#2563EB] dark:bg-blue-950/30'
                          : 'bg-surface hover:bg-canvas'
                      }`}
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border-hairline bg-canvas">
                            <SafeListingImage
                              src={thumb}
                              alt={row.listing.title}
                              variant="thumb"
                            />
                          </div>
                          <div className="min-w-0">
                            <div className="truncate font-medium text-ink-primary">
                              {row.diagnosis?.normalizedModel ??
                                row.listing.title}
                            </div>
                            <div className="mt-0.5 truncate text-[11px] text-ink-muted">
                              {row.diagnosis?.faultSummary ?? row.listing.title}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="font-mono text-[11px] uppercase text-ink-primary">
                          {row.listing.source}
                        </div>
                        <div className="font-mono text-[10px] text-ink-muted">
                          {row.listing.category}
                        </div>
                      </td>

                      <td className="px-3 py-3 text-right whitespace-nowrap font-mono tabular-nums">
                        <div className="inline-flex items-center justify-end gap-1.5 font-medium text-ink-primary">
                          {row.valuation && (
                            <span
                              title={
                                salvageCovered
                                  ? `Salvage floor ${formatMoney(row.valuation.salvageNetFloor)} covers acquisition`
                                  : `Salvage floor ${formatMoney(row.valuation.salvageNetFloor)} below acquisition`
                              }
                              className={`h-1.5 w-1.5 rounded-full ${
                                salvageCovered
                                  ? 'bg-emerald-500'
                                  : 'bg-amber-500'
                              }`}
                            />
                          )}
                          <span>{formatMoney(totalAsk)}</span>
                        </div>
                        <div className="text-[10px] text-ink-muted">
                          {row.valuation
                            ? `Max ${formatMoney(row.valuation.maxSafeBid)}`
                            : `Ask ${formatMoney(row.listing.askPrice)}`}
                        </div>
                      </td>

                      <td className="px-3 py-3 text-right whitespace-nowrap font-mono tabular-nums">
                        {row.valuation ? (
                          <div className="inline-flex flex-col items-end gap-1">
                            <div className="flex items-center gap-1.5 text-[11px]">
                              <span
                                className={
                                  costRatio !== undefined &&
                                  Number.isFinite(costRatio) &&
                                  costRatio <= settings.maxTotalCostRatio
                                    ? 'font-medium text-ink-primary'
                                    : 'font-medium text-amber-600 dark:text-amber-400'
                                }
                              >
                                {costRatio !== undefined &&
                                Number.isFinite(costRatio)
                                  ? `${Math.round(costRatio * 100)}%`
                                  : '—'}
                              </span>
                              <span className="text-ink-muted">·</span>
                              <span className="text-ink-muted">
                                {Math.round(row.valuation.pFixCalibrated * 100)}%
                              </span>
                            </div>
                            <div className="h-1 w-14 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                              <div
                                className={`h-full rounded-full ${
                                  costRatio !== undefined &&
                                  costRatio <= settings.maxTotalCostRatio
                                    ? 'bg-emerald-500'
                                    : 'bg-amber-500'
                                }`}
                                style={{
                                  width: `${Math.min(
                                    100,
                                    Math.max(
                                      6,
                                      Math.round((costRatio ?? 0) * 100),
                                    ),
                                  )}%`,
                                }}
                              />
                            </div>
                          </div>
                        ) : (
                          <span className="text-ink-muted">—</span>
                        )}
                      </td>

                      <td className="px-3 py-3 text-right whitespace-nowrap font-mono tabular-nums">
                        {row.valuation ? (
                          <div>
                            <div
                              className={`font-semibold ${
                                row.valuation.expectedProfitEv >=
                                settings.minExpectedProfitEv
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : row.valuation.expectedProfitEv < 0
                                    ? 'text-red-600 dark:text-red-400'
                                    : 'text-ink-primary'
                              }`}
                            >
                              {formatSignedMoney(
                                row.valuation.expectedProfitEv,
                              )}
                            </div>
                            <div className="text-[10px] text-ink-muted">
                              {formatMoney(row.valuation.effectiveHourlyEv)}/hr
                            </div>
                          </div>
                        ) : (
                          <span className="text-ink-muted">—</span>
                        )}
                      </td>

                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <Badge variant={verdict.variant}>{verdict.label}</Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <DealInspectorSheet
        deal={selectedDeal}
        isDemoMode={isDemoMode}
        onClose={() => setSelectedId(null)}
      />
    </div>
  );
}

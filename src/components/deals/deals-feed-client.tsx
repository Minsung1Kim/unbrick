'use client';

/* eslint-disable @next/next/no-img-element */

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Cpu, Loader2, Play } from 'lucide-react';
import { evaluateUnitEconomics } from '@/lib/economics/engine';
import type { DealFeedRow, UserGuardrailSettings } from '@/lib/types/domain';
import type { VerticalSliceSummary } from '@/lib/pipeline/vertical-slice';
import { useGuardrailsContext } from '@/components/economics/guardrails-context';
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
          profitIfFixed: liveEval.profitIfFixed,
          profitIfFailed: liveEval.profitIfFailed,
          expectedProfitEv: liveEval.expectedProfitEv,
          maxSafeBid: liveEval.maxSafeBid,
          bindingConstraint: liveEval.bindingConstraint,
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
            Multimodal Stage 2 triage + live deterministic Stage 3 +EV ranking ·
            Press <kbd className="font-mono text-[11px]">J</kbd>/
            <kbd className="font-mono text-[11px]">K</kbd> to inspect rows.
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
          <div className="font-mono text-lg font-semibold text-[#059669] tabular-nums">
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
          <div className="font-mono text-lg font-semibold text-[#D97706] tabular-nums">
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
        <div className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2 text-xs text-[#DC2626]">
          {runError}
        </div>
      )}
      {runSummary && (
        <div className="rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2 text-xs text-[#065F46] font-mono tabular-nums">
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
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? 'border-[#18181B] bg-[#18181B] text-[#FAFAFA]'
                    : 'border-[#E4E4E7] bg-[#FFFFFF] text-[#71717A] hover:text-[#09090B]'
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

        <div className="flex items-center gap-2">
          <label
            htmlFor="deals-sort-select"
            className="text-[11px] font-medium uppercase tracking-wider text-[#71717A]"
          >
            Sort
          </label>
          <select
            id="deals-sort-select"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortOption)}
            className="h-8 rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-2.5 text-xs text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]"
          >
            <option value="ev_desc">Highest +EV</option>
            <option value="hourly_desc">Highest $/hr</option>
            <option value="newest">Newest</option>
          </select>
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
            to triage and value deals.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#E4E4E7] bg-[#FAFAFA] text-[11px] font-medium uppercase tracking-wider text-[#71717A]">
                  <th className="px-4 py-2.5">Device &amp; Fault</th>
                  <th className="px-3 py-2.5">Source</th>
                  <th className="px-3 py-2.5 text-right">Ask / Max Bid</th>
                  <th className="px-3 py-2.5 text-right">Fix Prob</th>
                  <th className="px-3 py-2.5 text-right">+EV ($/hr)</th>
                  <th className="px-4 py-2.5 text-right">Verdict</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7]">
                {filteredAndSortedDeals.map((row) => {
                  const verdict = row.computedVerdict;
                  const isSelected = row.listing.id === selectedId;
                  const thumb = row.listing.imageUrls[0];
                  const totalAsk =
                    row.listing.askPrice + row.listing.inboundShipping;

                  return (
                    <tr
                      key={row.listing.id}
                      onClick={() => setSelectedId(row.listing.id)}
                      className={`cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-zinc-100/80'
                          : 'bg-[#FFFFFF] hover:bg-[#FAFAFA]'
                      }`}
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md border border-[#E4E4E7] bg-[#FAFAFA]">
                            {thumb ? (
                              <img
                                src={thumb}
                                alt={row.listing.title}
                                loading="lazy"
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <Cpu className="h-4 w-4 text-[#71717A]" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="truncate font-medium text-[#09090B]">
                              {row.diagnosis?.normalizedModel ??
                                row.listing.title}
                            </div>
                            <div className="mt-0.5 truncate text-[11px] text-[#71717A]">
                              {row.diagnosis?.faultSummary ?? row.listing.title}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="font-mono text-[11px] uppercase text-[#09090B]">
                          {row.listing.source}
                        </div>
                        <div className="font-mono text-[10px] text-[#71717A]">
                          {row.listing.category}
                        </div>
                      </td>

                      <td className="px-3 py-3 text-right whitespace-nowrap font-mono tabular-nums">
                        <div className="font-medium text-[#09090B]">
                          {formatMoney(totalAsk)}
                        </div>
                        <div className="text-[10px] text-[#71717A]">
                          {row.valuation
                            ? `Max ${formatMoney(row.valuation.maxSafeBid)}`
                            : `Ask ${formatMoney(row.listing.askPrice)}`}
                        </div>
                      </td>

                      <td className="px-3 py-3 text-right whitespace-nowrap font-mono tabular-nums">
                        {row.valuation ? (
                          <span>
                            {Math.round(row.valuation.pFixCalibrated * 100)}%
                          </span>
                        ) : (
                          <span className="text-[#71717A]">—</span>
                        )}
                      </td>

                      <td className="px-3 py-3 text-right whitespace-nowrap font-mono tabular-nums">
                        {row.valuation ? (
                          <div>
                            <div
                              className={`font-semibold ${
                                row.valuation.expectedProfitEv >=
                                settings.minExpectedProfitEv
                                  ? 'text-[#059669]'
                                  : row.valuation.expectedProfitEv < 0
                                    ? 'text-[#DC2626]'
                                    : 'text-[#09090B]'
                              }`}
                            >
                              {formatSignedMoney(
                                row.valuation.expectedProfitEv,
                              )}
                            </div>
                            <div className="text-[10px] text-[#71717A]">
                              {formatMoney(row.valuation.effectiveHourlyEv)}/hr
                            </div>
                          </div>
                        ) : (
                          <span className="text-[#71717A]">—</span>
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

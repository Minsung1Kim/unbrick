'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Archive,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  ImageOff,
  Maximize2,
  ShoppingBag,
  Wrench,
  X,
} from 'lucide-react';
import { updateListingStatusAction } from '@/app/(app)/actions/deals';
import type { DealFeedRow } from '@/lib/types/domain';
import {
  formatCategoryLabel,
  formatChannelLabel,
  formatRepairTierLabel,
  formatSourceLabel,
} from '@/lib/utils/format-labels';
import { SafeListingImage } from '@/components/deals/safe-listing-image';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export interface EvaluatedDealRow extends DealFeedRow {
  computedVerdict: {
    bucket: 'buy' | 'verify' | 'watch' | 'purchased' | 'reject';
    label: 'BUY' | 'VERIFY' | 'WATCH' | 'PURCHASED' | 'ARCHIVED' | 'REJECT' | 'INGESTED';
    variant: 'pass' | 'verify' | 'reject' | 'default';
  };
}

interface DealInspectorSheetProps {
  deal: EvaluatedDealRow | null;
  isDemoMode: boolean;
  onClose: () => void;
}

const CONSTRAINT_LABELS: Record<string, string> = {
  budget: 'Buy-In Budget',
  cost_ratio: 'Max Cost Ratio',
  salvage_floor: 'Salvage Floor',
  min_ev: 'Min +EV Floor',
};

const GUARDRAIL_LABELS: Record<string, string> = {
  max_buy_in_budget: 'Over Buy-In Cap',
  max_total_cost_ratio: 'Over Cost Ratio',
  salvage_floor: 'Below Salvage Floor',
  min_expected_profit_ev: 'Below Min +EV',
  min_hourly_rate_target: 'Below Hourly Target',
  hard_disqualifier: 'Hard Disqualifier',
  unfixable_tier: 'Unfixable Tier',
};

const RED_FLAG_LABELS: Array<{
  key: keyof NonNullable<DealFeedRow['diagnosis']>['visualRedFlags'];
  label: string;
}> = [
  { key: 'missingScrews', label: 'Missing Screws' },
  { key: 'pryMarks', label: 'Pry Marks' },
  { key: 'liquidDamage', label: 'Liquid Damage' },
  { key: 'crushedFrame', label: 'Crushed Frame' },
  { key: 'priorRepairAttempt', label: 'Prior Repair Attempt' },
];

function formatMoney(value: number): string {
  const abs = Math.abs(value).toFixed(2);
  return value < 0 ? `-$${abs}` : `$${abs}`;
}

function formatSignedMoney(value: number): string {
  const abs = Math.abs(value).toFixed(2);
  return value < 0 ? `-$${abs}` : `+$${abs}`;
}

export function DealInspectorSheet({
  deal,
  isDemoMode,
  onClose,
}: DealInspectorSheetProps) {
  const router = useRouter();
  const [copiedIdx, setCopiedIdx] = useState<number | 'all' | null>(null);
  const [lightboxState, setLightboxState] = useState<{
    listingId: string;
    idx: number;
  } | null>(null);
  const [statusFeedback, setStatusFeedback] = useState<{
    kind: 'ok' | 'error';
    text: string;
  } | null>(null);
  const [isPending, startTransition] = useTransition();

  const currentListingId = deal?.listing.id ?? null;
  const lightboxIdx =
    lightboxState && lightboxState.listingId === currentListingId
      ? lightboxState.idx
      : null;

  useEffect(() => {
    if (lightboxIdx === null) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setLightboxState(null);
      }
    }
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [lightboxIdx]);

  if (!deal) return null;

  const { listing, diagnosis, valuation, computedVerdict } = deal;
  const flaggedRedFlags = diagnosis
    ? RED_FLAG_LABELS.filter((item) => diagnosis.visualRedFlags[item.key])
    : [];

  async function copyText(text: string, marker: number | 'all') {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedIdx(marker);
      window.setTimeout(() => {
        setCopiedIdx((prev) => (prev === marker ? null : prev));
      }, 1500);
    } catch {
      // Clipboard unavailable in restricted browser context.
    }
  }

  function handleLifecycle(nextStatus: 'watching' | 'purchased' | 'archived') {
    if (isDemoMode || isPending) return;
    setStatusFeedback(null);

    startTransition(async () => {
      const res = await updateListingStatusAction({
        listingId: listing.id,
        nextStatus,
      });

      if (!res.ok) {
        setStatusFeedback({ kind: 'error', text: res.error });
        return;
      }

      setStatusFeedback({
        kind: 'ok',
        text:
          nextStatus === 'purchased'
            ? 'Marked purchased & initialized Repair Bench record.'
            : `Updated deal status to ${nextStatus}.`,
      });
      router.refresh();
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-zinc-950/25 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="deal-inspector-title"
        className="relative z-10 flex h-full w-full max-w-[500px] flex-col border-l border-border-hairline bg-surface text-ink-primary shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-border-hairline px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={computedVerdict.variant}>
                {computedVerdict.label}
              </Badge>
              <span className="text-[11px] font-medium text-ink-muted">
                {formatCategoryLabel(listing.category)} ·{' '}
                {formatSourceLabel(listing.source)}
              </span>
              {diagnosis && (
                <span className="rounded border border-border-hairline bg-canvas px-1.5 py-0.5 text-[10px] font-medium text-ink-muted">
                  {formatRepairTierLabel(diagnosis.repairTier)}
                </span>
              )}
            </div>
            <h2
              id="deal-inspector-title"
              className="mt-1.5 text-sm font-semibold leading-snug tracking-tight"
            >
              {diagnosis?.normalizedModel ?? listing.title}
            </h2>
            <p className="mt-0.5 line-clamp-2 text-xs text-ink-muted">
              {diagnosis?.faultSummary ?? listing.title}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-md p-1 text-ink-muted transition-colors hover:bg-zinc-100 hover:text-ink-primary dark:hover:bg-zinc-800"
            aria-label="Close deal inspector"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body — 4 Structured Blocks */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {/* Block 1: Photos + Visual Red Flags + Hard Disqualifiers */}
          <section className="space-y-3 rounded-lg border border-border-hairline bg-canvas p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                1 · Photos &amp; Visual Triage
              </span>
              {listing.sourceUrl.includes('unbrick.local') ? (
                <span className="inline-flex items-center rounded border border-border-hairline bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-muted">
                  Local Quick-Paste Entry
                </span>
              ) : (
                <a
                  href={listing.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#2563EB] hover:underline dark:text-blue-400"
                >
                  {listing.sourceUrl.includes('/sch/i.html')
                    ? 'Search Similar on eBay'
                    : listing.sourceUrl.includes('shopgoodwill.com/categories')
                      ? 'Browse ShopGoodwill'
                      : listing.sourceUrl.includes('gsaauctions.gov/auctions/home')
                        ? 'Browse GSA Auctions'
                        : 'Source Listing'}
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>

            {listing.imageUrls.length > 0 ? (
              <div className="grid grid-cols-3 gap-2">
                {listing.imageUrls.slice(0, 3).map((url, idx) => (
                  <button
                    key={url}
                    type="button"
                    onClick={() =>
                      setLightboxState({ listingId: listing.id, idx })
                    }
                    aria-label={`Zoom photo ${idx + 1}`}
                    className="group relative aspect-square cursor-zoom-in overflow-hidden rounded-md border border-border-hairline bg-surface"
                  >
                    <SafeListingImage
                      src={url}
                      alt={`${listing.title} photo ${idx + 1}`}
                      variant="gallery"
                    />
                    <span className="pointer-events-none absolute right-1 bottom-1 rounded bg-zinc-950/65 p-1 text-white opacity-0 transition-opacity group-hover:opacity-100">
                      <Maximize2 className="h-3 w-3" />
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="flex items-center gap-2 rounded-md border border-dashed border-border-hairline bg-surface px-3 py-2.5 text-xs text-ink-muted">
                <ImageOff className="h-4 w-4 shrink-0" />
                <span>No marketplace photos attached (text triage mode)</span>
              </div>
            )}

            <div className="space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {flaggedRedFlags.length > 0 ? (
                  flaggedRedFlags.map((flag) => (
                    <span
                      key={flag.key}
                      className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300"
                    >
                      <AlertTriangle className="h-3 w-3" />
                      {flag.label}
                    </span>
                  ))
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" />
                    No visual red flags detected
                  </span>
                )}
              </div>

              {diagnosis && diagnosis.hardDisqualifiers.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {diagnosis.hardDisqualifiers.map((item) => (
                    <span
                      key={item}
                      className="inline-flex items-center rounded-md border border-red-200 bg-red-50 px-2 py-0.5 font-mono text-[11px] font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
                    >
                      DISQUALIFIER: {item}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Block 2: Two-Branch +EV, StockX Range & Mercury Waterfall */}
          <section className="space-y-3.5 rounded-lg border border-border-hairline bg-surface p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                2 · Two-Branch Unit Economics
              </span>
              {valuation ? (
                <Badge variant={valuation.passesAllGuardrails ? 'pass' : 'reject'}>
                  {valuation.passesAllGuardrails ? 'Guardrails Pass' : 'Blocked'}
                </Badge>
              ) : (
                <Badge variant="default">No Valuation</Badge>
              )}
            </div>

            {valuation ? (
              <>
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-md border border-border-hairline bg-canvas p-2.5">
                    <div className="text-[10px] uppercase tracking-wider text-ink-muted">
                      Expected +EV
                    </div>
                    <div
                      className={`mt-0.5 font-mono text-sm font-semibold tabular-nums ${
                        valuation.expectedProfitEv >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {formatSignedMoney(valuation.expectedProfitEv)}
                    </div>
                    <div className="font-mono text-[10px] text-ink-muted tabular-nums">
                      {formatMoney(valuation.effectiveHourlyEv)}/hr
                    </div>
                  </div>

                  <div className="rounded-md border border-border-hairline bg-canvas p-2.5">
                    <div className="text-[10px] uppercase tracking-wider text-ink-muted">
                      Max Safe Bid
                    </div>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums">
                      {formatMoney(valuation.maxSafeBid)}
                    </div>
                    <div className="truncate font-mono text-[10px] text-ink-muted">
                      {CONSTRAINT_LABELS[valuation.bindingConstraint] ??
                        valuation.bindingConstraint}
                    </div>
                  </div>

                  <div className="rounded-md border border-border-hairline bg-canvas p-2.5">
                    <div className="text-[10px] uppercase tracking-wider text-ink-muted">
                      Ask + Ship
                    </div>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums">
                      {formatMoney(
                        listing.askPrice + listing.inboundShipping,
                      )}
                    </div>
                    <div className="font-mono text-[10px] text-ink-muted tabular-nums">
                      {formatMoney(listing.askPrice)} +{' '}
                      {formatMoney(listing.inboundShipping)}
                    </div>
                  </div>
                </div>

                {/* StockX-style Market Price Range Bar */}
                {(() => {
                  const askTotal = listing.askPrice + listing.inboundShipping;
                  const p20 =
                    valuation.predictedExitP20 ??
                    valuation.workingMedianPrice * 0.85;
                  const p80 =
                    valuation.predictedExitP80 ??
                    valuation.workingMedianPrice * 1.15;
                  const med = valuation.workingMedianPrice;
                  const maxScale = Math.max(
                    p80,
                    valuation.predictedExitPrice,
                    med,
                    askTotal,
                    valuation.maxSafeBid,
                    1,
                  ) * 1.08;
                  const toPct = (v: number) =>
                    Math.min(100, Math.max(0, (Math.max(0, v) / maxScale) * 100));
                  const bandLeft = toPct(Math.min(p20, p80));
                  const bandWidth = Math.max(2, toPct(Math.max(p20, p80)) - bandLeft);

                  return (
                    <div className="space-y-2 rounded-md border border-border-hairline bg-canvas p-2.5">
                      <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-ink-muted">
                        <span>Market Range vs Bid</span>
                        <span className="font-mono tabular-nums">
                          Med {formatMoney(med)}
                        </span>
                      </div>
                      <div className="relative h-4 flex items-center">
                        <div className="h-2 w-full rounded-full bg-zinc-200 dark:bg-zinc-800" />
                        <div
                          className="absolute h-2 rounded-sm border-x border-blue-500/70 bg-blue-500/25 dark:border-blue-400/70 dark:bg-blue-400/25"
                          style={{
                            left: `${bandLeft}%`,
                            width: `${bandWidth}%`,
                          }}
                          title={`Comp P20–P80: ${formatMoney(p20)}–${formatMoney(p80)}`}
                        />
                        <div
                          className="absolute h-3.5 w-0.5 bg-blue-600 dark:bg-blue-400"
                          style={{ left: `${toPct(med)}%` }}
                          title={`Working Median: ${formatMoney(med)}`}
                        />
                        <div
                          className="absolute h-3.5 w-0.5 bg-emerald-600 dark:bg-emerald-400"
                          style={{ left: `${toPct(valuation.maxSafeBid)}%` }}
                          title={`Max Safe Bid: ${formatMoney(valuation.maxSafeBid)}`}
                        />
                        <div
                          className={`absolute h-2.5 w-2.5 -translate-x-1/2 rounded-full border border-surface ${
                            askTotal <= valuation.maxSafeBid
                              ? 'bg-zinc-900 dark:bg-zinc-100'
                              : 'bg-amber-500'
                          }`}
                          style={{ left: `${toPct(askTotal)}%` }}
                          title={`Ask + Ship: ${formatMoney(askTotal)}`}
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-ink-muted tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <span className="h-2 w-2 rounded-full bg-zinc-900 dark:bg-zinc-100" />
                          Ask {formatMoney(askTotal)}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="h-2.5 w-0.5 bg-emerald-600 dark:bg-emerald-400" />
                          Cap {formatMoney(valuation.maxSafeBid)}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="h-2 w-3 rounded-xs bg-blue-500/35" />
                          P20–P80 {formatMoney(p20)}–{formatMoney(p80)}
                        </span>
                      </div>
                    </div>
                  );
                })()}

                {/* Mercury/Stripe Gross -> Fee -> Net Payout Waterfall */}
                <div className="space-y-1.5 rounded-md border border-border-hairline bg-canvas p-2.5 text-xs">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    Exit Waterfall (
                    {formatChannelLabel(valuation.targetChannel ?? 'ebay')})
                  </div>
                  <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                    <span className="text-ink-muted">Predicted Exit</span>
                    <span className="text-ink-primary">
                      {formatMoney(valuation.predictedExitPrice)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                    <span className="text-ink-muted">Channel Fee</span>
                    <span className="text-red-600 dark:text-red-400">
                      -{formatMoney(valuation.estChannelFee ?? 0)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                    <span className="text-ink-muted">Outbound Shipping</span>
                    <span className="text-red-600 dark:text-red-400">
                      -{formatMoney(valuation.estOutboundShipping ?? 0)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between border-t border-border-hairline pt-1 font-mono text-[11px] font-medium tabular-nums">
                    <span className="text-ink-primary">Net Working Payout</span>
                    <span className="text-ink-primary">
                      {formatMoney(valuation.netPayoutWorking ?? 0)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                    <span className="text-ink-muted">Total Fix Cost (Acq + Parts)</span>
                    <span className="text-red-600 dark:text-red-400">
                      -{formatMoney(valuation.totalFixCost ?? 0)}
                    </span>
                  </div>
                </div>

                {/* Two-Branch Profit Split */}
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-md border border-border-hairline px-2.5 py-2">
                    <div className="text-[10px] uppercase tracking-wider text-ink-muted">
                      If Fixed ({Math.round(valuation.pFixCalibrated * 100)}%)
                    </div>
                    <div className="mt-0.5 font-mono font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                      {valuation.profitIfFixed !== undefined
                        ? formatSignedMoney(valuation.profitIfFixed)
                        : '—'}
                    </div>
                    <div className="font-mono text-[10px] text-ink-muted tabular-nums">
                      Cost ratio:{' '}
                      {valuation.costToMedianRatio !== undefined &&
                      Number.isFinite(valuation.costToMedianRatio)
                        ? `${Math.round(valuation.costToMedianRatio * 100)}%`
                        : '—'}
                    </div>
                  </div>

                  <div className="rounded-md border border-border-hairline px-2.5 py-2">
                    <div className="text-[10px] uppercase tracking-wider text-ink-muted">
                      If Failed (
                      {Math.round((1 - valuation.pFixCalibrated) * 100)}%)
                    </div>
                    <div className="mt-0.5 font-mono font-semibold text-red-600 dark:text-red-400 tabular-nums">
                      {valuation.profitIfFailed !== undefined
                        ? formatSignedMoney(valuation.profitIfFailed)
                        : '—'}
                    </div>
                    <div className="font-mono text-[10px] text-ink-muted tabular-nums">
                      Salvage Floor {formatMoney(valuation.salvageNetFloor)}
                    </div>
                  </div>
                </div>

                {/* 4-Guardrail Cap BarList */}
                {valuation.bidConstraints && (
                  <div className="space-y-2 rounded-md border border-border-hairline bg-canvas p-2.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                      4-Guardrail Bid Caps
                    </div>
                    {(() => {
                      const rows: Array<{
                        key: 'budget' | 'cost_ratio' | 'salvage_floor' | 'min_ev';
                        label: string;
                        cap: number;
                      }> = [
                        {
                          key: 'budget',
                          label: 'Buy-In Budget',
                          cap: valuation.bidConstraints.budget,
                        },
                        {
                          key: 'cost_ratio',
                          label: 'Max Cost Ratio',
                          cap: valuation.bidConstraints.costRatio,
                        },
                        {
                          key: 'salvage_floor',
                          label: 'Salvage Floor',
                          cap: valuation.bidConstraints.salvageFloor,
                        },
                        {
                          key: 'min_ev',
                          label: 'Min +EV Floor',
                          cap: valuation.bidConstraints.minEv,
                        },
                      ];
                      const finiteCaps = rows
                        .map((r) => r.cap)
                        .filter((v) => Number.isFinite(v) && v > 0);
                      const maxBar = Math.max(...finiteCaps, 1);

                      return (
                        <div className="space-y-1.5">
                          {rows.map((item) => {
                            const isBinding =
                              item.key === valuation.bindingConstraint;
                            const isFiniteCap = Number.isFinite(item.cap);
                            const widthPct = isFiniteCap
                              ? Math.min(
                                  100,
                                  Math.max(4, (Math.max(0, item.cap) / maxBar) * 100),
                                )
                              : 100;
                            return (
                              <div key={item.key} className="space-y-0.5">
                                <div className="flex items-center justify-between text-[11px]">
                                  <span className="flex items-center gap-1.5 text-ink-primary">
                                    <span>{item.label}</span>
                                    {isBinding && (
                                      <span className="rounded bg-blue-100 px-1 py-0.2 font-mono text-[9px] font-semibold text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                                        BINDING
                                      </span>
                                    )}
                                  </span>
                                  <span className="font-mono text-ink-primary tabular-nums">
                                    {isFiniteCap
                                      ? formatMoney(item.cap)
                                      : 'Off'}
                                  </span>
                                </div>
                                <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                                  <div
                                    className={`h-full rounded-full ${
                                      !isFiniteCap
                                        ? 'bg-zinc-400/40'
                                        : isBinding
                                          ? 'bg-[#2563EB]'
                                          : 'bg-zinc-400 dark:bg-zinc-600'
                                    }`}
                                    style={{ width: `${widthPct}%` }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })()}
                  </div>
                )}

                {valuation.failedGuardrails.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 border-t border-border-hairline pt-2">
                    {valuation.failedGuardrails.map((flag) => (
                      <span
                        key={flag}
                        className="rounded border border-red-200 bg-red-50 px-2 py-0.5 font-mono text-[10px] text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
                      >
                        {GUARDRAIL_LABELS[flag] ?? flag}
                      </span>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <p className="text-xs text-ink-muted">
                Skipped SoldComps &amp; Stage 3 valuation (Stage 2 rejected or
                awaiting comp quota).
              </p>
            )}
          </section>

          {/* Block 3: Required Tools Before You Buy (iFixit Attribution) */}
          <section className="space-y-3 rounded-lg border border-border-hairline bg-surface p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                3 · Required Tools Before You Buy
              </span>
              {diagnosis?.ifixitGuide && (
                <span className="font-mono text-[10px] text-ink-muted">
                  {diagnosis.ifixitGuide.difficulty}
                </span>
              )}
            </div>

            {diagnosis?.ifixitGuide ? (
              <>
                <div className="text-xs font-medium text-ink-primary">
                  {diagnosis.ifixitGuide.title}
                </div>

                {diagnosis.ifixitGuide.tools.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {diagnosis.ifixitGuide.tools.map((tool) => (
                      <a
                        key={`${tool.text}-${tool.url}`}
                        href={tool.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-md border border-border-hairline bg-canvas px-2.5 py-1 text-xs text-ink-primary transition-colors hover:border-[#2563EB] hover:text-[#2563EB] dark:hover:text-blue-400"
                      >
                        <Wrench className="h-3 w-3 text-ink-muted" />
                        <span>{tool.text}</span>
                        <ExternalLink className="h-3 w-3 text-ink-muted" />
                      </a>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-ink-muted">
                    Standard electronics toolkit (no specialty tools listed).
                  </p>
                )}

                <a
                  href={diagnosis.ifixitGuide.guideUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2563EB] hover:underline dark:text-blue-400"
                >
                  Open full iFixit photo guide
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </>
            ) : (
              <p className="text-xs text-ink-muted">
                No cached iFixit guide linked for this listing.
              </p>
            )}
          </section>

          {/* Block 4: Copyable Pre-Buy Seller Questions */}
          <section className="space-y-3 rounded-lg border border-border-hairline bg-surface p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                4 · Pre-Buy Seller Questions
              </span>
              {diagnosis && diagnosis.sellerQuestions.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    copyText(diagnosis.sellerQuestions.join('\n'), 'all')
                  }
                  className="inline-flex cursor-pointer items-center gap-1 rounded border border-border-hairline bg-canvas px-2 py-0.5 text-[11px] font-medium text-ink-primary hover:bg-zinc-100 dark:hover:bg-zinc-800"
                >
                  {copiedIdx === 'all' ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                      Copied All
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      Copy All
                    </>
                  )}
                </button>
              )}
            </div>

            {diagnosis && diagnosis.sellerQuestions.length > 0 ? (
              <ul className="space-y-2">
                {diagnosis.sellerQuestions.map((question, idx) => (
                  <li
                    key={question}
                    className="flex items-start justify-between gap-2 rounded-md border border-border-hairline bg-canvas p-2.5 text-xs text-ink-primary"
                  >
                    <span className="leading-relaxed">{question}</span>
                    <button
                      type="button"
                      onClick={() => copyText(question, idx)}
                      className="shrink-0 cursor-pointer rounded p-1 text-ink-muted transition-colors hover:bg-zinc-200 hover:text-ink-primary dark:hover:bg-zinc-800"
                      aria-label={`Copy seller question ${idx + 1}`}
                    >
                      {copiedIdx === idx ? (
                        <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-ink-muted">
                No seller verification questions generated.
              </p>
            )}
          </section>
        </div>

        {/* Footer: Lifecycle Actions */}
        <div className="space-y-2 border-t border-border-hairline bg-canvas px-5 py-3">
          {statusFeedback && (
            <div
              className={`rounded-md border px-3 py-1.5 text-xs ${
                statusFeedback.kind === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                  : 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300'
              }`}
            >
              {statusFeedback.text}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isDemoMode || isPending}
              onClick={() => handleLifecycle('archived')}
              title={
                isDemoMode
                  ? 'Read-only in Recruiter Demo Mode'
                  : 'Archive / dismiss listing'
              }
            >
              <Archive className="h-3.5 w-3.5" />
              Dismiss
            </Button>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isDemoMode || isPending}
                onClick={() => handleLifecycle('watching')}
              >
                <Bookmark className="h-3.5 w-3.5" />
                Watch
              </Button>

              <Button
                type="button"
                size="sm"
                disabled={isDemoMode || isPending}
                onClick={() => handleLifecycle('purchased')}
              >
                <ShoppingBag className="h-3.5 w-3.5" />
                Mark Purchased
              </Button>
            </div>
          </div>
        </div>
      </aside>

      {/* Photo Zoom Lightbox Modal */}
      {lightboxIdx !== null && listing.imageUrls[lightboxIdx] && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-zinc-950/85 p-4 backdrop-blur-xs"
          onClick={() => setLightboxState(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Listing photo preview"
        >
          <div
            className="relative flex max-h-[90vh] max-w-3xl flex-col items-center gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex w-full items-center justify-between text-xs text-zinc-300">
              <span className="font-mono">
                Photo {lightboxIdx + 1} of {Math.min(3, listing.imageUrls.length)}
              </span>
              <button
                type="button"
                onClick={() => setLightboxState(null)}
                aria-label="Close photo preview"
                className="rounded-md bg-zinc-900/80 p-1.5 text-zinc-200 hover:bg-zinc-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="relative overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950">
              <SafeListingImage
                src={listing.imageUrls[lightboxIdx]}
                alt={`${listing.title} enlarged photo ${lightboxIdx + 1}`}
                variant="gallery"
                className="max-h-[76vh] w-auto max-w-full object-contain"
              />
            </div>

            {Math.min(3, listing.imageUrls.length) > 1 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const count = Math.min(3, listing.imageUrls.length);
                    setLightboxState({
                      listingId: listing.id,
                      idx: (lightboxIdx - 1 + count) % count,
                    });
                  }}
                  aria-label="Previous photo"
                  className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Prev
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const count = Math.min(3, listing.imageUrls.length);
                    setLightboxState({
                      listingId: listing.id,
                      idx: (lightboxIdx + 1) % count,
                    });
                  }}
                  aria-label="Next photo"
                  className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800"
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

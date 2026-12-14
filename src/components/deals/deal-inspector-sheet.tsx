'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Archive,
  Bookmark,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  ImageOff,
  ShoppingBag,
  Wrench,
  X,
} from 'lucide-react';
import { updateListingStatusAction } from '@/app/(app)/actions/deals';
import type { DealFeedRow } from '@/lib/types/domain';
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
  const [statusFeedback, setStatusFeedback] = useState<{
    kind: 'ok' | 'error';
    text: string;
  } | null>(null);
  const [isPending, startTransition] = useTransition();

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
        className="relative z-10 flex h-full w-full max-w-[480px] flex-col border-l border-[#E4E4E7] bg-[#FFFFFF] text-[#09090B] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[#E4E4E7] px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={computedVerdict.variant}>
                {computedVerdict.label}
              </Badge>
              <span className="font-mono text-[11px] uppercase text-[#71717A]">
                {listing.category} · {listing.source}
              </span>
              {diagnosis && (
                <span className="rounded border border-[#E4E4E7] bg-[#FAFAFA] px-1.5 py-0.5 font-mono text-[10px] text-[#71717A]">
                  {diagnosis.repairTier}
                </span>
              )}
            </div>
            <h2
              id="deal-inspector-title"
              className="mt-1.5 text-sm font-semibold leading-snug tracking-tight"
            >
              {diagnosis?.normalizedModel ?? listing.title}
            </h2>
            <p className="mt-0.5 line-clamp-2 text-xs text-[#71717A]">
              {diagnosis?.faultSummary ?? listing.title}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-md p-1 text-[#71717A] transition-colors hover:bg-zinc-100 hover:text-[#09090B]"
            aria-label="Close deal inspector"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body — 4 Structured Blocks */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {/* Block 1: Photos + Visual Red Flags + Hard Disqualifiers */}
          <section className="space-y-3 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#71717A]">
                1 · Photos &amp; Visual Triage
              </span>
              {listing.sourceUrl.includes('unbrick.local') ? (
                <span className="inline-flex items-center rounded border border-[#E4E4E7] bg-[#FFFFFF] px-2 py-0.5 text-[11px] font-medium text-[#71717A]">
                  Local Quick-Paste Entry
                </span>
              ) : (
                <a
                  href={listing.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#2563EB] hover:underline"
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
                  <div
                    key={url}
                    className="aspect-square overflow-hidden rounded-md border border-[#E4E4E7] bg-[#FFFFFF]"
                  >
                    <SafeListingImage
                      src={url}
                      alt={`${listing.title} photo ${idx + 1}`}
                      variant="gallery"
                    />
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex items-center gap-2 rounded-md border border-dashed border-[#E4E4E7] bg-[#FFFFFF] px-3 py-2.5 text-xs text-[#71717A]">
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
                      className="inline-flex items-center gap-1 rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-2 py-0.5 text-[11px] font-medium text-[#D97706]"
                    >
                      <AlertTriangle className="h-3 w-3" />
                      {flag.label}
                    </span>
                  ))
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-medium text-[#059669]">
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
                      className="inline-flex items-center rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2 py-0.5 font-mono text-[11px] font-medium text-[#DC2626]"
                    >
                      DISQUALIFIER: {item}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Block 2: Two-Branch +EV & Guardrail Breakdown */}
          <section className="space-y-3 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#71717A]">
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
                  <div className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-2">
                    <div className="text-[10px] uppercase tracking-wider text-[#71717A]">
                      Expected +EV
                    </div>
                    <div
                      className={`mt-0.5 font-mono text-sm font-semibold tabular-nums ${
                        valuation.expectedProfitEv >= 0
                          ? 'text-[#059669]'
                          : 'text-[#DC2626]'
                      }`}
                    >
                      {formatSignedMoney(valuation.expectedProfitEv)}
                    </div>
                    <div className="font-mono text-[10px] text-[#71717A] tabular-nums">
                      {formatMoney(valuation.effectiveHourlyEv)}/hr
                    </div>
                  </div>

                  <div className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-2">
                    <div className="text-[10px] uppercase tracking-wider text-[#71717A]">
                      Max Safe Bid
                    </div>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums">
                      {formatMoney(valuation.maxSafeBid)}
                    </div>
                    <div className="truncate font-mono text-[10px] text-[#71717A]">
                      {CONSTRAINT_LABELS[valuation.bindingConstraint] ??
                        valuation.bindingConstraint}
                    </div>
                  </div>

                  <div className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-2">
                    <div className="text-[10px] uppercase tracking-wider text-[#71717A]">
                      Ask + Ship
                    </div>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums">
                      {formatMoney(
                        listing.askPrice + listing.inboundShipping,
                      )}
                    </div>
                    <div className="font-mono text-[10px] text-[#71717A] tabular-nums">
                      {formatMoney(listing.askPrice)} +{' '}
                      {formatMoney(listing.inboundShipping)}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-md border border-[#E4E4E7] px-2.5 py-2">
                    <div className="text-[10px] uppercase tracking-wider text-[#71717A]">
                      If Fixed ({Math.round(valuation.pFixCalibrated * 100)}%)
                    </div>
                    <div className="mt-0.5 font-mono font-semibold text-[#059669] tabular-nums">
                      {valuation.profitIfFixed !== undefined
                        ? formatSignedMoney(valuation.profitIfFixed)
                        : '—'}
                    </div>
                    <div className="font-mono text-[10px] text-[#71717A] tabular-nums">
                      Exit {formatMoney(valuation.predictedExitPrice)} · Med{' '}
                      {formatMoney(valuation.workingMedianPrice)}
                    </div>
                    {valuation.predictedExitP20 !== null &&
                      valuation.predictedExitP20 !== undefined &&
                      valuation.predictedExitP80 !== null &&
                      valuation.predictedExitP80 !== undefined && (
                        <div className="font-mono text-[10px] text-[#71717A] tabular-nums">
                          P20–P80 {formatMoney(valuation.predictedExitP20)}–
                          {formatMoney(valuation.predictedExitP80)}
                        </div>
                      )}
                  </div>

                  <div className="rounded-md border border-[#E4E4E7] px-2.5 py-2">
                    <div className="text-[10px] uppercase tracking-wider text-[#71717A]">
                      If Failed (
                      {Math.round((1 - valuation.pFixCalibrated) * 100)}%)
                    </div>
                    <div className="mt-0.5 font-mono font-semibold text-[#DC2626] tabular-nums">
                      {valuation.profitIfFailed !== undefined
                        ? formatSignedMoney(valuation.profitIfFailed)
                        : '—'}
                    </div>
                    <div className="font-mono text-[10px] text-[#71717A] tabular-nums">
                      Salvage Floor {formatMoney(valuation.salvageNetFloor)}
                    </div>
                    {valuation.targetChannel && (
                      <div className="font-mono text-[10px] text-[#71717A]">
                        Channel: {valuation.targetChannel}
                      </div>
                    )}
                  </div>
                </div>

                {valuation.failedGuardrails.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 border-t border-[#E4E4E7] pt-2">
                    {valuation.failedGuardrails.map((flag) => (
                      <span
                        key={flag}
                        className="rounded bg-[#FEF2F2] px-2 py-0.5 font-mono text-[10px] text-[#DC2626]"
                      >
                        {GUARDRAIL_LABELS[flag] ?? flag}
                      </span>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <p className="text-xs text-[#71717A]">
                Skipped SoldComps &amp; Stage 3 valuation (Stage 2 rejected or
                awaiting comp quota).
              </p>
            )}
          </section>

          {/* Block 3: Required Tools Before You Buy (iFixit Attribution) */}
          <section className="space-y-3 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#71717A]">
                3 · Required Tools Before You Buy
              </span>
              {diagnosis?.ifixitGuide && (
                <span className="font-mono text-[10px] text-[#71717A]">
                  {diagnosis.ifixitGuide.difficulty}
                </span>
              )}
            </div>

            {diagnosis?.ifixitGuide ? (
              <>
                <div className="text-xs font-medium text-[#09090B]">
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
                        className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E4E7] bg-[#FAFAFA] px-2.5 py-1 text-xs text-[#09090B] transition-colors hover:border-[#2563EB] hover:text-[#2563EB]"
                      >
                        <Wrench className="h-3 w-3 text-[#71717A]" />
                        <span>{tool.text}</span>
                        <ExternalLink className="h-3 w-3 text-[#71717A]" />
                      </a>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-[#71717A]">
                    Standard electronics toolkit (no specialty tools listed).
                  </p>
                )}

                <a
                  href={diagnosis.ifixitGuide.guideUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2563EB] hover:underline"
                >
                  Open full iFixit photo guide
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </>
            ) : (
              <p className="text-xs text-[#71717A]">
                No cached iFixit guide linked for this listing.
              </p>
            )}
          </section>

          {/* Block 4: Copyable Pre-Buy Seller Questions */}
          <section className="space-y-3 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#71717A]">
                4 · Pre-Buy Seller Questions
              </span>
              {diagnosis && diagnosis.sellerQuestions.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    copyText(diagnosis.sellerQuestions.join('\n'), 'all')
                  }
                  className="inline-flex items-center gap-1 rounded border border-[#E4E4E7] bg-[#FAFAFA] px-2 py-0.5 text-[11px] font-medium text-[#09090B] hover:bg-zinc-100 cursor-pointer"
                >
                  {copiedIdx === 'all' ? (
                    <>
                      <Check className="h-3 w-3 text-[#059669]" />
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
                    className="flex items-start justify-between gap-2 rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-2.5 text-xs text-[#09090B]"
                  >
                    <span className="leading-relaxed">{question}</span>
                    <button
                      type="button"
                      onClick={() => copyText(question, idx)}
                      className="shrink-0 rounded p-1 text-[#71717A] transition-colors hover:bg-zinc-200 hover:text-[#09090B] cursor-pointer"
                      aria-label={`Copy seller question ${idx + 1}`}
                    >
                      {copiedIdx === idx ? (
                        <Check className="h-3.5 w-3.5 text-[#059669]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-[#71717A]">
                No seller verification questions generated.
              </p>
            )}
          </section>
        </div>

        {/* Footer: Lifecycle Actions */}
        <div className="border-t border-[#E4E4E7] bg-[#FAFAFA] px-5 py-3 space-y-2">
          {statusFeedback && (
            <div
              className={`rounded-md border px-3 py-1.5 text-xs ${
                statusFeedback.kind === 'ok'
                  ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]'
                  : 'border-[#FECACA] bg-[#FEF2F2] text-[#DC2626]'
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
    </div>
  );
}

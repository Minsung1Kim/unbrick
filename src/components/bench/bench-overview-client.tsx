'use client';

import { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  DollarSign,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import { EXIT_CHANNEL_OPTIONS } from '@/lib/economics/settings';
import type { RepairBenchRecord } from '@/lib/repairs/queries';
import type { ExitChannel, RepairStatus } from '@/lib/types/domain';
import {
  closeRepairAction,
  updateRepairStatusAction,
} from '@/app/(app)/actions/repairs';
import {
  formatCategoryLabel,
  formatRepairStatusLabel,
} from '@/lib/utils/format-labels';
import { ResaleCopyPanel } from '@/components/bench/resale-copy-panel';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

const PIPELINE_STATUSES: Array<{ value: RepairStatus; label: string }> = [
  { value: 'awaiting_item', label: 'Awaiting Item' },
  { value: 'awaiting_parts', label: 'Awaiting Parts' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'testing', label: 'Testing' },
  { value: 'fixed_listed', label: 'Fixed · Listed' },
  { value: 'fixed_sold', label: 'Fixed · Sold' },
  { value: 'failed_parted_out', label: 'Failed · Parted Out' },
  { value: 'abandoned', label: 'Abandoned' },
];

type BenchFilter = 'all' | 'active' | 'ready' | 'closed';

const CLOSED_STATUSES = new Set<RepairStatus>([
  'fixed_sold',
  'failed_parted_out',
  'abandoned',
]);

function statusBadgeVariant(status: RepairStatus): 'pass' | 'verify' | 'reject' | 'default' {
  if (status === 'fixed_sold' || status === 'fixed_listed') return 'pass';
  if (status === 'failed_parted_out' || status === 'abandoned') return 'reject';
  if (status === 'testing' || status === 'in_progress') return 'verify';
  return 'default';
}

export function BenchOverviewClient({
  repairs,
  isDemoMode,
}: {
  repairs: RepairBenchRecord[];
  isDemoMode: boolean;
}) {
  const router = useRouter();
  const [filter, setFilter] = useState<BenchFilter>('all');
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<string | null>(null);
  const [closingTarget, setClosingTarget] = useState<RepairBenchRecord | null>(
    null,
  );
  const [copyTarget, setCopyTarget] = useState<RepairBenchRecord | null>(null);

  // Close-out form state
  const [finalStatus, setFinalStatus] = useState<
    'fixed_sold' | 'failed_parted_out' | 'abandoned'
  >('fixed_sold');
  const [buyCost, setBuyCost] = useState('0');
  const [inboundShip, setInboundShip] = useState('0');
  const [partsCost, setPartsCost] = useState('0');
  const [repairHours, setRepairHours] = useState('1');
  const [repairSucceeded, setRepairSucceeded] = useState(true);
  const [exitChannel, setExitChannel] = useState<ExitChannel>('ebay');
  const [grossSale, setGrossSale] = useState('0');
  const [platformFees, setPlatformFees] = useState('0');
  const [outboundShip, setOutboundShip] = useState('0');
  const [notes, setNotes] = useState('');

  const filteredRepairs = useMemo(() => {
    return repairs.filter((r) => {
      if (filter === 'active') return !CLOSED_STATUSES.has(r.status);
      if (filter === 'ready') return r.status === 'testing' || r.status === 'fixed_listed';
      if (filter === 'closed') return CLOSED_STATUSES.has(r.status);
      return true;
    });
  }, [filter, repairs]);

  const counts = useMemo(() => {
    let active = 0;
    let closed = 0;
    let realizedTotal = 0;
    for (const r of repairs) {
      if (CLOSED_STATUSES.has(r.status)) {
        closed += 1;
        realizedTotal += r.realizedNetProfit;
      } else {
        active += 1;
      }
    }
    return { active, closed, realizedTotal };
  }, [repairs]);

  function openCloseModal(record: RepairBenchRecord) {
    setFeedback(null);
    setClosingTarget(record);
    setFinalStatus('fixed_sold');
    setBuyCost(
      String(record.actualBuyCost ?? record.listing.askPrice ?? 0),
    );
    setInboundShip(
      String(
        record.actualInboundShipping ?? record.listing.inboundShipping ?? 0,
      ),
    );
    setPartsCost(
      String(record.actualPartsCost ?? record.diagnosis?.estPartsCostTotal ?? 0),
    );
    setRepairHours(
      String(record.actualRepairHours ?? record.diagnosis?.estRepairHours ?? 1),
    );
    setRepairSucceeded(true);
    setExitChannel(
      record.actualExitChannel ?? record.valuation?.targetChannel ?? 'ebay',
    );
    setGrossSale(
      String(
        record.actualGrossSale ?? record.valuation?.predictedExitPrice ?? 0,
      ),
    );
    setPlatformFees(String(record.actualPlatformFees ?? 0));
    setOutboundShip(String(record.actualOutboundShipping ?? 0));
    setNotes(record.notes ?? '');
  }

  function handleStatusChange(repairId: string, nextStatus: RepairStatus) {
    if (isDemoMode) return;
    setFeedback(null);
    startTransition(async () => {
      const res = await updateRepairStatusAction({ repairId, nextStatus });
      if (!res.ok) {
        setFeedback(res.error);
        return;
      }
      router.refresh();
    });
  }

  const liveNetPreview = useMemo(() => {
    return (
      (Number(grossSale) || 0) -
      (Number(platformFees) || 0) -
      (Number(outboundShip) || 0) -
      (Number(buyCost) || 0) -
      (Number(inboundShip) || 0) -
      (Number(partsCost) || 0)
    );
  }, [
    buyCost,
    grossSale,
    inboundShip,
    outboundShip,
    partsCost,
    platformFees,
  ]);

  function handleCloseSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!closingTarget || isDemoMode) return;
    setFeedback(null);
    startTransition(async () => {
      const res = await closeRepairAction({
        repairId: closingTarget.id,
        finalStatus,
        actualBuyCost: Number(buyCost) || 0,
        actualInboundShipping: Number(inboundShip) || 0,
        actualPartsCost: Number(partsCost) || 0,
        actualRepairHours: Number(repairHours) || 0,
        repairSucceeded,
        actualExitChannel: exitChannel,
        actualGrossSale: Number(grossSale) || 0,
        actualPlatformFees: Number(platformFees) || 0,
        actualOutboundShipping: Number(outboundShip) || 0,
        notes,
      });
      if (!res.ok) {
        setFeedback(res.error);
        return;
      }
      setClosingTarget(null);
      setFeedback(
        `Closed repair logged: ${res.realizedNetProfit >= 0 ? '+' : '-'}$${Math.abs(res.realizedNetProfit).toFixed(2)} net profit. Calibration telemetry updated.`,
      );
      router.refresh();
    });
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-ink-primary">
            Repair Bench &amp; Realized Ledger
          </h1>
          <p className="text-xs text-ink-muted">
            Track purchased devices from intake through iFixit steps, resale
            copywriting, and closed-loop P&amp;L.
          </p>
        </div>

        <div className="flex items-center gap-1.5 rounded-md border border-border-hairline bg-surface p-1">
          {(
            [
              ['all', `All (${repairs.length})`],
              ['active', `Active (${counts.active})`],
              ['ready', 'Ready to List'],
              ['closed', `Closed (${counts.closed})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`cursor-pointer rounded px-2.5 py-1 text-xs font-medium transition-all duration-150 ${
                filter === key
                  ? 'bg-accent text-accent-foreground shadow-2xs'
                  : 'text-ink-muted hover:bg-muted hover:text-ink-primary'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Card className="p-4">
          <div className="text-[11px] font-medium uppercase tracking-wide text-ink-muted">
            Active on Bench
          </div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums">
            {counts.active}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-medium uppercase tracking-wide text-ink-muted">
            Closed Repairs
          </div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums">
            {counts.closed}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-medium uppercase tracking-wide text-ink-muted">
            Realized Net P&amp;L
          </div>
          <div
            className={`mt-1 font-mono text-2xl font-semibold tabular-nums ${
              counts.realizedTotal >= 0 ? 'text-emerald-700' : 'text-rose-700'
            }`}
          >
            {counts.realizedTotal >= 0 ? '+' : '-'}$
            {Math.abs(counts.realizedTotal).toFixed(2)}
          </div>
        </Card>
      </div>

      {feedback && (
        <div className="rounded-md border border-border-hairline bg-surface px-3 py-2 text-xs text-ink-primary">
          {feedback}
        </div>
      )}

      {filteredRepairs.length === 0 ? (
        <Card className="p-8 text-center">
          <Wrench className="mx-auto h-6 w-6 text-ink-muted" />
          <p className="mt-2 text-sm font-medium text-ink-primary">
            No repairs match this view yet
          </p>
          <p className="mt-1 text-xs text-ink-muted">
            Mark a candidate as Purchased from the Deal Feed to initialize a
            workbench row.
          </p>
          <Link
            href="/deals"
            className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-md border border-border-hairline bg-canvas px-3 text-xs font-medium text-ink-primary transition-colors hover:bg-muted"
          >
            Go to Deal Feed
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {filteredRepairs.map((repair) => {
            const totalSteps = repair.ifixitGuide?.steps.length ?? 0;
            const doneSteps = repair.completedStepIds.length;
            const isClosed = CLOSED_STATUSES.has(repair.status);

            return (
              <Card key={repair.id} className="flex flex-col justify-between p-4">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <Badge variant={statusBadgeVariant(repair.status)}>
                          {formatRepairStatusLabel(repair.status)}
                        </Badge>
                        <span className="text-[11px] font-medium text-ink-muted">
                          {formatCategoryLabel(repair.listing.category)}
                        </span>
                      </div>
                      <h2 className="mt-1.5 truncate text-sm font-semibold text-ink-primary">
                        {repair.diagnosis?.normalizedModel ??
                          repair.listing.title}
                      </h2>
                      <p className="line-clamp-2 text-xs text-ink-muted">
                        {repair.diagnosis?.faultSummary ?? repair.listing.title}
                      </p>
                    </div>

                    <div className="shrink-0 text-right font-mono text-xs tabular-nums">
                      <div className="text-ink-muted">Buy-in</div>
                      <div className="font-semibold text-ink-primary">
                        $
                        {(
                          (repair.actualBuyCost ?? repair.listing.askPrice) +
                          (repair.actualInboundShipping ??
                            repair.listing.inboundShipping)
                        ).toFixed(2)}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-xs text-ink-muted">
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                      <ClipboardCheck className="h-3.5 w-3.5" />
                      {totalSteps > 0
                        ? `${doneSteps}/${totalSteps} iFixit steps`
                        : 'No linked guide'}
                    </span>
                    {repair.valuation && (
                      <span className="font-mono tabular-nums">
                        Est +EV: ${repair.valuation.expectedProfitEv.toFixed(2)}
                      </span>
                    )}
                    {isClosed && (
                      <span
                        className={`font-mono font-semibold tabular-nums ${
                          repair.realizedNetProfit >= 0
                            ? 'text-emerald-700'
                            : 'text-rose-700'
                        }`}
                      >
                        Realized: {repair.realizedNetProfit >= 0 ? '+' : '-'}$
                        {Math.abs(repair.realizedNetProfit).toFixed(2)}
                      </span>
                    )}
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border-hairline pt-3">
                  <select
                    value={repair.status}
                    disabled={isDemoMode || isPending}
                    onChange={(e) =>
                      handleStatusChange(
                        repair.id,
                        e.target.value as RepairStatus,
                      )
                    }
                    aria-label="Update repair status"
                    className="h-8 rounded-md border border-border-hairline bg-canvas px-2 text-xs text-ink-primary disabled:opacity-60"
                  >
                    {PIPELINE_STATUSES.map((st) => (
                      <option key={st.value} value={st.value}>
                        {st.label}
                      </option>
                    ))}
                  </select>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setCopyTarget(repair)}
                    >
                      <Sparkles className="mr-1 h-3.5 w-3.5" />
                      Resale Copy
                    </Button>
                    {!isClosed && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={isDemoMode}
                        onClick={() => openCloseModal(repair)}
                      >
                        <DollarSign className="mr-1 h-3.5 w-3.5" />
                        Close &amp; Log P&amp;L
                      </Button>
                    )}
                    <Link
                      href={`/bench/${repair.id}`}
                      className="inline-flex h-8 items-center gap-1 rounded-md bg-accent px-3 text-xs font-medium text-accent-foreground shadow-2xs transition-all duration-150 hover:bg-accent-hover active:scale-[0.985]"
                    >
                      Workbench
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {copyTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]"
          onClick={() => setCopyTarget(null)}
        >
          <div
            className="max-h-[88vh] w-full max-w-xl overflow-y-auto rounded-lg border border-border-hairline bg-surface p-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <div className="text-sm font-semibold text-ink-primary">
                {copyTarget.diagnosis?.normalizedModel ??
                  copyTarget.listing.title}
              </div>
              <button
                type="button"
                onClick={() => setCopyTarget(null)}
                className="rounded p-1 text-ink-muted transition-colors hover:bg-muted hover:text-ink-primary"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <ResaleCopyPanel
              repairId={copyTarget.id}
              defaultChannel={
                copyTarget.actualExitChannel ??
                copyTarget.valuation?.targetChannel ??
                'ebay'
              }
              defaultSucceeded={
                copyTarget.repairSucceeded ??
                copyTarget.status !== 'failed_parted_out'
              }
              initialCopy={copyTarget.generatedResaleCopy}
              isDemoMode={isDemoMode}
            />
          </div>
        </div>
      )}

      {closingTarget && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 backdrop-blur-[2px] sm:items-center sm:p-4"
          onClick={() => setClosingTarget(null)}
        >
          <div
            className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-xl border border-border-hairline bg-surface p-5 shadow-xl sm:rounded-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border-hairline pb-3">
              <div>
                <h2 className="text-sm font-semibold text-ink-primary">
                  Close Repair &amp; Log P&amp;L
                </h2>
                <p className="text-[11px] text-ink-muted">
                  Updates realized ledger and resolves ML calibration rows.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setClosingTarget(null)}
                className="rounded p-1 text-ink-muted transition-colors hover:bg-muted hover:text-ink-primary"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCloseSubmit} className="mt-4 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium">
                    Final Status
                  </label>
                  <select
                    value={finalStatus}
                    onChange={(e) => {
                      const next = e.target.value as
                        | 'fixed_sold'
                        | 'failed_parted_out'
                        | 'abandoned';
                      setFinalStatus(next);
                      setRepairSucceeded(next === 'fixed_sold');
                    }}
                    className="h-9 w-full rounded-md border border-border-hairline bg-surface px-2 text-xs"
                  >
                    <option value="fixed_sold">Fixed &amp; Sold</option>
                    <option value="failed_parted_out">
                      Failed / Parted Out
                    </option>
                    <option value="abandoned">Abandoned</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium">
                    Actual Exit Channel
                  </label>
                  <select
                    value={exitChannel}
                    onChange={(e) =>
                      setExitChannel(e.target.value as ExitChannel)
                    }
                    className="h-9 w-full rounded-md border border-border-hairline bg-surface px-2 text-xs"
                  >
                    {EXIT_CHANNEL_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[11px] text-ink-muted">
                    Buy Cost ($)
                  </label>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    value={buyCost}
                    onChange={(e) => setBuyCost(e.target.value)}
                    className="font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-ink-muted">
                    Inbound Ship ($)
                  </label>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    value={inboundShip}
                    onChange={(e) => setInboundShip(e.target.value)}
                    className="font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-ink-muted">
                    Parts Cost ($)
                  </label>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    value={partsCost}
                    onChange={(e) => setPartsCost(e.target.value)}
                    className="font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-ink-muted">
                    Gross Sale ($)
                  </label>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    value={grossSale}
                    onChange={(e) => setGrossSale(e.target.value)}
                    className="font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-ink-muted">
                    Platform Fees ($)
                  </label>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    value={platformFees}
                    onChange={(e) => setPlatformFees(e.target.value)}
                    className="font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-ink-muted">
                    Outbound Ship ($)
                  </label>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    value={outboundShip}
                    onChange={(e) => setOutboundShip(e.target.value)}
                    className="font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[11px] text-ink-muted">
                    Actual Repair Hours
                  </label>
                  <Input
                    type="number"
                    step="0.25"
                    min="0"
                    value={repairHours}
                    onChange={(e) => setRepairHours(e.target.value)}
                    className="font-mono tabular-nums"
                  />
                </div>
                <label className="mt-5 flex items-center gap-2 text-xs text-ink-primary">
                  <input
                    type="checkbox"
                    checked={repairSucceeded}
                    onChange={(e) => setRepairSucceeded(e.target.checked)}
                    className="h-4 w-4 rounded border-border-hairline"
                  />
                  Repair Succeeded
                </label>
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-ink-muted">
                  Bench Notes
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Replaced screen panel, thermal paste refreshed, passed 30m burn-in..."
                  className="w-full rounded-md border border-border-hairline bg-canvas p-2 text-xs"
                />
              </div>

              <div className="flex items-center justify-between rounded-md border border-border-hairline bg-canvas px-3 py-2 font-mono text-xs tabular-nums">
                <span className="text-ink-muted">Realized Net Profit</span>
                <span
                  className={
                    liveNetPreview >= 0
                      ? 'font-semibold text-emerald-700'
                      : 'font-semibold text-rose-700'
                  }
                >
                  {liveNetPreview >= 0 ? '+' : '-'}$
                  {Math.abs(liveNetPreview).toFixed(2)}
                </span>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setClosingTarget(null)}
                >
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={isPending || isDemoMode}>
                  <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
                  Save &amp; Resolve Predictions
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

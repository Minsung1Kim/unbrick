'use client';

import { useEffect, useMemo, useState, useTransition } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { SlidersHorizontal, RotateCcw, X } from 'lucide-react';
import {
  evaluateUnitEconomics,
  type UnitEconomicsInput,
} from '@/lib/economics/engine';
import { EXIT_CHANNEL_OPTIONS } from '@/lib/economics/settings';
import type { ExitChannel, UserGuardrailSettings } from '@/lib/types/domain';
import { saveGuardrailSettings } from '@/app/(app)/actions/settings';
import { useGuardrailsContext } from '@/components/economics/guardrails-context';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface GuardrailsDrawerProps {
  initialSettings: UserGuardrailSettings;
  isDemoMode: boolean;
}

type BenchmarkKey = 'thinkpad' | 'rtx3080';

const BENCHMARK_DEALS: Record<
  BenchmarkKey,
  { label: string; subtitle: string; input: UnitEconomicsInput }
> = {
  thinkpad: {
    label: 'ThinkPad T14 Gen 2',
    subtitle: '$68 ask · $14 in · $42 parts · 84% pFix · 1.25h',
    input: {
      category: 'laptop',
      askPrice: 68,
      inboundShipping: 14,
      estPartsCostTotal: 42,
      estRepairHours: 1.25,
      workingMedianPrice: 320,
      predictedExitPrice: 305,
      pFixCalibrated: 0.84,
      outboundShippingOverride: 14,
      partOutFloorEst: 120.3092,
      repairTier: 'tier_1_modular',
    },
  },
  rtx3080: {
    label: 'RTX 3080 10GB',
    subtitle: '$110 ask · $14 in · $35 parts · 76% pFix · 1.50h',
    input: {
      category: 'pc_gpu',
      askPrice: 110,
      inboundShipping: 14,
      estPartsCostTotal: 35,
      estRepairHours: 1.5,
      workingMedianPrice: 410,
      predictedExitPrice: 395,
      pFixCalibrated: 0.76,
      outboundShippingOverride: 15,
      partOutFloorEst: 165.636,
      repairTier: 'tier_1_modular',
    },
  },
};

const CONSTRAINT_LABELS: Record<string, string> = {
  budget: 'Buy-In Budget',
  cost_ratio: '40% Cost Ratio',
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

function formatCurrency(value: number): string {
  const abs = Math.abs(value).toFixed(2);
  return value < 0 ? `-$${abs}` : `$${abs}`;
}

function formatSignedCurrency(value: number): string {
  const abs = Math.abs(value).toFixed(2);
  return value < 0 ? `-$${abs}` : `+$${abs}`;
}

function parseNumericInput(raw: string, fallback: number): number {
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function GuardrailsDrawer({
  initialSettings,
  isDemoMode,
}: GuardrailsDrawerProps) {
  const router = useRouter();
  const guardrailsCtx = useGuardrailsContext();
  const [open, setOpen] = useState(false);
  const [localDraft, setLocalDraft] =
    useState<UserGuardrailSettings>(initialSettings);
  const draft = guardrailsCtx?.settings ?? localDraft;
  const savedBaseline = guardrailsCtx?.savedSettings ?? initialSettings;
  const [benchmark, setBenchmark] = useState<BenchmarkKey>('thinkpad');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    function handleOpenEvent() {
      setOpen(true);
    }
    window.addEventListener('unbrick:open-guardrails', handleOpenEvent);
    return () =>
      window.removeEventListener('unbrick:open-guardrails', handleOpenEvent);
  }, []);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const preview = useMemo(
    () => evaluateUnitEconomics(BENCHMARK_DEALS[benchmark].input, draft),
    [benchmark, draft],
  );

  function updateField<K extends keyof UserGuardrailSettings>(
    key: K,
    value: UserGuardrailSettings[K],
  ) {
    setErrorMessage(null);
    setSaveMessage(null);
    const next = { ...draft, [key]: value };
    setLocalDraft(next);
    guardrailsCtx?.setLiveSettings(next);
  }

  function handleReset() {
    setErrorMessage(null);
    setSaveMessage(null);
    setLocalDraft(savedBaseline);
    guardrailsCtx?.setLiveSettings(savedBaseline);
  }

  function handleSave() {
    if (isDemoMode) return;
    setErrorMessage(null);
    setSaveMessage(null);

    startTransition(async () => {
      const result = await saveGuardrailSettings({
        maxBuyInBudget: draft.maxBuyInBudget,
        maxTotalCostRatio: draft.maxTotalCostRatio,
        minExpectedProfitEv: draft.minExpectedProfitEv,
        minHourlyRateTarget: draft.minHourlyRateTarget,
        enforceSalvageFloor: draft.enforceSalvageFloor,
        targetExitChannel: draft.targetExitChannel,
        zipCode: draft.zipCode ?? '90620',
        ebayFvfRate: draft.ebayFvfRate,
        jawaFeeRate: draft.jawaFeeRate,
        estBuyerSalesTaxRate: draft.estBuyerSalesTaxRate,
      });

      if (!result.ok) {
        setErrorMessage(result.error);
        return;
      }

      setLocalDraft(result.settings);
      guardrailsCtx?.commitSavedSettings(result.settings);
      setSaveMessage('Guardrails saved to your operator profile.');
      router.refresh();
    });
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
      >
        <SlidersHorizontal className="h-3.5 w-3.5" />
        Guardrails
      </Button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-slate-950/40 backdrop-blur-[2px]"
            onClick={() => setOpen(false)}
            aria-hidden="true"
          />

          <aside
            role="dialog"
            aria-modal="true"
            aria-labelledby="guardrails-drawer-title"
            className="relative z-10 flex h-full w-full max-w-[480px] flex-col border-l border-border-hairline bg-surface text-ink-primary shadow-2xl"
          >
            {/* Header */}
            <div className="flex items-start justify-between border-b border-border-hairline px-5 py-4">
              <div>
                <h2
                  id="guardrails-drawer-title"
                  className="text-sm font-semibold tracking-tight"
                >
                  Unit-Economics Guardrails
                </h2>
                <p className="mt-0.5 text-xs text-ink-muted">
                  Live deterministic buy-in, margin, channel, and fee thresholds.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-md p-1 text-ink-muted transition-colors hover:bg-muted hover:text-ink-primary"
                aria-label="Close guardrails drawer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
              {isDemoMode && (
                <div className="rounded-md border border-status-verify-fg/25 bg-status-verify-bg px-3 py-2 text-xs text-status-verify-fg">
                  Recruiter Demo Mode: changes preview locally and are not
                  persisted.
                </div>
              )}

              {/* Live Economics Preview */}
              <section className="rounded-lg border border-border-hairline bg-canvas p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">
                      Live Economics Preview
                    </div>
                    <div className="text-[11px] font-mono text-ink-muted tabular-nums">
                      {BENCHMARK_DEALS[benchmark].subtitle}
                    </div>
                  </div>
                  <Badge variant={preview.passesAllGuardrails ? 'pass' : 'reject'}>
                    {preview.passesAllGuardrails ? 'Passes' : 'Blocked'}
                  </Badge>
                </div>

                <div className="grid grid-cols-2 gap-1.5 rounded-md border border-border-hairline bg-surface p-1">
                  {(Object.keys(BENCHMARK_DEALS) as BenchmarkKey[]).map((key) => {
                    const active = benchmark === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setBenchmark(key)}
                        className={`rounded px-2.5 py-1 text-xs font-medium transition-all duration-150 cursor-pointer ${
                          active
                            ? 'bg-accent text-accent-foreground shadow-2xs'
                            : 'text-ink-muted hover:bg-muted hover:text-ink-primary'
                        }`}
                      >
                        {BENCHMARK_DEALS[key].label}
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-md border border-border-hairline bg-surface p-2">
                    <div className="text-[10px] uppercase tracking-wider text-ink-muted">
                      Expected EV
                    </div>
                    <div
                      className={`mt-0.5 font-mono text-sm font-semibold tabular-nums ${
                        preview.expectedProfitEv >= draft.minExpectedProfitEv
                          ? 'text-status-pass-fg'
                          : 'text-status-reject-fg'
                      }`}
                    >
                      {formatSignedCurrency(preview.expectedProfitEv)}
                    </div>
                  </div>
                  <div className="rounded-md border border-border-hairline bg-surface p-2">
                    <div className="text-[10px] uppercase tracking-wider text-ink-muted">
                      Hourly EV
                    </div>
                    <div
                      className={`mt-0.5 font-mono text-sm font-semibold tabular-nums ${
                        preview.effectiveHourlyEv >= draft.minHourlyRateTarget
                          ? 'text-ink-primary'
                          : 'text-status-reject-fg'
                      }`}
                    >
                      {formatCurrency(preview.effectiveHourlyEv)}/h
                    </div>
                  </div>
                  <div className="rounded-md border border-border-hairline bg-surface p-2">
                    <div className="text-[10px] uppercase tracking-wider text-ink-muted">
                      Max Safe Bid
                    </div>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums">
                      {formatCurrency(preview.maxSafeBid)}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 border-t border-border-hairline pt-2 text-[11px]">
                  <div>
                    <span className="text-ink-muted">Net Payout </span>
                    <span className="font-mono font-medium tabular-nums">
                      {formatCurrency(preview.netPayoutWorking)}
                    </span>
                  </div>
                  <div>
                    <span className="text-ink-muted">Fee </span>
                    <span className="font-mono font-medium tabular-nums">
                      {formatCurrency(preview.estChannelFee)}
                    </span>
                  </div>
                  <div>
                    <span className="text-ink-muted">Salvage </span>
                    <span className="font-mono font-medium tabular-nums">
                      {formatCurrency(preview.salvageNetFloor)}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                  <span className="text-ink-muted">
                    Binding:{' '}
                    <span className="font-mono font-medium text-ink-primary">
                      {CONSTRAINT_LABELS[preview.bindingConstraint] ??
                        preview.bindingConstraint}
                    </span>
                  </span>
                  {preview.failedGuardrails.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {preview.failedGuardrails.map((flag) => (
                        <span
                          key={flag}
                          className="rounded bg-status-reject-bg px-1.5 py-0.5 font-mono text-[10px] text-status-reject-fg"
                        >
                          {GUARDRAIL_LABELS[flag] ?? flag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </section>

              {/* Capital & Margin Hurdles */}
              <section className="space-y-3.5">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  Capital & Margin Guardrails
                </h3>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <label
                      htmlFor="guardrail-max-buy-in"
                      className="font-medium text-ink-primary"
                    >
                      Max Buy-In Budget ($)
                    </label>
                    <Input
                      id="guardrail-max-buy-in"
                      type="number"
                      min={10}
                      max={10000}
                      step={5}
                      value={draft.maxBuyInBudget}
                      onChange={(e) =>
                        updateField(
                          'maxBuyInBudget',
                          parseNumericInput(
                            e.target.value,
                            draft.maxBuyInBudget,
                          ),
                        )
                      }
                      className="h-7 w-28 text-right font-mono tabular-nums"
                    />
                  </div>
                  <input
                    type="range"
                    min={25}
                    max={1000}
                    step={5}
                    value={Math.min(Math.max(draft.maxBuyInBudget, 25), 1000)}
                    onChange={(e) =>
                      updateField('maxBuyInBudget', Number(e.target.value))
                    }
                    aria-label="Max buy-in budget slider"
                    className="w-full accent-accent"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <label
                      htmlFor="guardrail-cost-ratio"
                      className="font-medium text-ink-primary"
                    >
                      Max Total Cost Ratio (%)
                    </label>
                    <Input
                      id="guardrail-cost-ratio"
                      type="number"
                      min={5}
                      max={95}
                      step={1}
                      value={Math.round(draft.maxTotalCostRatio * 1000) / 10}
                      onChange={(e) =>
                        updateField(
                          'maxTotalCostRatio',
                          parseNumericInput(
                            e.target.value,
                            draft.maxTotalCostRatio * 100,
                          ) / 100,
                        )
                      }
                      className="h-7 w-28 text-right font-mono tabular-nums"
                    />
                  </div>
                  <input
                    type="range"
                    min={15}
                    max={75}
                    step={1}
                    value={Math.round(
                      Math.min(Math.max(draft.maxTotalCostRatio, 0.15), 0.75) *
                        100,
                    )}
                    onChange={(e) =>
                      updateField(
                        'maxTotalCostRatio',
                        Number(e.target.value) / 100,
                      )
                    }
                    aria-label="Max total cost ratio slider"
                    className="w-full accent-accent"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="guardrail-min-ev"
                      className="block text-xs font-medium text-ink-primary"
                    >
                      Min Expected +EV ($)
                    </label>
                    <Input
                      id="guardrail-min-ev"
                      type="number"
                      min={0}
                      max={5000}
                      step={5}
                      value={draft.minExpectedProfitEv}
                      onChange={(e) =>
                        updateField(
                          'minExpectedProfitEv',
                          parseNumericInput(
                            e.target.value,
                            draft.minExpectedProfitEv,
                          ),
                        )
                      }
                      className="h-8 font-mono tabular-nums"
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="guardrail-min-hourly"
                      className="block text-xs font-medium text-ink-primary"
                    >
                      Min Hourly EV ($/hr)
                    </label>
                    <Input
                      id="guardrail-min-hourly"
                      type="number"
                      min={0}
                      max={1000}
                      step={5}
                      value={draft.minHourlyRateTarget}
                      onChange={(e) =>
                        updateField(
                          'minHourlyRateTarget',
                          parseNumericInput(
                            e.target.value,
                            draft.minHourlyRateTarget,
                          ),
                        )
                      }
                      className="h-8 font-mono tabular-nums"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between rounded-md border border-border-hairline px-3 py-2.5">
                  <div>
                    <div className="text-xs font-medium text-ink-primary">
                      Enforce Salvage Floor
                    </div>
                    <div className="text-[11px] text-ink-muted">
                      Require part-out net floor &ge; acquisition cost
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={draft.enforceSalvageFloor}
                    aria-label="Enforce salvage floor"
                    onClick={() =>
                      updateField(
                        'enforceSalvageFloor',
                        !draft.enforceSalvageFloor,
                      )
                    }
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                      draft.enforceSalvageFloor
                        ? 'border-accent bg-accent'
                        : 'border-border-hairline bg-muted'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                        draft.enforceSalvageFloor
                          ? 'translate-x-4'
                          : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>
              </section>

              {/* Exit Channel & ZIP */}
              <section className="space-y-3 border-t border-border-hairline pt-4">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  Exit Channel & Operator Location
                </h3>

                <div className="grid grid-cols-3 gap-3">
                  <div className="col-span-2 space-y-1">
                    <label
                      htmlFor="guardrail-exit-channel"
                      className="block text-xs font-medium text-ink-primary"
                    >
                      Target Exit Channel
                    </label>
                    <select
                      id="guardrail-exit-channel"
                      value={draft.targetExitChannel}
                      onChange={(e) =>
                        updateField(
                          'targetExitChannel',
                          e.target.value as ExitChannel,
                        )
                      }
                      className="flex h-8 w-full rounded-md border border-border-hairline bg-surface px-2.5 text-xs text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      {EXIT_CHANNEL_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label} ({option.feeNote})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="guardrail-zip-code"
                      className="block text-xs font-medium text-ink-primary"
                    >
                      ZIP Code
                    </label>
                    <Input
                      id="guardrail-zip-code"
                      type="text"
                      maxLength={10}
                      value={draft.zipCode ?? '90620'}
                      onChange={(e) => updateField('zipCode', e.target.value)}
                      className="h-8 font-mono tabular-nums"
                    />
                  </div>
                </div>
              </section>

              {/* Fee & Tax Rates */}
              <section className="space-y-3 border-t border-border-hairline pt-4">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  Fee & Sales Tax Assumptions
                </h3>

                <div className="grid grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="guardrail-ebay-fvf"
                      className="block text-xs font-medium text-ink-primary"
                    >
                      eBay FVF (%)
                    </label>
                    <Input
                      id="guardrail-ebay-fvf"
                      type="number"
                      min={0}
                      max={50}
                      step={0.1}
                      value={Math.round(draft.ebayFvfRate * 10000) / 100}
                      onChange={(e) =>
                        updateField(
                          'ebayFvfRate',
                          parseNumericInput(
                            e.target.value,
                            draft.ebayFvfRate * 100,
                          ) / 100,
                        )
                      }
                      className="h-8 font-mono tabular-nums"
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="guardrail-jawa-fee"
                      className="block text-xs font-medium text-ink-primary"
                    >
                      Jawa Fee (%)
                    </label>
                    <Input
                      id="guardrail-jawa-fee"
                      type="number"
                      min={0}
                      max={50}
                      step={0.1}
                      value={Math.round(draft.jawaFeeRate * 10000) / 100}
                      onChange={(e) =>
                        updateField(
                          'jawaFeeRate',
                          parseNumericInput(
                            e.target.value,
                            draft.jawaFeeRate * 100,
                          ) / 100,
                        )
                      }
                      className="h-8 font-mono tabular-nums"
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="guardrail-sales-tax"
                      className="block text-xs font-medium text-ink-primary"
                    >
                      Buyer Tax (%)
                    </label>
                    <Input
                      id="guardrail-sales-tax"
                      type="number"
                      min={0}
                      max={25}
                      step={0.1}
                      value={
                        Math.round(draft.estBuyerSalesTaxRate * 10000) / 100
                      }
                      onChange={(e) =>
                        updateField(
                          'estBuyerSalesTaxRate',
                          parseNumericInput(
                            e.target.value,
                            draft.estBuyerSalesTaxRate * 100,
                          ) / 100,
                        )
                      }
                      className="h-8 font-mono tabular-nums"
                    />
                  </div>
                </div>
              </section>
            </div>

            {/* Footer */}
            <div className="border-t border-border-hairline bg-canvas px-5 py-3.5 space-y-2.5">
              {errorMessage && (
                <div className="rounded-md border border-status-reject-fg/25 bg-status-reject-bg px-3 py-1.5 text-xs text-status-reject-fg">
                  {errorMessage}
                </div>
              )}
              {saveMessage && (
                <div className="rounded-md border border-status-pass-fg/25 bg-status-pass-bg px-3 py-1.5 text-xs text-status-pass-fg">
                  {saveMessage}
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleReset}
                  disabled={isPending}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset
                </Button>

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setOpen(false)}
                  >
                    Close
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={isDemoMode || isPending}
                    onClick={handleSave}
                  >
                    {isPending ? 'Saving...' : 'Save Guardrails'}
                  </Button>
                </div>
              </div>
            </div>
          </aside>
          </div>,
          document.body,
        )}
    </>
  );
}

'use client';

import { useState } from 'react';
import type { ExitChannel } from '@/lib/types/domain';
import { formatChannelLabel } from '@/lib/utils/format-labels';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';

export interface ChannelPerformanceRow {
  channel: ExitChannel | 'unassigned';
  count: number;
  grossSales: number;
  netProfit: number;
  marginPct: number;
}

export interface ExitScatterPoint {
  id: string;
  predicted: number;
  actual: number;
  modelVersion: string;
}

export interface AnalyticsDashboardData {
  kpis: {
    realizedNetProfit: number;
    realizedHourlyRate: number;
    winRatePct: number;
    closedCount: number;
    activeCount: number;
    totalHours: number;
  };
  channelBreakdown: ChannelPerformanceRow[];
  funnel: {
    totalListings: number;
    stage1Rejected: number;
    stage2Rejected: number;
    needsVerify: number;
    buyCandidates: number;
    purchased: number;
  };
  liveCalibration: {
    resolvedFixCount: number;
    liveFixBrier: number | null;
    resolvedExitCount: number;
    liveExitMaeUsd: number | null;
    scatterPoints: ExitScatterPoint[];
  };
  offlineReports: {
    stage1: {
      onnxSizeMb: number;
      cpuLatencyP50Ms: number;
      passRecallAt030: number;
      rocAuc: number;
    } | null;
    stage3: {
      fixRocAuc: number;
      rawBrier: number;
      rawEce10Bin: number;
      p50Mape: number;
      coverageP20P80: number;
    } | null;
  };
}

function formatUsd(value: number, signed = false): string {
  const abs = Math.abs(value).toFixed(2);
  if (value < 0) return `-$${abs}`;
  return signed && value > 0 ? `+$${abs}` : `$${abs}`;
}

export function AnalyticsDashboardClient({
  data,
  isDemoMode,
}: {
  data: AnalyticsDashboardData;
  isDemoMode: boolean;
}) {
  const { kpis, channelBreakdown, funnel, liveCalibration, offlineReports } =
    data;

  const stage1FilterRate =
    funnel.totalListings > 0
      ? (funnel.stage1Rejected / funnel.totalListings) * 100
      : 0;

  const maxChannelAbs = Math.max(
    1,
    ...channelBreakdown.map((c) => Math.abs(c.netProfit)),
  );

  // Scatter SVG bounds
  const scatterMax = Math.max(
    100,
    ...liveCalibration.scatterPoints.flatMap((p) => [p.predicted, p.actual]),
  );
  const [hoveredPoint, setHoveredPoint] = useState<ExitScatterPoint | null>(
    null,
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-ink-primary">
            Realized P&amp;L &amp; ML Calibration
          </h1>
          <p className="text-xs text-ink-muted">
            Closed-loop unit-economics ledger, channel margin performance, and
            Stage 1/3 model telemetry.
          </p>
        </div>
        {isDemoMode && <Badge variant="verify">Demo Dataset Snapshot</Badge>}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="p-4">
          <div className="text-[11px] font-medium uppercase tracking-wide text-ink-muted">
            Realized Net Profit
          </div>
          <div
            className={`mt-1 font-mono text-2xl font-semibold tabular-nums ${
              kpis.realizedNetProfit >= 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {formatUsd(kpis.realizedNetProfit, true)}
          </div>
          <div className="mt-1 font-mono text-[11px] text-ink-muted">
            Across {kpis.closedCount} closed repair
            {kpis.closedCount === 1 ? '' : 's'}
          </div>
        </Card>

        <Card className="p-4">
          <div className="text-[11px] font-medium uppercase tracking-wide text-ink-muted">
            Realized $/hr
          </div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-ink-primary">
            {formatUsd(kpis.realizedHourlyRate)}/hr
          </div>
          <div className="mt-1 font-mono text-[11px] text-ink-muted">
            {kpis.totalHours.toFixed(1)}h total bench time
          </div>
        </Card>

        <Card className="p-4">
          <div className="text-[11px] font-medium uppercase tracking-wide text-ink-muted">
            Repair Win Rate
          </div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-ink-primary">
            {kpis.winRatePct.toFixed(1)}%
          </div>
          <div className="mt-1 font-mono text-[11px] text-ink-muted">
            Fixed &amp; sold vs parted out
          </div>
        </Card>

        <Card className="p-4">
          <div className="text-[11px] font-medium uppercase tracking-wide text-ink-muted">
            Closed / Active
          </div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-ink-primary">
            {kpis.closedCount} / {kpis.activeCount}
          </div>
          <div className="mt-1 font-mono text-[11px] text-ink-muted">
            Pipeline ledger items
          </div>
        </Card>
      </div>

      {/* Exit Channel Margin Comparison + Sourcing Funnel */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="space-y-4 p-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-primary">
                Exit Channel Margin Comparison
              </h2>
              <p className="text-[11px] text-ink-muted">
                Realized net profit &amp; margin by marketplace channel
              </p>
            </div>
          </div>

          {channelBreakdown.length === 0 ? (
            <div className="rounded border border-dashed border-border-hairline bg-canvas p-6 text-center text-xs text-ink-muted">
              Close a repair on <span className="font-mono">/bench</span> to
              populate channel P&amp;L.
            </div>
          ) : (
            <div className="space-y-3">
              {channelBreakdown.map((row) => {
                const widthPct = Math.max(
                  4,
                  Math.round((Math.abs(row.netProfit) / maxChannelAbs) * 100),
                );
                return (
                  <div
                    key={row.channel}
                    className="space-y-1.5 rounded-md border border-border-hairline bg-canvas p-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="rounded border border-border-hairline bg-surface px-1.5 py-0.5 font-mono text-[11px] font-medium text-ink-primary">
                          {formatChannelLabel(row.channel)}
                        </span>
                        <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                          {row.count} sale{row.count === 1 ? '' : 's'} ·{' '}
                          {formatUsd(row.grossSales)} gross
                        </span>
                      </div>
                      <span
                        className={`font-mono font-semibold tabular-nums ${
                          row.netProfit >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {formatUsd(row.netProfit, true)}{' '}
                        <span className="font-normal text-ink-muted">
                          ({row.marginPct.toFixed(1)}%)
                        </span>
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className={`h-full rounded-full ${
                          row.netProfit >= 0
                            ? 'bg-emerald-600 dark:bg-emerald-500'
                            : 'bg-rose-500'
                        }`}
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        <Card className="space-y-4 p-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-primary">
                Stage 1–3 Pipeline Filter Telemetry
              </h2>
              <p className="text-[11px] text-ink-muted">
                Live DB listing disposition ({funnel.totalListings} total)
              </p>
            </div>
            <Badge variant="default">
              {stage1FilterRate.toFixed(1)}% Stage-1 dropped
            </Badge>
          </div>

          <div className="space-y-2.5">
            {[
              {
                label: 'Stage 1 Rejected (DistilBERT ONNX)',
                count: funnel.stage1Rejected,
                color: 'bg-ink-muted/60',
              },
              {
                label: 'Stage 2 Rejected (Gemini / Budget)',
                count: funnel.stage2Rejected,
                color: 'bg-rose-400',
              },
              {
                label: 'Needs Verification',
                count: funnel.needsVerify,
                color: 'bg-amber-500',
              },
              {
                label: 'Buy Candidates (+EV Pass)',
                count: funnel.buyCandidates,
                color: 'bg-emerald-600',
              },
              {
                label: 'Purchased → Repair Bench',
                count: funnel.purchased,
                color: 'bg-accent',
              },
            ].map((item) => {
              const pct =
                funnel.totalListings > 0
                  ? Math.round((item.count / funnel.totalListings) * 100)
                  : 0;
              return (
                <div key={item.label} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-ink-primary">{item.label}</span>
                    <span className="font-mono tabular-nums text-ink-muted">
                      {item.count} ({pct}%)
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className={`h-full rounded-full ${item.color}`}
                      style={{ width: `${Math.max(item.count > 0 ? 3 : 0, pct)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      </div>

      {/* ML Calibration Telemetry + Offline Model Eval Benchmarks */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="space-y-3 p-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-primary">
                Live Closed-Loop Calibration
              </h2>
              <p className="text-[11px] text-ink-muted">
                Resolved{' '}
                <code className="font-mono text-[10px]">model_predictions</code>{' '}
                vs actual bench outcomes
              </p>
            </div>
            <div className="flex gap-2 font-mono text-[11px] tabular-nums">
              <Badge variant="default">
                Brier:{' '}
                {liveCalibration.liveFixBrier !== null
                  ? liveCalibration.liveFixBrier.toFixed(4)
                  : 'N/A'}
              </Badge>
              <Badge variant="default">
                Exit MAE:{' '}
                {liveCalibration.liveExitMaeUsd !== null
                  ? `$${liveCalibration.liveExitMaeUsd.toFixed(2)}`
                  : 'N/A'}
              </Badge>
            </div>
          </div>

          {liveCalibration.scatterPoints.length === 0 ? (
            <div className="rounded border border-dashed border-border-hairline bg-canvas p-6 text-center text-xs text-ink-muted">
              No resolved exit-price predictions yet. Closing a repair
              populates predicted vs. actual scatter calibration automatically.
            </div>
          ) : (
            <div className="space-y-2 rounded border border-border-hairline bg-canvas p-3">
              <div className="flex min-h-[22px] flex-wrap items-center justify-between gap-2 font-mono text-[11px] tabular-nums">
                {hoveredPoint ? (
                  <>
                    <span className="font-medium text-ink-primary">
                      {hoveredPoint.modelVersion} · Pred $
                      {hoveredPoint.predicted.toFixed(2)} vs Actual $
                      {hoveredPoint.actual.toFixed(2)}
                    </span>
                    <span
                      className={
                        hoveredPoint.actual >= hoveredPoint.predicted
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }
                    >
                      Δ {formatUsd(hoveredPoint.actual - hoveredPoint.predicted, true)}
                    </span>
                  </>
                ) : (
                  <span className="text-ink-muted">
                    Hover or tap a calibration point to inspect predicted vs.
                    actual exit delta
                  </span>
                )}
              </div>

              <svg
                viewBox="0 0 320 200"
                className="h-48 w-full"
                role="img"
                aria-label="Predicted vs actual exit price scatter chart"
                onMouseLeave={() => setHoveredPoint(null)}
              >
                <line
                  x1="36"
                  y1="170"
                  x2="300"
                  y2="170"
                  stroke="currentColor"
                  className="text-border-hairline"
                  strokeWidth="1"
                />
                <line
                  x1="36"
                  y1="16"
                  x2="36"
                  y2="170"
                  stroke="currentColor"
                  className="text-border-hairline"
                  strokeWidth="1"
                />
                {/* y = x ideal parity line */}
                <line
                  x1="36"
                  y1="170"
                  x2="300"
                  y2="16"
                  stroke="currentColor"
                  className="text-ink-muted/45"
                  strokeDasharray="4 4"
                  strokeWidth="1"
                />
                {hoveredPoint && (
                  <>
                    <line
                      x1={36 + (hoveredPoint.predicted / scatterMax) * 264}
                      y1="16"
                      x2={36 + (hoveredPoint.predicted / scatterMax) * 264}
                      y2="170"
                      stroke="var(--accent)"
                      strokeOpacity="0.4"
                      strokeDasharray="2 2"
                    />
                    <line
                      x1="36"
                      y1={170 - (hoveredPoint.actual / scatterMax) * 154}
                      x2="300"
                      y2={170 - (hoveredPoint.actual / scatterMax) * 154}
                      stroke="var(--accent)"
                      strokeOpacity="0.4"
                      strokeDasharray="2 2"
                    />
                  </>
                )}
                {liveCalibration.scatterPoints.map((pt) => {
                  const cx = 36 + (pt.predicted / scatterMax) * 264;
                  const cy = 170 - (pt.actual / scatterMax) * 154;
                  const isActive = hoveredPoint?.id === pt.id;
                  return (
                    <circle
                      key={pt.id}
                      cx={cx}
                      cy={cy}
                      r={isActive ? '6.5' : '4.5'}
                      fill={isActive ? 'var(--accent-hover)' : 'var(--accent)'}
                      fillOpacity={isActive ? '1' : '0.88'}
                      stroke={isActive ? 'var(--bg-surface)' : 'none'}
                      strokeWidth={isActive ? '2' : '0'}
                      className="cursor-pointer transition-all"
                      onMouseEnter={() => setHoveredPoint(pt)}
                      onFocus={() => setHoveredPoint(pt)}
                      onClick={() => setHoveredPoint(pt)}
                      tabIndex={0}
                    >
                      <title>{`${pt.modelVersion}: Pred $${pt.predicted.toFixed(0)} vs Actual $${pt.actual.toFixed(0)}`}</title>
                    </circle>
                  );
                })}
                <text
                  x="168"
                  y="192"
                  textAnchor="middle"
                  fontSize="10"
                  fill="currentColor"
                  className="text-ink-muted"
                >
                  Predicted Exit ($)
                </text>
                <text
                  x="12"
                  y="93"
                  textAnchor="middle"
                  fontSize="10"
                  fill="currentColor"
                  className="text-ink-muted"
                  transform="rotate(-90 12 93)"
                >
                  Actual ($)
                </text>
              </svg>
            </div>
          )}
        </Card>

        <Card className="space-y-4 p-4">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-primary">
              Model Benchmark Reports (ml/reports)
            </h2>
            <p className="text-[11px] text-ink-muted">
              Held-out validation metrics from exported Stage 1 &amp; Stage 3
              artifacts
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-md border border-border-hairline bg-canvas p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-ink-primary">
                  Stage 1 DistilBERT INT8
                </span>
                <Badge variant="default">ONNX</Badge>
              </div>
              {offlineReports.stage1 ? (
                <dl className="mt-2 space-y-1 font-mono text-xs tabular-nums">
                  <div className="flex justify-between">
                    <dt className="text-ink-muted">Disk Size</dt>
                    <dd>{offlineReports.stage1.onnxSizeMb.toFixed(2)} MB</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-ink-muted">CPU P50 Latency</dt>
                    <dd>
                      {offlineReports.stage1.cpuLatencyP50Ms.toFixed(1)} ms
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-ink-muted">Pass Recall @0.30</dt>
                    <dd>
                      {(offlineReports.stage1.passRecallAt030 * 100).toFixed(1)}
                      %
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-ink-muted">Gold ROC-AUC</dt>
                    <dd>{offlineReports.stage1.rocAuc.toFixed(4)}</dd>
                  </div>
                </dl>
              ) : (
                <p className="mt-2 text-xs text-ink-muted">
                  `stage1_eval.json` unavailable
                </p>
              )}
            </div>

            <div className="rounded-md border border-border-hairline bg-canvas p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-ink-primary">
                  Stage 3 XGB + LGBM
                </span>
                <Badge variant="default">Tabular</Badge>
              </div>
              {offlineReports.stage3 ? (
                <dl className="mt-2 space-y-1 font-mono text-xs tabular-nums">
                  <div className="flex justify-between">
                    <dt className="text-ink-muted">Fix ROC-AUC</dt>
                    <dd>{offlineReports.stage3.fixRocAuc.toFixed(4)}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-ink-muted">Brier / 10-bin ECE</dt>
                    <dd>
                      {offlineReports.stage3.rawBrier.toFixed(3)} /{' '}
                      {offlineReports.stage3.rawEce10Bin.toFixed(3)}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-ink-muted">Exit P50 MAPE</dt>
                    <dd>{(offlineReports.stage3.p50Mape * 100).toFixed(1)}%</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-ink-muted">CQR P20-P80 Cov</dt>
                    <dd>
                      {(offlineReports.stage3.coverageP20P80 * 100).toFixed(1)}%
                    </dd>
                  </div>
                </dl>
              ) : (
                <p className="mt-2 text-xs text-ink-muted">
                  `stage3_eval.json` unavailable
                </p>
              )}
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}

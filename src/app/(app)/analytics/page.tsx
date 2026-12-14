import fs from 'node:fs/promises';
import path from 'node:path';
import { cookies } from 'next/headers';
import { createClient } from '@/lib/supabase/server';
import {
  DEMO_COOKIE_NAME,
  DEMO_USER_ID,
  type ExitChannel,
  type RepairStatus,
} from '@/lib/types/domain';
import {
  AnalyticsDashboardClient,
  type AnalyticsDashboardData,
  type ChannelPerformanceRow,
  type ExitScatterPoint,
} from '@/components/analytics/analytics-dashboard-client';

const CLOSED_STATUSES = new Set<RepairStatus>([
  'fixed_sold',
  'failed_parted_out',
  'abandoned',
]);

async function loadReportJsonSafe<T>(
  fileName: 'stage1_eval.json' | 'stage3_eval.json',
): Promise<T | null> {
  try {
    const raw = await fs.readFile(
      path.join(process.cwd(), 'ml', 'reports', fileName),
      'utf-8',
    );
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export default async function AnalyticsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const cookieStore = await cookies();
  const isDemoMode = !user && cookieStore.get(DEMO_COOKIE_NAME)?.value === '1';
  const targetUserId = user?.id ?? DEMO_USER_ID;

  const [repairsRes, listingsRes, predsRes, stage1Report, stage3Report] =
    await Promise.all([
      supabase
        .from('repairs')
        .select(
          'id, status, repair_succeeded, actual_exit_channel, actual_gross_sale, actual_repair_hours, realized_net_profit',
        )
        .eq('user_id', targetUserId),
      supabase
        .from('listings')
        .select('status')
        .eq('user_id', targetUserId),
      supabase
        .from('model_predictions')
        .select(
          'id, model_name, model_version, predicted_value, actual_value, squared_error',
        )
        .eq('user_id', targetUserId)
        .not('actual_value', 'is', null)
        .order('resolved_at', { ascending: false })
        .limit(80),
      loadReportJsonSafe<{
        distilbert?: {
          onnx_size_mb?: number;
          cpu_latency_p50_ms?: number;
          gold_metrics?: {
            pass_recall_at_0_30?: number;
            roc_auc?: number;
          };
        };
      }>('stage1_eval.json'),
      loadReportJsonSafe<{
        fix_prob?: {
          roc_auc?: number;
          raw_brier?: number;
          raw_ece_10bin?: number;
        };
        exit_ratio?: {
          p50_mape?: number;
          coverage_p20_p80?: number;
        };
      }>('stage3_eval.json'),
    ]);

  const repairs = (repairsRes.data ?? []) as Array<{
    id: string;
    status: RepairStatus;
    repair_succeeded: boolean | null;
    actual_exit_channel: ExitChannel | null;
    actual_gross_sale: number | string | null;
    actual_repair_hours: number | string | null;
    realized_net_profit: number | string | null;
  }>;

  let realizedNetProfit = 0;
  let totalHours = 0;
  let closedCount = 0;
  let activeCount = 0;
  let wins = 0;

  const channelMap = new Map<
    ExitChannel | 'unassigned',
    { count: number; grossSales: number; netProfit: number }
  >();

  for (const r of repairs) {
    if (!CLOSED_STATUSES.has(r.status)) {
      activeCount += 1;
      continue;
    }

    closedCount += 1;
    const net = Number(r.realized_net_profit ?? 0);
    const gross = Number(r.actual_gross_sale ?? 0);
    const hrs = Number(r.actual_repair_hours ?? 0);

    realizedNetProfit += net;
    totalHours += hrs;
    if (r.status === 'fixed_sold' || r.repair_succeeded === true) {
      wins += 1;
    }

    const ch = r.actual_exit_channel ?? 'unassigned';
    const existing = channelMap.get(ch) ?? {
      count: 0,
      grossSales: 0,
      netProfit: 0,
    };
    existing.count += 1;
    existing.grossSales += gross;
    existing.netProfit += net;
    channelMap.set(ch, existing);
  }

  const channelBreakdown: ChannelPerformanceRow[] = Array.from(
    channelMap.entries(),
  )
    .map(([channel, stats]) => ({
      channel,
      count: stats.count,
      grossSales: Number(stats.grossSales.toFixed(2)),
      netProfit: Number(stats.netProfit.toFixed(2)),
      marginPct:
        stats.grossSales > 0 ? (stats.netProfit / stats.grossSales) * 100 : 0,
    }))
    .sort((a, b) => b.netProfit - a.netProfit);

  const listings = (listingsRes.data ?? []) as Array<{ status: string }>;
  const funnel = {
    totalListings: listings.length,
    stage1Rejected: 0,
    stage2Rejected: 0,
    needsVerify: 0,
    buyCandidates: 0,
    purchased: 0,
  };
  for (const l of listings) {
    if (l.status === 'stage1_rejected') funnel.stage1Rejected += 1;
    else if (l.status === 'stage2_rejected') funnel.stage2Rejected += 1;
    else if (l.status === 'needs_verify') funnel.needsVerify += 1;
    else if (l.status === 'buy_candidate' || l.status === 'watching') {
      funnel.buyCandidates += 1;
    } else if (l.status === 'purchased') funnel.purchased += 1;
  }

  const preds = (predsRes.data ?? []) as Array<{
    id: string;
    model_name: string;
    model_version: string;
    predicted_value: number | string;
    actual_value: number | string;
    squared_error: number | string | null;
  }>;

  let fixSqErrSum = 0;
  let fixCount = 0;
  let exitAbsErrSum = 0;
  let exitCount = 0;
  const scatterPoints: ExitScatterPoint[] = [];

  for (const p of preds) {
    const predVal = Number(p.predicted_value);
    const actualVal = Number(p.actual_value);
    if (p.model_name === 'fix_prob') {
      const sq =
        p.squared_error !== null
          ? Number(p.squared_error)
          : Math.pow(predVal - actualVal, 2);
      fixSqErrSum += sq;
      fixCount += 1;
    } else if (p.model_name === 'exit_price') {
      exitAbsErrSum += Math.abs(predVal - actualVal);
      exitCount += 1;
      if (scatterPoints.length < 40) {
        scatterPoints.push({
          id: p.id,
          predicted: predVal,
          actual: actualVal,
          modelVersion: p.model_version,
        });
      }
    }
  }

  const dashboardData: AnalyticsDashboardData = {
    kpis: {
      realizedNetProfit: Number(realizedNetProfit.toFixed(2)),
      realizedHourlyRate:
        totalHours > 0 ? Number((realizedNetProfit / totalHours).toFixed(2)) : 0,
      winRatePct: closedCount > 0 ? (wins / closedCount) * 100 : 0,
      closedCount,
      activeCount,
      totalHours: Number(totalHours.toFixed(2)),
    },
    channelBreakdown,
    funnel,
    liveCalibration: {
      resolvedFixCount: fixCount,
      liveFixBrier: fixCount > 0 ? fixSqErrSum / fixCount : null,
      resolvedExitCount: exitCount,
      liveExitMaeUsd: exitCount > 0 ? exitAbsErrSum / exitCount : null,
      scatterPoints,
    },
    offlineReports: {
      stage1: stage1Report?.distilbert
        ? {
            onnxSizeMb: Number(stage1Report.distilbert.onnx_size_mb ?? 0),
            cpuLatencyP50Ms: Number(
              stage1Report.distilbert.cpu_latency_p50_ms ?? 0,
            ),
            passRecallAt030: Number(
              stage1Report.distilbert.gold_metrics?.pass_recall_at_0_30 ?? 0,
            ),
            rocAuc: Number(stage1Report.distilbert.gold_metrics?.roc_auc ?? 0),
          }
        : null,
      stage3:
        stage3Report?.fix_prob && stage3Report?.exit_ratio
          ? {
              fixRocAuc: Number(stage3Report.fix_prob.roc_auc ?? 0),
              rawBrier: Number(stage3Report.fix_prob.raw_brier ?? 0),
              rawEce10Bin: Number(stage3Report.fix_prob.raw_ece_10bin ?? 0),
              p50Mape: Number(stage3Report.exit_ratio.p50_mape ?? 0),
              coverageP20P80: Number(
                stage3Report.exit_ratio.coverage_p20_p80 ?? 0,
              ),
            }
          : null,
    },
  };

  return (
    <AnalyticsDashboardClient data={dashboardData} isDemoMode={isDemoMode} />
  );
}

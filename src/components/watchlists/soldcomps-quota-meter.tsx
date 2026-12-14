import { AlertTriangle, CheckCircle2, Gauge, ShieldAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';

interface SoldCompsQuotaMeterProps {
  usageRemaining: number | null;
  usageReset: string | null;
  lastFetchedAt: string | null;
  cachedSkuCount: number;
}

const MONTHLY_CAP = 100;

export function SoldCompsQuotaMeter({
  usageRemaining,
  usageReset,
  lastFetchedAt,
  cachedSkuCount,
}: SoldCompsQuotaMeterProps) {
  const isCircuitBreaker =
    usageRemaining !== null && usageRemaining <= 5;
  const isLowQuota =
    usageRemaining !== null && usageRemaining > 5 && usageRemaining <= 15;

  const pct =
    usageRemaining !== null
      ? Math.min(100, Math.max(0, (usageRemaining / MONTHLY_CAP) * 100))
      : 100;

  return (
    <Card className="p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Gauge className="h-4 w-4 text-ink-muted" />
          <h2 className="text-sm font-semibold tracking-tight">
            SoldComps Monthly Quota
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isCircuitBreaker ? (
            <Badge variant="reject">
              <ShieldAlert className="mr-1 h-3 w-3" />
              Circuit Breaker Open (&le;5) · Automated Calls Paused
            </Badge>
          ) : isLowQuota ? (
            <Badge variant="verify">
              <AlertTriangle className="mr-1 h-3 w-3" />
              Low Quota (&le;15) · 21-Day Cache Mode
            </Badge>
          ) : (
            <Badge variant="pass">
              <CheckCircle2 className="mr-1 h-3 w-3" />
              Healthy · 7-Day Cache TTL
            </Badge>
          )}
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between text-xs">
          <span className="text-ink-muted">
            Remaining Monthly Credits
          </span>
          <span className="font-mono text-sm font-semibold tabular-nums">
            {usageRemaining !== null ? `${usageRemaining} / ${MONTHLY_CAP}` : 'Unmeasured / 100'}
          </span>
        </div>

        <div className="relative h-2 w-full overflow-hidden rounded-full border border-border-hairline bg-zinc-100 dark:bg-zinc-800">
          <div
            className={`h-full transition-all ${
              isCircuitBreaker
                ? 'bg-red-500'
                : isLowQuota
                  ? 'bg-amber-500'
                  : 'bg-emerald-500'
            }`}
            style={{ width: `${pct}%` }}
          />
          <div
            className="absolute inset-y-0 w-px bg-red-500/70"
            style={{ left: '5%' }}
            title="Circuit breaker threshold (5 credits)"
          />
          <div
            className="absolute inset-y-0 w-px bg-amber-500/70"
            style={{ left: '15%' }}
            title="21-day extended cache threshold (15 credits)"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-ink-muted tabular-nums">
          <span>{cachedSkuCount} SKUs cached in comp_cache</span>
          <span>
            {usageReset
              ? `Reset: ${usageReset}`
              : lastFetchedAt
                ? `Last scrape: ${new Date(lastFetchedAt).toLocaleDateString()}`
                : 'No live SoldComps calls logged yet'}
          </span>
        </div>
      </div>
    </Card>
  );
}

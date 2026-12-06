import { cookies } from 'next/headers';
import { createClient } from '@/lib/supabase/server';
import { DEMO_COOKIE_NAME, DEMO_USER_ID } from '@/lib/types/domain';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

export default async function DealsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const cookieStore = await cookies();
  const isDemoMode = !user && cookieStore.get(DEMO_COOKIE_NAME)?.value === '1';
  const targetUserId = user?.id ?? (isDemoMode ? DEMO_USER_ID : null);

  const { data: settings } = targetUserId
    ? await supabase
        .from('user_settings')
        .select(
          'max_buy_in_budget, max_total_cost_ratio, min_expected_profit_ev, min_hourly_rate_target, target_exit_channel, zip_code',
        )
        .eq('user_id', targetUserId)
        .maybeSingle()
    : { data: null };

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold tracking-tight">
            Deal Feed
          </h1>
          <p className="text-[13px] text-ink-muted">
            Day 1 foundation active. Supabase RLS and profile guardrails loaded.
          </p>
        </div>
        <Badge variant={isDemoMode ? 'verify' : 'pass'}>
          {isDemoMode ? 'Read-Only Demo Session' : 'Authenticated Operator'}
        </Badge>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-4 space-y-1">
          <div className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">
            Max Buy-In Budget
          </div>
          <div className="font-mono text-lg font-semibold tabular-nums">
            ${Number(settings?.max_buy_in_budget ?? 200).toFixed(2)}
          </div>
        </Card>
        <Card className="p-4 space-y-1">
          <div className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">
            Max Cost Ratio
          </div>
          <div className="font-mono text-lg font-semibold tabular-nums">
            {(Number(settings?.max_total_cost_ratio ?? 0.4) * 100).toFixed(0)}%
          </div>
        </Card>
        <Card className="p-4 space-y-1">
          <div className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">
            Min +EV Floor
          </div>
          <div className="font-mono text-lg font-semibold tabular-nums">
            +${Number(settings?.min_expected_profit_ev ?? 45).toFixed(2)}
          </div>
        </Card>
        <Card className="p-4 space-y-1">
          <div className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">
            Target Exit / ZIP
          </div>
          <div className="font-mono text-lg font-semibold tabular-nums">
            {settings?.target_exit_channel ?? 'ebay'} ·{' '}
            {settings?.zip_code ?? '90620'}
          </div>
        </Card>
      </div>

      <Card className="p-6 text-[13px] text-ink-muted">
        Feed table, Deal Inspector Sheet, and live ingestion pipeline will light
        up across Days 2–4 (vertical slice) and Day 9 (`tablecn` + `cmdk`).
      </Card>
    </div>
  );
}

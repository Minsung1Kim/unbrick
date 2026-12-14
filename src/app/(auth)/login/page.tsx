import {
  Activity,
  ArrowRight,
  Cpu,
  ShieldCheck,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { InviteAuthForm } from '@/components/auth/invite-auth-form';
import { ThemeToggle } from '@/components/layout/theme-toggle';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const params = await searchParams;
  const nextPath = params.next?.startsWith('/') ? params.next : '/deals';
  const initialError =
    params.error === 'auth_callback_failed'
      ? 'Sign-in link expired or invalid. Request a new link.'
      : undefined;

  return (
    <main className="min-h-screen bg-canvas text-ink-primary">
      <div className="mx-auto grid min-h-screen max-w-6xl grid-cols-1 lg:grid-cols-12">
        {/* Left Column: Auth + Recruiter Demo CTA */}
        <section className="flex flex-col justify-between px-6 py-8 sm:px-10 lg:col-span-5 lg:border-r lg:border-border-hairline lg:py-10">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-7 w-7 items-center justify-center rounded-md border border-border-hairline bg-surface font-mono text-xs font-bold tracking-tight text-ink-primary shadow-2xs">
                U
              </div>
              <span className="text-sm font-semibold tracking-tight text-ink-primary">
                Unbrick
              </span>
              <span className="rounded-full border border-border-hairline bg-surface px-2 py-0.5 font-mono text-[10px] font-medium text-ink-muted">
                v1.0
              </span>
            </div>
            <ThemeToggle compact />
          </div>

          <div className="mx-auto my-8 w-full max-w-md space-y-4">
            <InviteAuthForm nextPath={nextPath} initialError={initialError} />

            <div className="rounded-xl border border-border-hairline bg-surface px-4 py-3 text-xs leading-relaxed text-ink-muted">
              <span className="font-semibold text-ink-primary">
                Recruiter Demo Mode:
              </span>{' '}
              Inspect 18 multi-category deals, live Guardrail EV math, 8 bench
              repairs with iFixit Copilot transcripts, and ML calibration charts
              — read-only, zero sign-up required.
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-muted">
            <span>3-Stage ML + Unit-Economics Triage</span>
            <span className="font-mono">Next.js 16 · Supabase · Modal</span>
          </div>
        </section>

        {/* Right Column: Architectural Preview (Desktop) */}
        <section className="hidden flex-col justify-center bg-zinc-50/70 px-10 py-12 dark:bg-zinc-950/60 lg:col-span-7 lg:flex">
          <div className="mx-auto w-full max-w-xl space-y-6">
            <div className="space-y-2">
              <p className="font-mono text-[11px] font-semibold tracking-[0.14em] text-ink-muted uppercase">
                Hardware Salvage Underwriting
              </p>
              <h1 className="text-2xl font-semibold tracking-tight text-ink-primary">
                Find underpriced broken electronics. Cap every bid with math.
              </h1>
              <p className="text-sm leading-relaxed text-ink-muted">
                Every listing passes fast ONNX spam filtering, multimodal fault
                triage, live sold-comp dispersion, and four hard capital
                guardrails before reaching your buy queue.
              </p>
            </div>

            {/* 3-Stage Pipeline Strip */}
            <div className="rounded-xl border border-border-hairline bg-surface p-4 shadow-2xs">
              <div className="mb-3 flex items-center justify-between">
                <span className="font-mono text-[11px] font-medium tracking-wide text-ink-muted uppercase">
                  3-Stage Inference Funnel
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-medium text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-400">
                  Zero-Waste Gate
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2.5 text-xs">
                <div className="rounded-lg border border-border-hairline bg-canvas p-3">
                  <div className="mb-1 flex items-center gap-1.5 font-medium text-ink-primary">
                    <Cpu className="h-3.5 w-3.5 text-ink-muted" />
                    Stage 1
                  </div>
                  <p className="font-mono text-[11px] text-ink-muted">
                    DistilBERT INT8
                  </p>
                  <p className="mt-1 text-[11px] text-ink-muted">
                    Drops accessories, iCloud locks & board traps
                  </p>
                </div>
                <div className="rounded-lg border border-border-hairline bg-canvas p-3">
                  <div className="mb-1 flex items-center gap-1.5 font-medium text-ink-primary">
                    <Sparkles className="h-3.5 w-3.5 text-ink-muted" />
                    Stage 2
                  </div>
                  <p className="font-mono text-[11px] text-ink-muted">
                    Gemini Vision
                  </p>
                  <p className="mt-1 text-[11px] text-ink-muted">
                    Inspects photos, classifies Tier-1 fault & parts
                  </p>
                </div>
                <div className="rounded-lg border border-border-hairline bg-canvas p-3">
                  <div className="mb-1 flex items-center gap-1.5 font-medium text-ink-primary">
                    <Activity className="h-3.5 w-3.5 text-ink-muted" />
                    Stage 3
                  </div>
                  <p className="font-mono text-[11px] text-ink-muted">
                    XGBoost + LGBM
                  </p>
                  <p className="mt-1 text-[11px] text-ink-muted">
                    Calibrated p_fix & P20–P80 exit intervals
                  </p>
                </div>
              </div>
            </div>

            {/* Worked Deal Preview Card */}
            <div className="rounded-xl border border-border-hairline bg-surface p-5 shadow-2xs">
              <div className="flex items-start justify-between gap-3 border-b border-border-hairline pb-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white dark:bg-zinc-100 dark:text-zinc-900">
                      BUY CANDIDATE
                    </span>
                    <span className="font-mono text-[11px] text-ink-muted">
                      laptop · tier_1_modular
                    </span>
                  </div>
                  <h2 className="mt-1.5 text-base font-semibold text-ink-primary">
                    Lenovo ThinkPad T14 Gen 2
                  </h2>
                  <p className="text-xs text-ink-muted">
                    Cracked 14&quot; FHD IPS panel · Clean POST · Modular swap
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-mono text-[10px] tracking-wide text-ink-muted uppercase">
                    Expected +EV
                  </p>
                  <p className="font-mono text-xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                    +$97.04
                  </p>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-4 gap-3">
                <div>
                  <p className="font-mono text-[10px] text-ink-muted uppercase">
                    Ask + Ship
                  </p>
                  <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-ink-primary">
                    $82.00
                  </p>
                </div>
                <div>
                  <p className="font-mono text-[10px] text-ink-muted uppercase">
                    Max Safe Bid
                  </p>
                  <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-ink-primary">
                    $72.00
                  </p>
                </div>
                <div>
                  <p className="font-mono text-[10px] text-ink-muted uppercase">
                    Cost Ratio
                  </p>
                  <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-ink-primary">
                    38.8%
                  </p>
                </div>
                <div>
                  <p className="font-mono text-[10px] text-ink-muted uppercase">
                    Hourly EV
                  </p>
                  <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-ink-primary">
                    $77.63/hr
                  </p>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between rounded-lg border border-border-hairline bg-canvas px-3 py-2 text-xs text-ink-muted">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  Salvage floor $89.92 covers $82.00 acquisition
                </span>
                <span className="inline-flex items-center gap-1 font-mono text-[11px] text-ink-primary">
                  <Wrench className="h-3 w-3" />
                  1.25h
                  <ArrowRight className="h-3 w-3" />
                </span>
              </div>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}


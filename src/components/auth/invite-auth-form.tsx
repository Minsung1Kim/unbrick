'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { KeyRound, Mail, ShieldCheck, ArrowRight } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

type AuthMode = 'magic_link' | 'password';

export function InviteAuthForm({
  nextPath = '/deals',
  initialError,
}: {
  nextPath?: string;
  initialError?: string;
}) {
  const router = useRouter();
  const [mode, setMode] = React.useState<AuthMode>('password');
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(initialError ?? null);
  const [message, setMessage] = React.useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setMessage(null);

    try {
      const supabase = createClient();
      const trimmedEmail = email.trim().toLowerCase();

      if (mode === 'magic_link') {
        const redirectUrl = new URL('/auth/callback', window.location.origin);
        redirectUrl.searchParams.set('next', nextPath);

        const { error: otpError } = await supabase.auth.signInWithOtp({
          email: trimmedEmail,
          options: {
            emailRedirectTo: redirectUrl.toString(),
          },
        });

        if (otpError) {
          setError(otpError.message);
        } else {
          setMessage(
            'If your email is allowlisted, a one-time sign-in link has been sent.',
          );
        }
      } else {
        const { error: pwError } = await supabase.auth.signInWithPassword({
          email: trimmedEmail,
          password,
        });

        if (pwError) {
          setError(pwError.message);
        } else {
          router.push(nextPath);
          router.refresh();
        }
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to reach auth service.',
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="w-full max-w-[400px] space-y-4">
      <div className="space-y-1.5">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-md border border-border-hairline bg-surface font-mono text-xs font-semibold">
            UB
          </div>
          <span className="text-sm font-semibold tracking-tight">Unbrick</span>
          <Badge variant="default" className="ml-auto">
            Invite-Only
          </Badge>
        </div>
        <h1 className="text-[20px] font-semibold tracking-tight">
          Operator Sign In
        </h1>
        <p className="text-[13px] text-ink-muted">
          Hardware refurbishment sourcing, triage, and unit-economics command
          center. Public registration is disabled.
        </p>
      </div>

      <Card className="p-5 space-y-4">
        <div className="grid grid-cols-2 gap-1 rounded-md border border-border-hairline bg-muted p-1">
          <button
            type="button"
            onClick={() => {
              setMode('magic_link');
              setError(null);
              setMessage(null);
            }}
            className={`flex cursor-pointer items-center justify-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-medium transition-all duration-150 ${
              mode === 'magic_link'
                ? 'border border-border-hairline bg-surface text-ink-primary shadow-2xs'
                : 'text-ink-muted hover:text-ink-primary'
            }`}
          >
            <Mail className="h-3.5 w-3.5" />
            Magic Link
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('password');
              setError(null);
              setMessage(null);
            }}
            className={`flex cursor-pointer items-center justify-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-medium transition-all duration-150 ${
              mode === 'password'
                ? 'border border-border-hairline bg-surface text-ink-primary shadow-2xs'
                : 'text-ink-muted hover:text-ink-primary'
            }`}
          >
            <KeyRound className="h-3.5 w-3.5" />
            Password
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="space-y-1">
            <label
              htmlFor="email"
              className="block text-[11px] font-medium uppercase tracking-wider text-ink-muted"
            >
              Allowlisted Email
            </label>
            <Input
              id="email"
              type="email"
              required
              autoComplete="email"
              placeholder="operator@domain.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          {mode === 'password' && (
            <div className="space-y-1">
              <label
                htmlFor="password"
                className="block text-[11px] font-medium uppercase tracking-wider text-ink-muted"
              >
                Password
              </label>
              <Input
                id="password"
                type="password"
                required
                autoComplete="current-password"
                placeholder="••••••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
          )}

          {error && (
            <div className="rounded-md border border-status-reject-fg/25 bg-status-reject-bg px-3 py-2 text-xs text-status-reject-fg">
              {error}
            </div>
          )}

          {message && (
            <div className="rounded-md border border-status-pass-fg/25 bg-status-pass-bg px-3 py-2 text-xs text-status-pass-fg">
              {message}
            </div>
          )}

          <Button type="submit" className="w-full" disabled={loading}>
            {loading
              ? 'Verifying...'
              : mode === 'magic_link'
                ? 'Send Sign-In Link'
                : 'Sign In'}
          </Button>
        </form>

        <div className="relative flex items-center py-1">
          <div className="flex-grow border-t border-border-hairline" />
          <span className="mx-3 text-[11px] uppercase tracking-wider text-ink-muted">
            Read-Only Preview
          </span>
          <div className="flex-grow border-t border-border-hairline" />
        </div>

        <form action="/auth/demo" method="POST">
          <Button type="submit" variant="outline" className="w-full justify-between">
            <span className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-accent-ink" />
              Enter Recruiter Demo Mode
            </span>
            <ArrowRight className="h-3.5 w-3.5 text-ink-muted" />
          </Button>
        </form>
      </Card>
    </div>
  );
}

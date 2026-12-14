import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { LogOut } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import {
  USER_SETTINGS_SELECT,
  mapUserSettingsRow,
  type UserSettingsRow,
} from '@/lib/economics/settings';
import { DEMO_COOKIE_NAME, DEMO_USER_ID } from '@/lib/types/domain';
import { GuardrailsProvider } from '@/components/economics/guardrails-context';
import { GuardrailsDrawer } from '@/components/economics/guardrails-drawer';
import { AppSidebarNav } from '@/components/layout/app-sidebar-nav';
import { CommandMenu } from '@/components/layout/command-menu';
import { MobileBottomNav } from '@/components/layout/mobile-bottom-nav';
import { PwaRegistrar } from '@/components/layout/pwa-registrar';
import { QuickPasteModal } from '@/components/quick-paste/quick-paste-modal';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const cookieStore = await cookies();
  const isDemoMode = !user && cookieStore.get(DEMO_COOKIE_NAME)?.value === '1';

  if (!user && !isDemoMode) {
    redirect('/login');
  }

  const targetUserId = user?.id ?? DEMO_USER_ID;
  const { data: settingsRow } = await supabase
    .from('user_settings')
    .select(USER_SETTINGS_SELECT)
    .eq('user_id', targetUserId)
    .maybeSingle();

  const initialSettings = mapUserSettingsRow(
    settingsRow as Partial<UserSettingsRow> | null,
    targetUserId,
  );

  return (
    <GuardrailsProvider initialSettings={initialSettings}>
      <div className="flex min-h-screen bg-canvas text-ink-primary">
        <aside className="hidden w-[224px] shrink-0 flex-col border-r border-border-hairline bg-surface lg:flex">
          <div className="flex h-12 items-center gap-2 border-b border-border-hairline px-4">
            <div className="flex h-6 w-6 items-center justify-center rounded border border-border-hairline bg-canvas font-mono text-[11px] font-semibold">
              UB
            </div>
            <span className="text-sm font-semibold tracking-tight">Unbrick</span>
            <span className="ml-auto font-mono text-[10px] text-ink-muted">
              v0.1
            </span>
          </div>

          <AppSidebarNav />

          <div className="border-t border-border-hairline p-3 space-y-2">
            <div className="truncate px-1 text-[11px] text-ink-muted">
              {isDemoMode ? 'demo@unbrick.local (read-only)' : user?.email}
            </div>
            <form action="/auth/signout" method="POST">
              <Button
                type="submit"
                variant="ghost"
                size="sm"
                className="w-full justify-start gap-2"
              >
                <LogOut className="h-3.5 w-3.5" />
                {isDemoMode ? 'Exit Demo Mode' : 'Sign Out'}
              </Button>
            </form>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <PwaRegistrar />
          <header className="sticky top-0 z-20 flex h-12 items-center justify-between border-b border-border-hairline bg-surface px-4">
            <div className="flex items-center gap-3">
              <span className="text-xs font-medium text-ink-muted lg:hidden">
                Unbrick
              </span>
              <CommandMenu isDemoMode={isDemoMode} />
            </div>

            <div className="flex items-center gap-2">
              {isDemoMode && (
                <Badge variant="verify">Recruiter Demo Mode · Read-Only</Badge>
              )}
              <GuardrailsDrawer
                initialSettings={initialSettings}
                isDemoMode={isDemoMode}
              />
            </div>
          </header>

          <main className="flex-1 p-4 pb-20 md:pb-6 lg:p-6">{children}</main>
          <QuickPasteModal isDemoMode={isDemoMode} />
          <MobileBottomNav />
        </div>
      </div>
    </GuardrailsProvider>
  );
}

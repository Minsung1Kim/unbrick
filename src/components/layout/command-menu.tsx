'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import {
  BarChart3,
  ClipboardPaste,
  CornerDownLeft,
  Layers,
  ListFilter,
  Search,
  SlidersHorizontal,
  Wrench,
  X,
} from 'lucide-react';
import { useCommandShortcutLabel } from '@/lib/hooks/use-command-shortcut';

interface CommandAction {
  id: string;
  group: 'Navigate' | 'Actions';
  label: string;
  subtitle: string;
  shortcut?: string;
  keywords: string;
  icon: React.ComponentType<{ className?: string }>;
  perform: () => void;
}

export function CommandMenu({ isDemoMode }: { isDemoMode: boolean }) {
  const router = useRouter();
  const shortcutLabel = useCommandShortcutLabel();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const actions = useMemo<CommandAction[]>(
    () => [
      {
        id: 'nav-deals',
        group: 'Navigate',
        label: 'Deal Feed',
        subtitle: 'Live sourced deals, +EV & max safe bids',
        shortcut: '/deals',
        keywords: 'deals feed home buy verify',
        icon: Layers,
        perform: () => router.push('/deals'),
      },
      {
        id: 'nav-watchlists',
        group: 'Navigate',
        label: 'Watchlists & Quota',
        subtitle: 'Manage search queries, SoldComps credits & manual CSV',
        shortcut: '/watchlists',
        keywords: 'watchlists quota csv soldcomps',
        icon: ListFilter,
        perform: () => router.push('/watchlists'),
      },
      {
        id: 'nav-bench',
        group: 'Navigate',
        label: 'Repair Bench',
        subtitle: 'Active repairs, iFixit checklists, copilot & P&L close-out',
        shortcut: '/bench',
        keywords: 'bench repair workbench copilot ifixit',
        icon: Wrench,
        perform: () => router.push('/bench'),
      },
      {
        id: 'nav-analytics',
        group: 'Navigate',
        label: 'P&L & Calibration',
        subtitle: 'Realized net profit, hourly rate & ML telemetry',
        shortcut: '/analytics',
        keywords: 'analytics pnl profit calibration ml',
        icon: BarChart3,
        perform: () => router.push('/analytics'),
      },
      {
        id: 'act-quick-paste',
        group: 'Actions',
        label: 'Quick-Paste Local Deal',
        subtitle: isDemoMode
          ? 'Open analyzer (read-only notice in Demo Mode)'
          : 'Analyze FB Marketplace, OfferUp, or GovDeals text + screenshots',
        shortcut: 'Local',
        keywords: 'paste local fb marketplace offerup govdeals screenshot analyze',
        icon: ClipboardPaste,
        perform: () => {
          window.dispatchEvent(new CustomEvent('unbrick:open-quick-paste'));
        },
      },
      {
        id: 'act-guardrails',
        group: 'Actions',
        label: 'Open Guardrails',
        subtitle: 'Adjust buy-in cap, cost ratio, exit channel & fee rates',
        shortcut: 'What-If',
        keywords: 'guardrails budget fees ebay jawa swappa local settings',
        icon: SlidersHorizontal,
        perform: () => {
          window.dispatchEvent(new CustomEvent('unbrick:open-guardrails'));
        },
      },
    ],
    [isDemoMode, router],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q),
    );
  }, [actions, query]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen((prev) => !prev);
      } else if (event.key === 'Escape' && open) {
        event.preventDefault();
        setOpen(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 10);
    return () => window.clearTimeout(timer);
  }, [open]);

  function closeAndReset() {
    setOpen(false);
    setQuery('');
    setActiveIndex(0);
  }

  function runAction(action: CommandAction) {
    closeAndReset();
    action.perform();
  }

  function handleInputKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (filtered.length === 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % filtered.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = filtered[activeIndex] ?? filtered[0];
      if (target) runAction(target);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex cursor-pointer items-center gap-2 rounded-md border border-border-hairline bg-muted px-2.5 py-1 text-xs text-ink-muted transition-all duration-150 hover:bg-muted-hover hover:text-ink-primary"
      >
        <Search className="h-3.5 w-3.5" />
        <span className="hidden xl:inline">Search deals or jump</span>
        <span className="hidden sm:inline xl:hidden">Jump</span>
        <span className="sm:hidden">Menu</span>
        <kbd
          suppressHydrationWarning
          className="rounded border border-border-hairline bg-surface px-1 py-0.5 font-mono text-[10px] text-ink-primary"
        >
          {shortcutLabel}
        </kbd>
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/50 px-4 pt-20 backdrop-blur-[2px]"
            onClick={closeAndReset}
            role="dialog"
            aria-modal="true"
            aria-label="Command palette"
          >
            <div
              className="w-full max-w-lg overflow-hidden rounded-xl border border-border-hairline bg-surface shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center gap-2 border-b border-border-hairline px-3.5 py-3">
                <Search className="h-4 w-4 text-ink-muted" />
                <input
                  ref={inputRef}
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setActiveIndex(0);
                  }}
                  onKeyDown={handleInputKeyDown}
                  placeholder="Jump to page or run action..."
                  className="w-full bg-transparent text-sm text-ink-primary outline-none placeholder:text-ink-muted"
                />
                <button
                  type="button"
                  onClick={closeAndReset}
                  aria-label="Close command menu"
                  className="rounded p-1 text-ink-muted transition-colors hover:bg-muted hover:text-ink-primary"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="max-h-80 overflow-y-auto p-1.5">
                {filtered.length === 0 ? (
                  <div className="px-3 py-6 text-center text-xs text-ink-muted">
                    No matching commands.
                  </div>
                ) : (
                  (['Navigate', 'Actions'] as const).map((groupName) => {
                    const groupItems = filtered.filter(
                      (item) => item.group === groupName,
                    );
                    if (groupItems.length === 0) return null;
                    return (
                      <div key={groupName} className="mb-1.5 last:mb-0">
                        <div className="px-2.5 py-1 font-mono text-[10px] font-semibold tracking-wider text-ink-muted uppercase">
                          {groupName}
                        </div>
                        {groupItems.map((item) => {
                          const Icon = item.icon;
                          const flatIndex = filtered.indexOf(item);
                          const isActive = flatIndex === activeIndex;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onMouseEnter={() => setActiveIndex(flatIndex)}
                              onClick={() => runAction(item)}
                              className={`flex w-full cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors ${
                                isActive
                                  ? 'bg-accent-soft text-ink-primary'
                                  : 'hover:bg-muted'
                              }`}
                            >
                              <div
                                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md border ${
                                  isActive
                                    ? 'border-accent/30 bg-surface text-accent-ink'
                                    : 'border-border-hairline bg-canvas text-ink-primary'
                                }`}
                              >
                                <Icon className="h-3.5 w-3.5" />
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <span className="text-xs font-medium text-ink-primary">
                                    {item.label}
                                  </span>
                                </div>
                                <p className="truncate text-[11px] text-ink-muted">
                                  {item.subtitle}
                                </p>
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5">
                                {item.shortcut && (
                                  <kbd className="rounded border border-border-hairline bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                                    {item.shortcut}
                                  </kbd>
                                )}
                                {isActive && (
                                  <CornerDownLeft className="h-3.5 w-3.5 text-ink-muted" />
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    );
                  })
                )}
              </div>

              <div className="flex items-center justify-between border-t border-border-hairline bg-canvas px-3.5 py-2 text-[10px] text-ink-muted">
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1">
                    <kbd className="rounded border border-border-hairline bg-surface px-1 py-0.5 font-mono">
                      ↑↓
                    </kbd>
                    <span>move</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <kbd className="rounded border border-border-hairline bg-surface px-1 py-0.5 font-mono">
                      ↵
                    </kbd>
                    <span>select</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <kbd className="rounded border border-border-hairline bg-surface px-1 py-0.5 font-mono">
                      esc
                    </kbd>
                    <span>close</span>
                  </span>
                </div>
                <span className="font-mono">Unbrick Quick Jump</span>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

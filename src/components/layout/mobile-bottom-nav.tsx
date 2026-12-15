'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BarChart3, ClipboardPaste, Layers, Wrench } from 'lucide-react';

export function MobileBottomNav() {
  const pathname = usePathname();

  function openQuickPaste() {
    window.dispatchEvent(new CustomEvent('unbrick:open-quick-paste'));
  }

  return (
    <nav
      aria-label="Mobile navigation"
      className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-border-hairline bg-surface/95 backdrop-blur-sm md:hidden"
    >
      <Link
        href="/deals"
        className={`flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
          pathname === '/deals' || pathname.startsWith('/deals/')
            ? 'text-accent-ink'
            : 'text-ink-muted'
        }`}
      >
        <Layers className="h-4 w-4" />
        <span>Feed</span>
      </Link>

      <button
        type="button"
        onClick={openQuickPaste}
        className="flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-ink-muted transition-colors active:text-accent-ink"
      >
        <ClipboardPaste className="h-4 w-4" />
        <span>Paste</span>
      </button>

      <Link
        href="/bench"
        className={`flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
          pathname === '/bench' || pathname.startsWith('/bench/')
            ? 'text-accent-ink'
            : 'text-ink-muted'
        }`}
      >
        <Wrench className="h-4 w-4" />
        <span>Bench</span>
      </Link>

      <Link
        href="/analytics"
        className={`flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
          pathname === '/analytics' || pathname.startsWith('/analytics/')
            ? 'text-accent-ink'
            : 'text-ink-muted'
        }`}
      >
        <BarChart3 className="h-4 w-4" />
        <span>P&amp;L</span>
      </Link>
    </nav>
  );
}

'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BarChart3, Layers, ListFilter, Wrench } from 'lucide-react';

const NAV_ITEMS = [
  {
    href: '/deals',
    label: 'Deal Feed',
    shortLabel: 'Deals',
    icon: Layers,
    disabled: false,
  },
  {
    href: '/watchlists',
    label: 'Watchlists',
    shortLabel: 'Watchlists',
    icon: ListFilter,
    disabled: false,
  },
  {
    href: '/bench',
    label: 'Repair Bench',
    shortLabel: 'Bench',
    icon: Wrench,
    disabled: false,
  },
  {
    href: '/analytics',
    label: 'P&L & Calibration',
    shortLabel: 'Analytics',
    icon: BarChart3,
    disabled: false,
  },
] as const;

export function AppHeaderNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Tablet navigation"
      className="hidden items-center gap-1 md:flex lg:hidden"
    >
      {NAV_ITEMS.map((item) => {
        const isActive =
          pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`rounded-md px-2 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
              isActive
                ? 'bg-zinc-100 text-ink-primary dark:bg-zinc-800'
                : 'text-ink-muted hover:bg-zinc-100/70 hover:text-ink-primary dark:hover:bg-zinc-900/60'
            }`}
          >
            {item.shortLabel}
          </Link>
        );
      })}
    </nav>
  );
}

export function AppSidebarNav() {
  const pathname = usePathname();

  return (
    <nav className="flex-1 space-y-1 p-3">
      {NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        if (item.disabled) {
          return (
            <div
              key={item.href}
              className="flex cursor-not-allowed items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] text-ink-muted/60"
              title="Scheduled in upcoming build days"
            >
              <Icon className="h-4 w-4" />
              <span>{item.label}</span>
            </div>
          );
        }

        const isActive =
          pathname === item.href || pathname.startsWith(`${item.href}/`);

        return (
          <Link
            key={item.href}
            href={item.href}
            className={`flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] transition-colors ${
              isActive
                ? 'bg-zinc-100 font-medium text-ink-primary dark:bg-zinc-900'
                : 'text-ink-muted hover:bg-zinc-100/70 hover:text-ink-primary dark:hover:bg-zinc-900/60'
            }`}
          >
            <Icon
              className={`h-4 w-4 ${isActive ? 'text-[#2563EB]' : 'text-ink-muted'}`}
            />
            <span>{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

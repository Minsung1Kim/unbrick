'use client';

import { useSyncExternalStore } from 'react';
import { Moon, Sun } from 'lucide-react';

const STORAGE_KEY = 'unbrick-theme';

function subscribeTheme(callback: () => void) {
  window.addEventListener('unbrick:theme-change', callback);
  window.addEventListener('storage', callback);
  return () => {
    window.removeEventListener('unbrick:theme-change', callback);
    window.removeEventListener('storage', callback);
  };
}

function getThemeSnapshot(): boolean {
  return document.documentElement.classList.contains('dark');
}

function getServerSnapshot(): boolean {
  return false;
}

export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const isDark = useSyncExternalStore(
    subscribeTheme,
    getThemeSnapshot,
    getServerSnapshot,
  );

  function toggleTheme() {
    const nextDark = !document.documentElement.classList.contains('dark');
    document.documentElement.classList.toggle('dark', nextDark);
    try {
      localStorage.setItem(STORAGE_KEY, nextDark ? 'dark' : 'light');
    } catch {
      // Ignore storage errors
    }
    window.dispatchEvent(
      new CustomEvent('unbrick:theme-change', { detail: nextDark }),
    );
  }

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      title={isDark ? 'Switch to Light Mode' : 'Switch to Charcoal Dark Mode'}
      className={`inline-flex cursor-pointer items-center gap-2 rounded-md border border-border-hairline bg-canvas text-xs font-medium text-ink-muted transition-colors hover:bg-zinc-100 hover:text-ink-primary dark:hover:bg-zinc-800/70 ${
        compact ? 'h-8 w-8 justify-center' : 'h-8 w-full justify-between px-2.5'
      }`}
    >
      {!compact && (
        <span suppressHydrationWarning>
          {isDark ? 'Charcoal Dark' : 'Light Mode'}
        </span>
      )}
      {isDark ? (
        <Sun className="h-3.5 w-3.5 text-amber-400" />
      ) : (
        <Moon className="h-3.5 w-3.5" />
      )}
    </button>
  );
}

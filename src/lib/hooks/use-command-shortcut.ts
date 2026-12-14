'use client';

import { useSyncExternalStore } from 'react';

function subscribeNoop(): () => void {
  return () => {};
}

function getClientShortcutLabel(): string {
  if (typeof navigator === 'undefined') return 'Ctrl+K';
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } })
      .userAgentData?.platform ??
    navigator.platform ??
    navigator.userAgent ??
    '';
  return /Mac|iPhone|iPad|iPod/i.test(platform) ? '⌘K' : 'Ctrl+K';
}

function getServerShortcutLabel(): string {
  return 'Ctrl+K';
}

/**
 * Returns '⌘K' on Apple platforms and 'Ctrl+K' everywhere else without hydration mismatch.
 */
export function useCommandShortcutLabel(): string {
  return useSyncExternalStore(
    subscribeNoop,
    getClientShortcutLabel,
    getServerShortcutLabel,
  );
}

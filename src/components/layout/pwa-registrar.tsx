'use client';

import { useEffect } from 'react';

export function PwaRegistrar() {
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
      return;
    }

    const isSecureLocalhost =
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1';
    if (window.location.protocol !== 'https:' && !isSecureLocalhost) {
      return;
    }

    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Service worker registration is progressive enhancement only.
    });
  }, []);

  return null;
}

'use client';

import { useEffect } from 'react';

/**
 * Registers the service worker.
 *
 * One of the very few client components in the application. It renders nothing
 * and runs after hydration, so it cannot affect what a crawler sees or delay
 * the first paint.
 */
export function ServiceWorkerRegistration() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;

    // A failed registration is not worth surfacing: the site works without it,
    // only the offline voucher is lost.
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  }, []);

  return null;
}

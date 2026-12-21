/* eslint-disable no-undef */
/**
 * Service worker.
 *
 * One job above all: a voucher already opened must still open with no network.
 * A traveller standing at a meeting point in the Atlas with no signal is the
 * exact situation this exists for.
 *
 * What is deliberately NOT cached:
 *   - anything under /api/, which carries live availability and personal data;
 *   - HTML for pages other than a voucher, so a stale price is never shown.
 *
 * A cached price is worse than no price: the customer plans around a number
 * that may no longer be what they would be charged.
 */

const VERSION = 'v2';
const VOUCHER_CACHE = `aslivo-voucher-${VERSION}`;
const ASSET_CACHE = `aslivo-assets-${VERSION}`;
const OFFLINE_PATH = '/offline/';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(ASSET_CACHE).then((cache) => cache.addAll([OFFLINE_PATH])));
  // Take over immediately: a visitor who just installed should not need a
  // second visit before their voucher is protected.
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            // Caches from an older release are dropped wholesale rather than
            // migrated: a half-updated cache is harder to reason about than a
            // cold one.
            .filter((name) => !name.endsWith(VERSION))
            .map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

/** A voucher page: the only HTML worth keeping offline. */
function isVoucherRequest(url) {
  return /\/(fr|en|es)\/bon\/[^/]+\/?$/.test(url.pathname);
}

function isCacheableAsset(url) {
  return url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icon-');
}

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Only GET is ever cached. Replaying a POST from a cache could book a seat
  // or take a payment twice.
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never cache the API: availability changes by the minute, and a cached
  // response holding personal data outlives the session that fetched it.
  if (url.pathname.startsWith('/api/')) return;

  if (
    isVoucherRequest(url) &&
    request.mode === 'navigate' &&
    /^\d{6}$/.test(url.searchParams.get('c') ?? '')
  ) {
    // Network first, so the voucher is current when there is a connection —
    // the meeting point can change — and cached so it survives losing one.
    event.respondWith(
      fetch(request)
        .then(async (response) => {
          if (
            !response.ok ||
            response.redirected ||
            !response.headers.get('content-type')?.includes('text/html')
          )
            return response;
          const html = await response.clone().text();
          if (html.includes('data-voucher="valid"') || html.includes('data-voucher="inactive"')) {
            const cache = await caches.open(VOUCHER_CACHE);
            await cache.put(request, response.clone()).catch(() => undefined);
          }
          return response;
        })
        .catch(() => caches.match(request).then((cached) => cached ?? caches.match(OFFLINE_PATH))),
    );
    return;
  }

  if (isCacheableAsset(url)) {
    // Static assets are content-hashed, so a cache hit can never be stale.
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ??
          fetch(request).then((response) => {
            const copy = response.clone();
            caches.open(ASSET_CACHE).then((cache) => cache.put(request, copy));
            return response;
          }),
      ),
    );
    return;
  }

  // Everything else goes to the network, falling back to an offline notice
  // rather than a stale page.
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match(OFFLINE_PATH)));
  }
});

/** @type {import('next').NextConfig} */

const isProduction = process.env.NODE_ENV === 'production';

/**
 * Origins the browser is allowed to reach.
 *
 * Derived from the same variable the client already uses to call the API, so
 * the policy cannot drift away from the deployment: changing the API host in
 * one place would otherwise leave a policy that silently blocks every request.
 */
function apiOrigin() {
  const configured = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';

  try {
    return new URL(configured).origin;
  } catch {
    // A malformed value must not take the whole policy down with it. Falling
    // back to same-origin is the safe direction: the site breaks visibly rather
    // than silently accepting everything.
    return "'self'";
  }
}

/**
 * Where photographs actually come from.
 *
 * Catalogue images are served straight from object storage, not from this
 * origin — that is the whole point of uploading directly to a bucket. So
 * `img-src 'self'` blocks every photograph on the site, and it does it the
 * worst possible way: the request is refused by the browser, nothing appears in
 * any server log, and the page renders perfectly with holes where the pictures
 * should be.
 *
 * Derived from the same variable the pages build their URLs from, so the policy
 * cannot drift away from the bucket it is meant to allow.
 */
function mediaOrigin() {
  const configured = process.env.NEXT_PUBLIC_MEDIA_URL;
  if (!configured) return '';

  try {
    return new URL(configured).origin;
  } catch {
    return '';
  }
}

/**
 * Content Security Policy.
 *
 * `script-src` carries `'unsafe-inline'`, and that is a deliberate trade rather
 * than an oversight. The App Router serialises its payload into inline
 * `<script>` tags, so a strict policy needs a per-request nonce — and a nonce
 * forces every page to render dynamically, which gives up the static generation
 * that acceptance criterion 4 (Core Web Vitals) and the whole SEO plan depend
 * on. Paying for the pages ranking with the pages being slow is a bad trade.
 *
 * What remains is still worth having, and none of it is weakened by inline
 * scripts being allowed: an injected `<script src>` cannot load from anywhere,
 * `object-src 'none'` removes the plugin surface, `base-uri 'self'` stops a
 * `<base>` tag rewriting every relative URL on the page, and `frame-ancestors`
 * is what actually protects the voucher from being framed.
 */
function contentSecurityPolicy() {
  const api = apiOrigin();
  const media = mediaOrigin();

  // Only the development server, and only because it cannot work without it.
  //
  // Next compiles every client module through `eval()` in development — that is
  // how React Fast Refresh replaces a component without reloading the page.
  // Under a policy without 'unsafe-eval' the browser refuses the first call,
  // and the failure is total and silent in the worst way: the HTML renders
  // perfectly, the styles apply, and not one line of client JavaScript ever
  // runs. Nothing hydrates, no handler is attached, and every button on the
  // site does nothing at all, with the only trace a single CSP error in a
  // console that has to have been open before the page loaded.
  //
  // The production bundle contains no `eval` and this is never added to it —
  // which is the whole point of pinning it to the flag rather than to an
  // environment variable somebody could set on a server.
  const development = isProduction ? '' : " 'unsafe-eval'";

  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${development}`,
    // Next injects critical CSS inline; the same nonce argument applies.
    "style-src 'self' 'unsafe-inline'",
    // Both maps — the interactive one (EF-146) and the static meeting point on
    // the fiche (EF-107) — tile from OpenStreetMap's own servers, the one
    // origin this policy allows whose content the platform does not control.
    //
    // Two hosts, because they are genuinely two: the sharded `a`/`b`/`c`
    // subdomains that Leaflet's default template still uses, and the bare
    // `tile.openstreetmap.org` that OSM now asks new clients for. A wildcard
    // does not match the bare host, and a policy that silently blocks half the
    // tiles produces a map with holes in it and nothing in the server log.
    //
    // A production deployment at real traffic should move to a paid tile
    // provider rather than raise OSM's free, best-effort usage limits.
    `img-src 'self' data: blob: https://tile.openstreetmap.org https://*.tile.openstreetmap.org${media ? ` ${media}` : ''}`,
    "font-src 'self' data:",
    // The development server pushes rebuilds over a WebSocket on its own
    // origin. Browsers do not agree on whether 'self' covers a ws: URL from an
    // http: page, and the ones that say no leave a dev server that compiles
    // and never refreshes.
    `connect-src 'self' ${api}${isProduction ? '' : ' ws://localhost:* wss://localhost:*'}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    // The voucher carries a customer's name, meeting point and headcount.
    // Nothing here is ever legitimately framed.
    "frame-ancestors 'none'",
    "manifest-src 'self'",
    "worker-src 'self'",
    ...(isProduction ? ['upgrade-insecure-requests'] : []),
  ].join('; ');
}

const securityHeaders = [
  { key: 'Content-Security-Policy', value: contentSecurityPolicy() },
  // Redundant with frame-ancestors for current browsers, kept for the ones
  // that only understand this.
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // The site asks for none of these. Denying them means an injected script
  // cannot ask on our behalf.
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=(), payment=(), interest-cohort=()',
  },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
];

const nextConfig = {
  // `standalone` emits a self-contained server bundle so the runtime Docker
  // image needs no node_modules — smaller image, smaller attack surface.
  //
  // It is enabled only when building the container image: the output step
  // creates symlinks, which Windows refuses without Developer Mode or elevation.
  // Local Windows builds would otherwise fail on EPERM for no benefit, since
  // standalone output matters solely to the Docker runtime stage.
  output: process.env.NEXT_OUTPUT_STANDALONE === '1' ? 'standalone' : undefined,

  reactStrictMode: true,

  // Trailing slashes everywhere, matching the URL architecture in the
  // specification. The choice matters less than the consistency: a canonical
  // that points at a URL which then redirects wastes crawl budget and splits
  // the signals it was meant to consolidate.
  trailingSlash: true,

  // Do not advertise the framework and version to attackers.
  poweredByHeader: false,

  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          ...securityHeaders,
          // Only over HTTPS, and only in production: asserting it from a local
          // http origin would pin a rule against a host developers then cannot
          // reach over http at all.
          ...(isProduction
            ? [
                {
                  key: 'Strict-Transport-Security',
                  value: 'max-age=31536000; includeSubDomains',
                },
              ]
            : []),
        ],
      },
      {
        // The voucher URL *is* the credential — anyone holding the reference
        // can read the booking. A referrer header would hand that reference to
        // every third-party host the page touches, so this one page sends none
        // at all rather than the site-wide origin-only default.
        source: '/:locale/bon/:reference*',
        headers: [
          { key: 'Referrer-Policy', value: 'no-referrer' },
          // Never cached by a proxy or CDN in front of the site: two travellers
          // behind one cache must not be served each other's voucher.
          { key: 'Cache-Control', value: 'private, no-store' },
        ],
      },
    ];
  },
};

export default nextConfig;

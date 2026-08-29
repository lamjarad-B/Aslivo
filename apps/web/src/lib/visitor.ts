import { headers } from 'next/headers';

/**
 * The address of the person this page is being rendered for.
 *
 * Read from the forwarded headers the deployment's proxy sets, and passed on to
 * the API so its per-address budgets count readers rather than counting this
 * container once. Without it every visitor shares one bucket and the site
 * throttles itself as soon as two people browse at the same time.
 *
 * Returns undefined rather than a placeholder when nothing is forwarded — a
 * fabricated address would be worse than none, because the API would then
 * budget a value this process invented.
 */
export async function visitorIp(): Promise<string | undefined> {
  const incoming = await headers();

  // The left-most entry is the original client; the rest are proxies. Which of
  // them is trustworthy is the deployment's business, not this function's —
  // here it is only forwarded, and the API decides what it believes.
  const forwarded = incoming.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }

  return incoming.get('x-real-ip') ?? undefined;
}

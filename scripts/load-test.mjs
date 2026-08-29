#!/usr/bin/env node
/**
 * Load test for ENF-04: p95 under 350 ms.
 *
 * Deliberately not a synthetic microbenchmark. It drives the routes a real
 * visitor hits — the indexable pages a crawler and a traveller both load, and
 * the health probe an orchestrator polls — over HTTP against the running Docker
 * stack, because that is where the numbers mean something. A benchmark against
 * an in-process handler measures the handler; this measures the deployment.
 *
 * Reports p50, p95 and p99 separately. A mean would hide exactly the tail that
 * ENF-04 is about: a page that answers in 40 ms nineteen times out of twenty
 * and 3 seconds on the twentieth has a fine mean and an unusable feel.
 *
 * Usage:
 *   node scripts/load-test.mjs [--connections 20] [--duration 20]
 */

import { performance } from 'node:perf_hooks';

const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) {
  args.set(process.argv[i]?.replace(/^--/, ''), process.argv[i + 1]);
}

const CONNECTIONS = Number(args.get('connections') ?? 20);
const DURATION_S = Number(args.get('duration') ?? 20);

const API_BASE = process.env['LOAD_API_BASE'] ?? 'http://localhost:3101';
const WEB_BASE = process.env['LOAD_WEB_BASE'] ?? 'http://localhost:3100';

/**
 * What a real session touches.
 *
 * Weighted towards the traveller pages because that is what the traffic is:
 * the marketing plan expects search to carry the acquisition, so the indexable
 * pages are the ones whose tail latency decides whether anyone stays.
 */
const TARGETS = [
  { name: 'accueil fr', url: `${WEB_BASE}/fr/`, weight: 4 },
  { name: 'accueil en', url: `${WEB_BASE}/en/`, weight: 2 },
  // /health/live, not under the API prefix: an orchestrator's probe must not
  // break when the API is versioned.
  { name: 'health', url: `${API_BASE}/health/live`, weight: 1 },
];

const plan = TARGETS.flatMap((target) => Array.from({ length: target.weight }, () => target));

/** @type {Map<string, number[]>} */
const samples = new Map(TARGETS.map((target) => [target.name, []]));
let errors = 0;
let requests = 0;

async function worker(deadline) {
  let cursor = Math.floor(Math.random() * plan.length);

  while (performance.now() < deadline) {
    const target = plan[cursor % plan.length];
    cursor += 1;

    const started = performance.now();

    try {
      const response = await fetch(target.url, {
        // Redirects are part of what a visitor experiences: trailingSlash means
        // the root 308s, and a test that skipped it would report a latency
        // nobody actually sees.
        redirect: 'follow',
      });

      // Drain the body. Time-to-first-byte flatters a server that streams
      // slowly, and a traveller waits for the whole page.
      await response.arrayBuffer();

      if (!response.ok) errors += 1;
    } catch {
      errors += 1;
    }

    samples.get(target.name)?.push(performance.now() - started);
    requests += 1;
  }
}

function percentile(values, p) {
  if (values.length === 0) return null;

  const sorted = [...values].sort((a, b) => a - b);
  // Nearest-rank: with a few thousand samples, interpolation adds precision the
  // measurement does not have.
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));

  return sorted[rank - 1];
}

const format = (value) => (value === null ? '—' : `${value.toFixed(0)} ms`);

async function main() {
  console.warn(
    `ENF-04 — ${CONNECTIONS} connexions concurrentes pendant ${DURATION_S} s\n` +
      `API ${API_BASE} · Web ${WEB_BASE}\n`,
  );

  // Warm-up, excluded from the measurement. The first request to a Next.js
  // route compiles and caches it; including that would report a number no
  // returning visitor ever experiences, and would flatter nothing — it makes
  // the result worse and less true at the same time.
  await Promise.all(TARGETS.map((target) => fetch(target.url).then((r) => r.arrayBuffer())));

  const deadline = performance.now() + DURATION_S * 1000;
  await Promise.all(Array.from({ length: CONNECTIONS }, () => worker(deadline)));

  console.warn(
    `${'route'.padEnd(14)}${'n'.padStart(7)}${'p50'.padStart(10)}${'p95'.padStart(10)}${'p99'.padStart(10)}`,
  );
  console.warn('-'.repeat(51));

  let worstP95 = 0;

  for (const [name, values] of samples) {
    const p95 = percentile(values, 95) ?? 0;
    worstP95 = Math.max(worstP95, p95);

    console.warn(
      name.padEnd(14) +
        String(values.length).padStart(7) +
        format(percentile(values, 50)).padStart(10) +
        format(p95).padStart(10) +
        format(percentile(values, 99)).padStart(10),
    );
  }

  const rps = (requests / DURATION_S).toFixed(0);
  console.warn(`\n${requests} requêtes · ${rps} req/s · ${errors} erreurs`);

  const BUDGET_MS = 350;
  const passed = worstP95 <= BUDGET_MS && errors === 0;

  console.warn(
    `\nENF-04 (p95 < ${BUDGET_MS} ms) : ${passed ? 'RESPECTÉ' : 'NON RESPECTÉ'} ` +
      `— pire p95 ${worstP95.toFixed(0)} ms`,
  );

  // Explicit exit, both ways. Node's fetch keeps its connection pool alive for
  // reuse, and those sockets hold the event loop open long after the last
  // measurement — a CI job gating on this would hang rather than fail.
  //
  // Non-zero on failure so it can gate at all: a performance budget nothing
  // enforces is a number in a document.
  process.exit(passed ? 0 : 1);
}

main().catch((error) => {
  console.error('Load test failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});

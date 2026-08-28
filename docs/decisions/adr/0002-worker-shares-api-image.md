# ADR-0002 — The BullMQ worker shares the API codebase and image

- **Status**: Accepted
- **Date**: Phase 1
- **Deciders**: Technical lead

## Context

Substantial background work is planned: hold expiry reaping (Phase 6), compliance expiry checks
(Phase 4), notifications and PDF generation (Phase 10), daily financial reconciliation (Phase 13).

All of it operates on the same domain: availability locks, bookings, the financial ledger,
compliance state. None of it is a different bounded context.

## Decision

The worker lives in `apps/api` with its own entrypoint (`src/main.worker.ts`), and ships in the
**same Docker image** as the API. Only the container command differs.

## Rationale

Workers need the same domain services as the HTTP layer. A separate `apps/worker` would either
duplicate that logic — guaranteeing divergence over time — or require a shared package that would
end up containing most of the domain anyway, leaving an empty shell behind.

One image also means one build, one vulnerability scan, and one artefact to promote between
environments. For a single maintainer, that halves the operational surface.

## Alternatives rejected

| Alternative                     | Why rejected                                                                                                                                                                                 |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Separate `apps/worker`**      | Duplicates domain logic or hollows out into a shell. Divergence between the HTTP and job paths of the same business rule is a realistic and expensive failure.                               |
| **Jobs inside the API process** | A long-running job would compete with request handling for the event loop, jeopardising ENF-04 (p95 < 350 ms). Scaling would also be coupled: more traffic would force more job concurrency. |

## Consequences

- The worker exposes no HTTP port; it is not a request surface.
- `SIGTERM` handling closes the worker gracefully so in-flight jobs finish. For financial jobs,
  abandoning work mid-transaction would be unacceptable.
- Worker replicas stay at one until jobs are proven idempotent under concurrency. Scaling first
  would create duplicate side effects — duplicate notifications today, duplicate ledger entries
  later.
- The image carries the HTTP dependencies even in the worker container. That cost is accepted; it is
  small compared to a divergent second codebase.

# ADR-0004 — Log format is explicit, never inferred from NODE_ENV

- **Status**: Accepted
- **Date**: Phase 1
- **Deciders**: Technical lead

## Context

The logger initially selected pretty-printed output whenever `NODE_ENV === 'development'`. In
containers — which run with `NODE_ENV=development` locally — this crashed the process at startup:
`pino-pretty` is a development-only dependency and is pruned from the runtime image.

The bug revealed a design flaw rather than a missing dependency. `NODE_ENV` describes the _build and
behaviour_ profile; it says nothing about who reads the logs.

## Decision

An explicit `LOG_PRETTY` flag controls output format, defaulting to `0` (structured JSON).
Containers pin it to `0`. If the pretty transport cannot be constructed, the logger **falls back to
JSON** and emits a warning rather than refusing to start.

## Rationale

Containers should emit structured JSON even in development: that is what log collectors read, and
what makes a local reproduction comparable to a production incident. Only a developer running the
process directly wants pretty output — and that is a distinct condition from "not production".

The graceful fallback follows from what logs are for: readable formatting is a convenience, logs
themselves are not. Failing to start because a _formatter_ is missing inverts that priority.

## Alternatives rejected

| Alternative                                    | Why rejected                                                                                              |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| **Ship `pino-pretty` as a runtime dependency** | Puts a development tool in production images to work around a configuration mistake.                      |
| **Keep inferring from `NODE_ENV`**             | Conflates two unrelated concerns and reintroduces the same class of bug whenever an environment is added. |
| **Crash on a missing transport**               | Treats log formatting as more important than service availability.                                        |

## Consequences

- `LOG_PRETTY` is validated by the environment schema like any other setting.
- Container logs are machine-readable by default, which the observability work in Phase 2 builds on.
- Developers running `pnpm dev` outside Docker set `LOG_PRETTY=1` locally.

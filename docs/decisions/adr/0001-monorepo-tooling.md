# ADR-0001 — pnpm workspaces + Turborepo

- **Status**: Accepted
- **Date**: Phase 1
- **Deciders**: Technical lead

## Context

The platform is four products on a shared foundation, maintained long-term by a single developer —
an explicit non-functional requirement (ENF-12). The primary development environment is Windows,
and the workflow is Docker-first.

Tooling has to give dependency-aware task orchestration and caching without becoming a system that
itself needs maintaining.

## Decision

**pnpm workspaces + Turborepo.**

The canonical command interface is `pnpm run <task>`. A `Makefile` is provided as a thin alias with
no logic of its own.

## Rationale

pnpm's content-addressable store keeps installs fast and disk usage low across many workspaces, and
`turbo prune --docker` produces a minimal build context so unrelated package changes do not
invalidate Docker's dependency layer.

Turborepo provides dependency-aware caching for `build`, `lint`, `typecheck` and `test` with
near-zero configuration.

`make` is deliberately **not** the primary interface: it is not available natively on Windows, the
main development environment. Making it canonical would break the actual workflow to satisfy a
convention.

## Alternatives rejected

| Alternative              | Why rejected                                                                                                                                                     |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Nx**                   | Generators, executors and a plugin graph are disproportionate for ten packages maintained by one person. The cognitive load is the cost, not the tooling itself. |
| **npm workspaces alone** | No task orchestration and no caching. Every CI run would redo all work.                                                                                          |
| **Bun workspaces**       | Bun on Windows is less mature, and a system handling money should favour the boring, widely-deployed runtime.                                                    |

## Consequences

- CI installs with `--frozen-lockfile`; the lockfile is the reproducibility mechanism.
- Docker builds use `turbo prune` per application, which requires copying root-level files that the
  prune output omits — notably `tsconfig.base.json`, which every workspace tsconfig extends.
- Adding a workspace is a directory plus a `package.json`; no tooling change is needed.

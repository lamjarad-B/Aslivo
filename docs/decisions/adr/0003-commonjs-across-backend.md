# ADR-0003 — CommonJS across the backend

- **Status**: Accepted
- **Date**: Phase 1
- **Deciders**: Technical lead

## Context

NestJS relies on decorators and `emitDecoratorMetadata`, and its CLI compiles to CommonJS. The
shared packages (`@aslivo/config`, `@aslivo/observability`) are consumed by the API, the worker and
— later — the Next.js app.

The first attempt published the shared packages as ESM (`"type": "module"`). The CommonJS API could
not require them.

## Decision

**CommonJS for the whole backend**: shared packages and `apps/api`. The Next.js app overrides this
with `moduleResolution: "Bundler"`, since it transpiles its own sources.

## Rationale

Mixing module systems inside one workspace is a reliable source of interop failures that surface at
runtime rather than at compile time — the worst possible timing for a system handling payments.

CommonJS is what NestJS itself targets. Choosing it aligns the project with its framework's default
rather than fighting it, which matters for a codebase that must stay maintainable by one person.

## Alternatives rejected

| Alternative                   | Why rejected                                                                                                                                                                |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Dual CJS + ESM packages**   | Doubles the build configuration of every shared package for no benefit: the only consumers are CommonJS.                                                                    |
| **Full ESM including NestJS** | Possible, but decorator and metadata support under ESM remains finicky, and the failure modes are obscure. Not a trade worth making for a solo-maintained financial system. |

## Consequences

- `isolatedModules` is disabled: decorator metadata emit requires full type information.
- Import specifiers keep their `.js` extension, which resolves correctly under CommonJS and would
  keep a future ESM migration mechanical.
- `@typescript-eslint/consistent-type-imports` is disabled for `apps/api`: the rule cannot tell that
  a constructor-injected class must remain a _value_ import, and would rewrite it to `import type`,
  breaking dependency injection at runtime.
- Vitest transforms `apps/api` with SWC rather than esbuild, because esbuild cannot emit
  `design:paramtypes`. Without it, dependency injection silently resolves to `undefined` in tests.

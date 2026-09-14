# Architecture Decision Records

Chaque décision structurante est consignée ici, en anglais, au moment de son implémentation.

Un ADR énonce le contexte, la décision, ses conséquences et **les alternatives écartées avec la
raison de leur rejet**. Un ADR n'est jamais réécrit : s'il est remplacé, il est marqué
`Superseded by ADR-XXXX` et le nouveau prend le relais.

| #                                           | Décision                                                  | Statut   | Phase |
| ------------------------------------------- | --------------------------------------------------------- | -------- | ----- |
| [0001](0001-monorepo-tooling.md)            | pnpm workspaces + Turborepo                               | Accepted | 1     |
| [0002](0002-worker-shares-api-image.md)     | The BullMQ worker shares the API codebase and image       | Accepted | 1     |
| [0003](0003-commonjs-across-backend.md)     | CommonJS across the backend                               | Accepted | 1     |
| [0004](0004-explicit-log-format.md)         | Log format is explicit, never inferred from NODE_ENV      | Accepted | 1     |
| [0005](0005-image-variants-at-upload.md)    | Image renditions are generated at upload, not per request | Accepted | 20    |
| [0006](0006-brand-package-single-source.md) | The charte graphique lives in one package                 | Accepted | 21    |
| [0007](0007-operator-signs-in-by-email.md)  | The operator signs in with an email address               | Accepted | 21    |

Décisions déjà arrêtées en cadrage et à formaliser à leur phase d'implémentation : ORM Drizzle et
immuabilité au niveau base (Phase 2), NestJS + Fastify et Zod comme source unique (Phase 2),
trois SPA séparées (Phase 3), tarification extensible (Phase 5), verrous consultatifs triés
(Phase 6), Next.js RSC-first (Phase 7). Voir
[`../open-questions.md`](../open-questions.md) §D.

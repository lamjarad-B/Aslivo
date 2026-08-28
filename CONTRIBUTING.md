# Contribuer

## Discipline de phase

Le projet avance **phase par phase**, chacune devant être explicitement autorisée avant de
commencer. Voir [`docs/implementation/roadmap.md`](docs/implementation/roadmap.md).

Une phase n'est jamais déclarée terminée si le build échoue, si le typecheck échoue, si les
migrations échouent, si un test critique échoue, si Docker ne démarre pas, ou si une régression
financière ou de jauge est détectée.

**Avant d'implémenter une fonctionnalité**, vérifier qu'elle figure bien dans
[`docs/product/scope.md`](docs/product/scope.md) et non dans
[`docs/product/exclusions.md`](docs/product/exclusions.md). Développer en avance de phase consomme
du temps qui manque au terrain — c'est le scénario d'échec n°1 identifié par les documents de
cadrage.

## Langue

- **Documentation produit et métier** : français, avec la terminologie des documents sources
  (opérateur, hébergement, jauge, conciergerie).
- **Code, commentaires, ADR et messages de commit** : anglais.

## Avant de proposer une modification

```bash
pnpm run format
pnpm run lint
pnpm run typecheck
pnpm run test
pnpm run build
```

La CI exécute la même séquence, plus la construction de la pile Docker et un audit de sécurité.

## Style de code

- TypeScript strict. `any` est une erreur, pas un avertissement.
- Les montants sont des entiers en centimes. Jamais de flottant sur de l'argent.
- Les commentaires expliquent **pourquoi**, pas **quoi**. Un commentaire qui paraphrase le code est
  du bruit ; un commentaire qui documente une contrainte non évidente a de la valeur.
- Les frontières de modules sont réelles : un module ne va pas chercher les internes d'un autre.

## Tests

Aucune fonctionnalité critique n'est livrée sans test. En particulier :

- le verrou de jauge et les scénarios financiers s'exécutent contre un **vrai PostgreSQL**, jamais
  contre un simulacre ;
- chaque bug critique corrigé reçoit un test de non-régression ;
- un test ne doit jamais être déclaré passant sans avoir été exécuté.

## Messages de commit

Format [Conventional Commits](https://www.conventionalcommits.org/) :

```
feat(booking): add hold expiry reaper
fix(payment): serialise ledger balance writes per entity
docs(architecture): record the ORM decision
chore(ci): pin the pnpm version
```

Le corps explique le **pourquoi** lorsque ce n'est pas évident.

## Décisions d'architecture

Toute décision structurante fait l'objet d'un ADR dans
[`docs/decisions/adr/`](docs/decisions/adr/) : choix d'ORM, authentification, stratégie de cache,
stockage, prestataires externes, isolation des modules.

Un ADR énonce le contexte, la décision, ses conséquences et les alternatives écartées **avec la
raison de leur rejet**.

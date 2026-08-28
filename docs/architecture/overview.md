# ASLIVO — Architecture

> Statut : décisions de cadrage (Phase 0). Aucun code n'existe encore. Chaque décision structurante
> sera formalisée en ADR (`docs/decisions/adr/`) au moment de son implémentation.
>
> Périmètre couvert : **V1 + V1.5 + trois extensions V2** (widget marque blanche, message
> pré-arrivée, panier multi-expériences). Voir [`../product/scope.md`](../product/scope.md).

## 1. Principe directeur

**Monolithe modulaire, pas de microservices.** À l'échelle visée — quelques dizaines de milliers de
réservations annuelles, une équipe technique d'une personne — toute autre architecture est une
dette gratuite. Les modules internes ont des frontières nettes et restent extractibles plus tard.

La contrainte structurante n'est pas budgétaire mais **temporelle** : le vrai coût de chaque
fonctionnalité est le temps non consacré au recrutement des opérateurs, qui est le facteur limitant
réel du projet. L'architecture doit donc privilégier systématiquement la simplicité maintenable par
une seule personne (ENF-12).

## 2. Vue d'ensemble

```
┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐
│  Site VOY    │  │  Espace PRO  │  │ Conciergerie │  │  Back-office │
│  Next.js 15  │  │  React+Vite  │  │  React+Vite  │  │  React+Vite  │
│  RSC + PWA   │  │  responsive  │  │   tablette   │  │              │
└──────┬───────┘  └──────┬───────┘  └──────┬───────┘  └──────┬───────┘
       └─────────────────┴─────────────────┴─────────────────┘
                              │ HTTPS / JSON  (/api/v1)
                    ┌─────────▼──────────┐
                    │   API (NestJS +    │   modules :
                    │      Fastify)      │   auth · catalog · inventory
                    │                    │   booking · payment · voucher
                    │                    │   payout · compliance
                    │                    │   notification · admin
                    └──┬──────┬──────┬───┘
                       │      │      │
        ┌──────────────▼┐  ┌──▼───┐  ┌▼─────────────────┐
        │  PostgreSQL 16│  │Redis │  │ Worker (BullMQ)  │
        │   + PostGIS   │  │cache │  │  même image API  │
        │               │  │verrou│  │  notifications   │
        └───────────────┘  └──────┘  │  règlements, PDF │
                                     │  conformité      │
                                     └────────┬─────────┘
                        ┌─────────────────────┴───────────┐
                        │  Adaptateurs externes           │
                        │  (interface + simulateur local) │
                        │  Paiement : CMI · intl.         │
                        │  WhatsApp Business API          │
                        │  Courriel transactionnel        │
                        │  Stockage objet S3 · CDN        │
                        │  Cartographie                   │
                        └─────────────────────────────────┘
```

## 3. Pile technique retenue

Les choix ci-dessous ont été réexaminés indépendamment des suggestions initiales. Lorsqu'ils
s'écartent d'une recommandation par défaut, la justification est explicite.

| Couche                | Choix                                                                 | Justification                                                                                                                                                                                                    |
| --------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Site voyageur         | **Next.js 15**, App Router, RSC-first, ISR                            | Le référencement est le premier canal ; chaque fiche doit être indexable sans JS. Retenu face à Astro car `packages/ui` doit être partagé avec les trois SPA React — argument décisif pour un mainteneur unique. |
| PWA                   | Service worker, manifeste, cache du bon d'échange                     | ENF-06 : fonctionnement en connexion dégradée                                                                                                                                                                    |
| PRO / CONC / ADM      | **React 19 + Vite + TanStack Query + TanStack Table**                 | Applications internes : pas de besoin SEO, build rapide, SPA                                                                                                                                                     |
| Composants            | **Tailwind CSS + composants headless accessibles**                    | Vitesse, cohérence, pas de dépendance lourde                                                                                                                                                                     |
| API                   | **NestJS (Node 22 LTS) + adaptateur Fastify**                         | NestJS impose _structurellement_ les frontières de modules exigées par l'architecture modulaire. Fastify plutôt qu'Express pour tenir ENF-04 (p95 < 350 ms).                                                     |
| Validation            | **Zod 4**, source unique dans `packages/contracts`, pont `nestjs-zod` | Une seule définition de schéma partagée front/back. Retenu face à `class-validator`, qui imposerait de dupliquer les schémas côté clients.                                                                       |
| Base de données       | **PostgreSQL 16 + PostGIS**                                           | Transactionnel, JSONB, recherche par distance (PostGIS indispensable pour CONC « trié par distance »)                                                                                                            |
| ORM                   | **Drizzle**                                                           | Voir §4 — décision structurante                                                                                                                                                                                  |
| Cache, verrous, files | **Redis + BullMQ**                                                    | Sessions, files asynchrones, tâches planifiées                                                                                                                                                                   |
| Recherche             | **PostgreSQL full-text** (`pg_trgm`, `unaccent`)                      | Catalogue initial de 250 fiches ; Typesense n'est justifié qu'au-delà de 2 000 (dette V2 documentée)                                                                                                             |
| Médias                | Stockage objet S3-compatible + traitement d'images + CDN              | Le poids des images est le premier facteur de perte de référencement                                                                                                                                             |
| Documents PDF         | **`@react-pdf/renderer`, généré en asynchrone**                       | Voir §7 — écart délibéré et justifié par rapport à la spec                                                                                                                                                       |
| Logs                  | **Pino** (JSON structuré, redaction PII native)                       | Plus rapide que Winston, meilleure API de masquage                                                                                                                                                               |
| Supervision           | Sentry + journaux structurés + supervision de disponibilité           | Détection avant le client                                                                                                                                                                                        |
| Monorepo              | **pnpm workspaces + Turborepo**                                       | Voir §4                                                                                                                                                                                                          |
| CI                    | GitHub Actions                                                        | Lint, tests, build, déploiement                                                                                                                                                                                  |

## 4. Décisions structurantes

### 4.1 ORM — Drizzle (et non Prisma)

Le chemin de code qui définit ce projet est un `SELECT ... FOR UPDATE` écrit à la main dans une
transaction. Drizzle est un constructeur de requêtes de forme SQL où le SQL brut et
`.for('update')` sont natifs, pas une échappatoire greffée sur un client généré.

Le facteur décisif est **PostGIS** : Prisma n'a pas de type géométrique natif, ce qui force des
champs `Unsupported("geography(Point,4326)")` invisibles au client généré et ignorés
silencieusement par Prisma Migrate. Toutes les lectures/écritures géographiques redeviendraient du
SQL brut — on paierait le coût du DSL Prisma sans obtenir le typage là où il compte. Troisième
argument : les migrations Drizzle sont des fichiers SQL simples et éditables à la main, ce qui est
indispensable pour ajouter les `REVOKE` et triggers append-only (§4.4).

**Risques à documenter en ADR** : écosystème et documentation plus minces que Prisma (prévoir du
temps sur les aspérités) ; le type `geography` doit être défini une seule fois via `customType`
dans `packages/database` pour que la gestion du SRID ne soit pas redécouverte plus tard.

### 4.2 Monorepo — pnpm workspaces + Turborepo

pnpm offre un support Windows et Docker mature (store adressable par contenu, `pnpm deploy
--filter` pour des images multi-stage légères), ce qui compte pour un environnement de
développement Windows et un flux Docker-first. Turborepo apporte le cache de tâches conscient des
dépendances sans la lourdeur de Nx (générateurs, graphe de plugins), disproportionnée pour une
dizaine de packages maintenus par une personne.

**Interface de commandes** : l'interface canonique est **`pnpm run <tâche>`**, identique sur
Windows, macOS et Linux. Un `Makefile` est fourni en simple alias pour les utilisateurs Unix et la
CI — `make` n'étant pas disponible nativement sous Windows, il ne peut pas être l'interface
principale.

### 4.3 Frontières de packages

```
apps/
  web/          Site voyageur (Next.js 15)
  api/          API NestJS + entrypoint worker BullMQ (même base de code)
  pro/          Espace opérateur (React + Vite)
  concierge/    Module conciergerie (React + Vite)
  admin/        Back-office (React + Vite)

packages/
  contracts/    Schémas Zod, DTO, types partagés front/back, génération OpenAPI
  database/     Schéma Drizzle, migrations, dépôts (dont AvailabilityRepository)
  domain/       Logique métier pure : tarification, commissions, machines à états
  integrations/ Adaptateurs externes : payments/ · messaging/ · storage/
  i18n/         Dictionnaires, formatage localisé, utilitaires de locale
  seo/          Générateurs de métadonnées, JSON-LD, sitemaps, canonical/hreflang
  ui/           Composants partagés (Tailwind + headless)
  config/       Configuration typée, chargement et validation d'environnement
  testing/      Fixtures, utilitaires de test, harnais de concurrence
  observability/ Logger Pino, corrélation, métriques, redaction

infra/
  docker/       Dockerfiles, compose (dev · test · production)
  scripts/      Migrations contrôlées, seed, sauvegarde/restauration

docs/           Voir l'index du dépôt
```

**Ajout par rapport à la liste initiale : `packages/integrations`.** Tous les adaptateurs externes
suivent le même motif « interface + simulateur local + tests contractuels » (`PaymentProvider`,
WhatsApp, courriel, stockage S3) et sont consommés à la fois par l'API et par les workers. Ils ne
sont ni de la logique pure (`domain`) ni de la persistance (`database`). Un package unique à
sous-dossiers est plus maintenable pour un développeur seul que `payments` + `notifications`
séparés ; la scission ne se fera que si une famille d'adaptateurs le justifie réellement.

**Worker BullMQ** : hébergé dans `apps/api` avec un entrypoint distinct (`main.worker.ts`) et la
même image Docker lancée avec un `CMD` différent. Le worker a besoin des mêmes services de domaine
que l'API ; les dupliquer dans un `apps/worker` séparé créerait une divergence certaine.

### 4.4 Immuabilité des journaux financiers et d'audit

Les tables `booking_events`, `ledger_entries`, `audit_log` et `payment_webhooks` sont strictement
append-only. Cette contrainte est appliquée **au niveau base de données**, pas seulement
applicatif :

- Deux rôles Postgres : `migration_role` (privilégié, utilisé uniquement par le lanceur de
  migrations) et `app_role` (restreint, utilisé par l'API et les workers en exécution).
- `REVOKE UPDATE, DELETE ON <table> FROM app_role` — l'application ne _peut physiquement pas_
  muter l'historique, même en cas de bug.
- Un trigger `BEFORE UPDATE OR DELETE` levant une exception, en défense en profondeur : protège
  d'une erreur de `GRANT` future et documente l'invariant par un message d'erreur clair.

La discipline applicative seule (« on n'appellera pas `.update()` ») est **explicitement rejetée** :
elle n'est pas contraignante et une seule erreur corrompt silencieusement la piste d'audit.

**Correction d'une contradiction de la spécification** : `payment_webhooks` est déclaré append-only
(§5.8) tout en portant des colonnes `processed_at` et `error` qui impliquent une mise à jour après
traitement. Résolution retenue : scinder en deux tables — `payment_webhooks` (preuve brute
strictement immuable : provider, `event_id` unique, payload, validité de signature, horodatage de
réception) et `payment_webhook_processing` (état mutable du traitement : tentatives, succès,
erreur). La preuve reste inaltérable, l'état de traitement reste modifiable.

### 4.5 Montants monétaires

Tous les montants sont des **entiers en centimes**, jamais de flottants.

**Précision indispensable** : `integer` (int4) plafonne à 2 147 483 647 centimes ≈ 21,5 M MAD. Or
le volume d'affaires cible de l'exercice 3 atteint 42,16 M MAD, soit 4,2 milliards de centimes.

- Montants **unitaires** (par réservation, par ligne) : `integer` — suffisant (panier maximum
  documenté : 40 000 MAD = 4 M centimes).
- Montants **agrégés ou de solde** (`payout_batches.total_cents`,
  `ledger_entries.balance_after_cents`, totaux de rapports) : **`bigint` obligatoire**.

Côté TypeScript, `node-postgres` renvoie les `bigint` sous forme de chaîne par défaut : la
politique de conversion doit être définie une seule fois dans `packages/database` et testée.

### 4.6 Commandes et modèle financier — anticipation obligatoire

Le panier multi-expériences (Phase 19) transforme « une réservation = une expérience » en « une
commande = N réservations chez N opérateurs », avec répartition du paiement, annulations et
remboursements partiels. Non anticipé, il impose une réécriture complète de la couche
paiement/registre. Le modèle ci-dessous est donc construit **dès la Phase 2**, même si la V1 ne crée
que des commandes à un seul article.

**Principe : les découpages vivent sur la ligne, le mouvement d'argent vit sur la commande.**

- Table **`orders`** — `id`, `reference` unique (code client), `customer_id`, `source`, `channel`,
  `hotel_id`, `status`, `currency_displayed`, `fx_rate`, `payment_method`,
  `gross_amount_cents bigint`, `discount_amount_cents bigint`, horodatage.
- `bookings` gagne `order_id NOT NULL` et **conserve sa propre `reference`** : c'est le code du bon
  d'échange, scanné par expérience. **Ne jamais fusionner les deux références.**
- `bookings` porte **`commission_channel`** et **`commission_rate_bps`**, figés à la confirmation.
  Le `channel` de la commande décrit le contexte d'acquisition ; le `commission_channel` de la ligne
  décrit ce que le taux suit. Un panier saisi via le lien de l'opérateur A contenant une expérience
  de l'opérateur B a besoin des deux — c'est exactement la règle anti-contournement RG-203, et elle
  est inexprimable avec une seule colonne.
- Les **paiements s'attachent à `order_id`**, jamais à `booking_id`.
- `refunds(id, payment_id, booking_id NULL, amount_cents, reason)` — `booking_id` renseigné =
  remboursement imputé à un opérateur ; `NULL` = geste commercial réparti au prorata de
  `bookings.gross_amount_cents`.

Les règlements regroupent les `ledger_entries` par `entity_id` : une commande à trois opérateurs se
répartit sans logique supplémentaire, chaque `booking` portant déjà son `operator_id`.

**Défaut latent du schéma source, corrigé** : `ledger_entries.balance_after_cents` exige une
sérialisation par entité. Deux insertions concurrentes pour le même opérateur liraient le même solde
antérieur et écriraient deux `balance_after` identiques — corruption silencieuse d'un registre
append-only, donc irréparable. Une table **`entity_balances(entity_type, entity_id,
balance_cents bigint)`** est verrouillée `FOR UPDATE` à l'intérieur de chaque écriture de registre.

**Valeurs de `ledger_entry_type` à réserver dès la Phase 2** : les six d'origine (`SALE`,
`COMMISSION`, `REFUND`, `PAYOUT`, `CASH_OFFSET`, `ADJUSTMENT`) plus `DISCOUNT`, `REBATE`
(rétrocession hôtelière — à ne pas confondre avec `COMMISSION`), `SUBSCRIPTION`, `CHARGEBACK`,
`FEE`, `FX_DIFF`, `REVERSAL`.

Colonnes du registre qui doivent exister en Phase 2 parce que leur valeur doit être rétroactivement
correcte : `order_id`, `related_entry_id uuid NULL` (appariement des contre-passations),
`metadata jsonb`, `currency char(3)`.

> `ADD COLUMN` et `ALTER TYPE ... ADD VALUE` sont du DDL et ne sont **pas** bloqués par les triggers
> `BEFORE UPDATE/DELETE`. Seul le **remplissage rétroactif** d'une colonne ajoutée est impossible.
> Ce sont donc uniquement les colonnes à valeur rétroactivement significative qui doivent exister
> dès le départ.

**Absorption des remises.** Le règlement opérateur se calcule sur `operator_amount_cents` et doit
rester indépendant des remises. Écritures d'une vente remisée : `SALE` crédit opérateur (montant
plein), `COMMISSION` débit opérateur, `DISCOUNT` débit **plateforme**. La marge plateforme =
commission − remise ; le calcul opérateur ne change jamais. Le cofinancement éventuel passe par
`promotions(funded_by PLATFORM|OPERATOR|SHARED, operator_funded_bps)`.

**Énumérations à réserver.** `channel` = `WEB`, `CONCIERGE`, `ADMIN`, `WIDGET`, `API`, `KIOSK` ;
`source` = les sept d'origine plus `PRE_ARRIVAL`, `EMAIL`, `QR_ONSITE`. Réserver une valeur ne coûte
rien et évite une migration ; implémenter la fonctionnalité correspondante hors périmètre est
interdit.

**Traitement du widget** (Phase 18) : `source = HOTEL`, `channel = WIDGET`, `hotel_id` renseigné,
commission au **taux standard en ligne, sans rétrocession** — le taux suit bien le canal, et la
valeur pour l'hébergement est déjà captée par son abonnement mensuel. Cumuler abonnement et
rétrocession paierait deux fois la même acquisition. Pour supprimer l'arbitrage,
`hotels.billing_model enum('COMMISSION_REBATE','SUBSCRIPTION')` rend les deux modèles exclusifs par
contrat, choisis une fois et non par réservation.

### 4.7 Tarification extensible sans moteur de règles

La V1 reste simple, mais sa forme doit absorber le tarif résident, la saisonnalité, les surcharges
par date et les codes promotionnels (Phase 17) sans migration destructrice. Trois ajustements
suffisent :

- `pricing_rules.audience` (`STANDARD`, `RESIDENT_MA`) — le tarif résident devient des **lignes**,
  pas du schéma.
- `pricing_rules.priority`, et `validity daterange` en remplacement de `valid_from`/`valid_to`, avec
  `EXCLUDE USING gist (experience_id WITH =, audience WITH =, validity WITH &&)`. Sans cette
  contrainte, deux règles saisonnières qui se chevauchent rendent la résolution ambiguë.
- **`bookings.price_breakdown jsonb NOT NULL`** — instantané du devis résolu (base, palier,
  surcharge, lignes de remise). C'est le véritable levier de compatibilité ascendante : les
  nouveautés s'ajoutent comme clés, et une réservation historique n'est jamais recalculée.

La résolution reste une fonction unique `resolvePrice(experienceId, date, pax, audience)`. Aucun
moteur de règles généraliste en V1.

### 4.8 Verrou de jauge — la brique la plus critique

La surréservation est la faute la plus grave d'une plateforme d'activités. Toute la logique de
concurrence est encapsulée dans une classe dépôt dédiée — `AvailabilityRepository` dans
`packages/database` — chacune de ses méthodes ouvrant une transaction Drizzle et émettant du SQL
brut. Concentrer le seul chemin réellement critique en concurrence dans une surface réduite et
testable indépendamment vaut mieux que de disperser du SQL brut dans les services.

Disponibilité calculée :

```
available = capacity_total - capacity_held - capacity_booked - capacity_external
```

**Conception ouverte aux ressources partagées (Phase 17).** Ordonner les verrous par clé primaire
serait un piège : en Phase 17, une réservation devra verrouiller un créneau _et_ une ou plusieurs
ressources partagées, et deux réservations concurrentes sur des expériences différentes pourraient
les acquérir dans des ordres opposés — interblocage. Le dépôt expose donc, **dès la Phase 6**, une
signature ensembliste :

```ts
acquireCapacity(tx, targets: { kind: 'SLOT' | 'RESOURCE'; id: string }[], pax)
```

Chaque cible est convertie en clé `bigint`
(`('x' || substr(md5(kind || ':' || id), 1, 16))::bit(64)::bigint`), les clés sont **triées**, puis
`pg_advisory_xact_lock` est pris dans cet ordre global avant le `SELECT ... FOR UPDATE` sur la ligne
de créneau. L'ordre trié global rend l'interblocage impossible quelles que soient les expériences en
concurrence, et les verrous `_xact_` se libèrent automatiquement au commit ou au rollback — aucune
fuite possible.

En V1 le tableau ne contient qu'un élément. La Phase 17 y pousse les ressources partagées **sans
toucher au chemin de concurrence déjà prouvé par le test des 200 requêtes**.

**Table `capacity_holds`.** Le pseudo-code de la spécification (§7.1) insère un « hold » alors
qu'aucune table correspondante ne figure au schéma (§5.3). Sa forme tient compte du panier :
`booking_id NOT NULL` **casserait le panier multi-expériences**, puisqu'on bloque plusieurs créneaux
avant qu'aucune réservation n'existe.

```sql
capacity_holds (
  id, slot_id,
  order_id   uuid NULL,   -- renseigné pendant la constitution du panier
  booking_id uuid NULL,   -- renseigné à la matérialisation de la ligne
  pax, idempotency_key,
  expires_at  timestamptz NOT NULL,
  released_at timestamptz
)
-- index partiel : WHERE released_at IS NULL
```

Le garde `released_at IS NULL`, évalué dans la transaction, garantit l'idempotence du job de
libération (pas de double décrément de `capacity_held`).

**Garde-fous en base, dès la Phase 6** :
`CHECK (capacity_held + capacity_booked + capacity_external <= capacity_total)`, et un job nocturne
recalculant les compteurs depuis les holds et les réservations pour détecter toute dérive.

**Course non traitée par la spécification, à couvrir explicitement** : le job de libération peut
libérer une place juste avant l'arrivée d'un webhook de paiement tardif. La confirmation doit donc
**revalider la disponibilité** dans sa propre transaction `FOR UPDATE` ; si la place n'est plus
disponible, déclencher remboursement et notification plutôt que de créer une surréservation.

**Test canonique (critère d'acceptation n°5)** : exécuté contre un vrai PostgreSQL dockerisé,
jamais mocké. 200 requêtes concurrentes sur un créneau de 12 places doivent produire exactement
12 holds accordés et 188 rejets propres (409, aucun 500, aucune écriture partielle) ; puis, après
confirmation, `capacity_booked = 12` et `capacity_held = 0`, sans jamais
`capacity_booked > capacity_total`. Un test compagnon couvre la libération correcte de
`capacity_held` par le reaper sous concurrence.

## 5. Machines à états

Chaque changement d'état est validé, atomique, autorisé selon le rôle, journalisé, générateur des
écritures financières nécessaires, et rejouable ou idempotent lorsque requis. Machines à états
explicites pour : réservation, paiement, exécution, remboursement, règlement opérateur, conformité,
publication d'expérience.

## 6. Intégrations externes

Aucun identifiant de production n'est disponible au démarrage. Chaque intégration suit le même
motif :

1. une interface stable dans `packages/integrations` ;
2. un simulateur local fidèle, utilisé en développement et en test ;
3. des tests contractuels vérifiant que tout adaptateur respecte l'interface ;
4. une documentation explicite des variables d'environnement à renseigner ;
5. un statut visible **« intégration réelle en attente »**.

| Intégration                           | Statut V1                                                      | Délai externe  |
| ------------------------------------- | -------------------------------------------------------------- | -------------- |
| CMI (cartes marocaines)               | Interface + simulateur ; dossier à instruire                   | 3 à 8 semaines |
| Passerelle internationale             | Interface + simulateur                                         | —              |
| WhatsApp Business API                 | Interface + simulateur ; modèles à faire approuver             | 4 à 6 semaines |
| Courriel transactionnel               | Interface + capture locale (Mailpit)                           | —              |
| Stockage objet                        | MinIO en local, S3-compatible en production                    | —              |
| Cartographie                          | MapLibre + fond de carte à quota gratuit                       | —              |
| Portefeuilles électroniques marocains | Phase 20 — nouvel adaptateur `PaymentProvider`, aucune refonte | —              |

**Interdiction absolue** : ne jamais simuler qu'une intégration réelle est terminée, ni inventer le
contrat d'API d'un prestataire externe.

## 7. Écart délibéré par rapport à la spécification — génération PDF

La spécification accepte une génération PDF **synchrone** en V1, avec un passage en file
asynchrone inscrit comme dette planifiée (4 j de reprise).

**Décision retenue : génération asynchrone via BullMQ dès la V1, avec `@react-pdf/renderer`.**
Justification : BullMQ est déjà présent dans l'architecture, la faire asynchrone d'emblée ne coûte
quasiment rien et supprime une dette connue. Surtout, `@react-pdf/renderer` élimine toute
dépendance à Chromium/Puppeteer dans l'image du worker (≈ 300 Mo économisés et une surface de
maintenance en moins), ce qui compte pour un mainteneur unique.

Cet écart ne dégrade pas l'expérience : le bon d'échange reste disponible immédiatement sous forme
de **page HTML mise en cache par le service worker** (mécanisme n°2 des trois prévus par la spec),
le PDF étant une pièce jointe courriel/WhatsApp — canal intrinsèquement asynchrone.

## 8. Contraintes non négociables héritées des spécifications

Cinq briques ne peuvent pas être reportées, car les reporter coûterait une réécriture :

1. Le moteur de disponibilités et le verrou de jauge.
2. Le rendu serveur et les pages indexables.
3. Les champs `source` et `channel` sur chaque réservation.
4. Le registre financier en écriture seule.
5. Le contrôle automatisé des dates d'expiration des agréments et assurances (exigence
   réglementaire, pas de confort).

Voir [`v2-readiness.md`](v2-readiness.md) pour les éléments de préparation V2 autorisés en V1.

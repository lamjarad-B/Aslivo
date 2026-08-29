# ASLIVO — Décisions ouvertes et contradictions identifiées

> Établi en Phase 0 par lecture croisée des cinq documents de référence. Chaque point reçoit une
> **résolution par défaut prudente** permettant de démarrer ; aucun n'est bloquant.
>
> Ordre de priorité appliqué en cas de contradiction : cahier des charges (exigences et critères
> d'acceptation V1) > spécifications techniques V1 > règles de gestion > exigences non
> fonctionnelles > business plan > spécifications V2. Le plan marketing, ajouté après le cadrage
> initial, est traité comme une source de contraintes opérationnelles postérieure : lorsqu'il
> contredit un document plus ancien sur un point que la révision d'août 2026 du business plan
> confirme, c'est la version la plus récente qui prime (voir B6).

---

> **Statut de chaque question :** voir [`questions-status.md`](questions-status.md). Ce document-ci
> conserve le constat et le raisonnement ; celui-là dit ce qui est tranché, ce qui est en attente et
> ce qui reste ouvert.

## A. Contradictions internes aux spécifications

### A1. `payment_webhooks` déclaré append-only mais porteur de colonnes mutables

**Constat.** Spec V1 §5.8 range `payment_webhooks` parmi les tables append-only (« insertion seule,
jamais d'UPDATE ni de DELETE »). Or le schéma §5.6 lui donne les colonnes `processed_at
timestamptz` et `error text`, qui impliquent nécessairement une mise à jour après traitement.

**Impact.** Contradiction bloquante au moment d'implémenter l'immuabilité au niveau base (`REVOKE
UPDATE`), car le traitement légitime des webhooks échouerait.

**Résolution retenue.** Scinder en deux tables :

- `payment_webhooks` — preuve brute **strictement immuable** : `id`, `provider`, `event_id`
  (unique), `payload jsonb`, `signature_valid`, `received_at` ;
- `payment_webhook_processing` — état mutable : `webhook_id`, `attempts`, `processed_at`, `error`,
  `status`.

L'alternative (autoriser un `GRANT UPDATE (processed_at, error)` au niveau colonne) est
techniquement possible sous PostgreSQL mais affaiblit l'invariant et le rend implicite. La scission
préserve l'immuabilité réelle de la preuve, qui est l'intention de la règle.

**À trancher définitivement en** Phase 2 (modèle de données).

---

### A2. Débordement d'`integer` sur les colonnes monétaires agrégées

**Constat.** La spec prescrit `int` pour tous les montants en centimes. Or `integer` (int4)
plafonne à 2 147 483 647 centimes ≈ **21,5 M MAD**, tandis que le business plan vise un volume
d'affaires de **42,16 M MAD** en exercice 3 (4,2 milliards de centimes).

**Impact.** Débordement silencieux ou erreur en écriture sur les colonnes de solde et d'agrégat, en
production, sur des tables append-only — une migration `integer → bigint` y serait une opération à
risque élevé.

**Résolution retenue.**

- Montants **unitaires** (par réservation, par ligne de tarif) : `integer` — le panier maximum
  documenté est de 40 000 MAD = 4 M centimes, largement dans les bornes.
- Montants **agrégés ou de solde** (`payout_batches.total_cents`,
  `ledger_entries.balance_after_cents`, totaux de rapports) : **`bigint`**.
- Politique de conversion `bigint` → TypeScript définie une seule fois dans `packages/database`
  et couverte par des tests (`node-postgres` renvoie les `bigint` en chaîne par défaut).

**À trancher définitivement en** Phase 2.

---

### A3. Table de holds implicite, absente du schéma

**Constat.** Le pseudo-code du verrou de jauge (Spec V1 §7.1) exécute `INSERT hold(booking_id,
slot_id, pax, expires_at = now() + 15 min)`, mais aucune table de holds ne figure au schéma des
disponibilités (§5.3), qui ne comporte que le compteur `availability_slots.capacity_held`.

**Impact.** Sans table dédiée, le job de libération ne peut pas identifier _quels_ holds ont expiré,
seulement qu'un compteur est non nul — rendant la libération impossible à implémenter correctement.

**Résolution retenue.** Définir explicitement une table `capacity_holds`. Sa forme tient compte du
panier multi-expériences (Phase 19) : un `booking_id NOT NULL` **casserait le panier**, puisqu'on
bloque plusieurs créneaux avant qu'aucune réservation n'existe.

```sql
capacity_holds (
  id, slot_id,
  order_id   uuid NULL,   -- renseigné pendant la constitution du panier
  booking_id uuid NULL,   -- renseigné à la matérialisation de la ligne
  pax, idempotency_key,
  expires_at  timestamptz NOT NULL,
  released_at timestamptz -- NULL tant que le hold est actif
)
-- index partiel : WHERE released_at IS NULL
```

Le garde `released_at IS NULL`, évalué dans la transaction, garantit l'idempotence du job de
libération (pas de double décrément de `capacity_held`).

**À trancher définitivement en** Phase 2 (création de la table) et Phase 6 (logique de libération).

---

### A4. Course « hold expiré / confirmation de paiement tardive »

**Constat.** Non traité par les spécifications. Le job de libération s'exécute toutes les 60
secondes ; un webhook de paiement peut arriver juste après la libération d'un hold expiré.

**Impact.** Risque de surréservation — précisément le mode d'échec que RG-120 et le critère
d'acceptation n°5 interdisent.

**Résolution retenue.** La confirmation de paiement **revalide la disponibilité** dans sa propre
transaction `FOR UPDATE`. Si la place n'est plus disponible : ne pas créer la réservation,
déclencher un remboursement automatique, alerter l'équipe opérations et notifier le client (avec
proposition de report). Ce chemin est couvert par un test dédié.

**À trancher définitivement en** Phases 6 et 9.

---

## B. Zones grises fonctionnelles

### B1. Règlement des commissions hôtelières en V1

**Constat.** RG-231 exige une rétrocession tracée, versée **par virement sur le compte de
l'établissement**, jamais au salarié. Mais le tableau de bord établissement incluant le
« calendrier de règlement » (EF-237) est explicitement **V1.5**. La V1 dispose donc de l'obligation
sans l'outil de suivi côté hébergement.

**Résolution retenue.** La V1 :

- calcule et enregistre les écritures de commission de chaque réservation conciergerie dans
  `ledger_entries` avec `entity_type = HOTEL` (déjà prévu au schéma V1) ;
- permet le suivi, l'export et le déclenchement manuel du règlement depuis le back-office
  (EF-297, qui est bien V1) ;
- n'implémente **pas** de workflow automatisé de lots de règlement hôtelier analogue à
  `payout_batches` côté opérateur.

L'obligation contractuelle est donc tenue et traçable ; seule l'automatisation de l'ordonnancement
est reportée avec EF-237.

**À confirmer par le porteur** : ce niveau d'automatisation est-il suffisant pour les 45
établissements de l'exercice 1 ?

---

### B2. Mécanisme de l'empreinte de carte au-delà de 1 500 MAD (RG-163)

**Constat.** RG-163 exige « une empreinte de carte ou une caution » pour un paiement sur place
supérieur à 1 500 MAD, afin de limiter les défections. Le mécanisme technique n'est décrit nulle
part, et les identifiants des passerelles ne sont pas disponibles.

**Résolution retenue.** Deux voies, seuil configurable :

1. Pré-autorisation carte via l'interface `PaymentProvider` lorsque la passerelle le permet pour le
   canal concerné ;
2. À défaut, mise en attente de la réservation pour vérification manuelle en back-office au-delà du
   seuil.

**À affiner en** Phase 9, une fois les capacités réelles de la passerelle internationale connues.

---

### B3. « Feuille de route consultable hors ligne » pour l'espace opérateur

**Constat.** ENF-06 exige que « bon d'échange **et feuille de route** » soient consultables hors
ligne. Or l'espace opérateur est explicitement « Web responsive » en V1, sans PWA (Spec V1 §2.1),
et §7.5 ne décrit de mécanismes hors ligne (PDF, cache service worker, code court) que pour le bon
d'échange voyageur.

**Résolution retenue.** L'exigence est satisfaite par l'**export et l'impression PDF** de la feuille
de route (EF-204, bien V1), et non par un service worker complet côté PRO. C'est cohérent avec la
Spec V2 §4.1, qui identifie la « feuille de route consultable sans connexion » comme un besoin
_dégradé en web_ justifiant l'application mobile professionnelle en V2 — confirmant qu'un hors
ligne natif n'est pas attendu en V1.

**À confirmer par le porteur** : un PDF téléchargé le matin est-il acceptable comme mode dégradé
pour les guides en montagne ?

---

### B4. Interprétation du prix stocké

**Constat.** Le schéma ne comporte qu'un `price_adult_cents` par règle de tarification, sans
distinguer prix client et prix net opérateur.

**Résolution retenue.** Le prix stocké **est le prix client final TTC affiché**. La part opérateur
en est dérivée par `commission_rate`. Cette lecture est cohérente avec RG-004 (« le prix affiché est
le prix final, toutes taxes et commissions comprises »), RG-005 (« la commission étant incluse dans
le prix client ») et l'exemple chiffré du business plan §10.3 (620 MAD encaissés → 496 MAD reversés
à 80 %). Considéré comme non ambigu ; consigné pour mémoire.

---

### B5. Périmètre exact de l'arabe côté opérateur

**Constat.** EF-321 exige l'interface opérateur « en français et en arabe, niveau de langue
simple ». La mise en page RTL complète est explicitement V2 (EF-324), mais ne concerne
littéralement que l'interface _voyageur_. Le degré de support directionnel attendu côté PRO en V1
n'est pas précisé.

**Résolution retenue.** Livrer les traductions arabes de l'interface opérateur avec un support
directionnel **fonctionnel mais non exhaustif** : `dir="rtl"` sur les zones de contenu textuel,
propriétés CSS logiques (`margin-inline`, `padding-inline`) utilisées systématiquement dès le
départ pour que le passage en RTL complet ne coûte pas une refonte. Pas d'audit RTL formel ni de
retouche pixel des composants complexes en V1.

Ce choix rend l'exigence tenable sans empiéter sur le budget de 12 jours de l'arabe RTL V2.

**À confirmer par le porteur.**

---

---

### B6. Charte photographique — contradiction entre RG-103 et la révision du business plan

**Constat.** RG-103 exige « minimum 5 photographies par expérience, dont au moins 3 **produites** ou
validées par Aslivo ». Or la révision d'août 2026 du business plan supprime **intégralement** le
poste de production photographique et vidéo (−520 000 MAD, « les visuels étant désormais fournis par
les opérateurs »), et le plan marketing §4.4 chiffre ce poste à **0 MAD** en confirmant que la prise
de vue est assurée par le photographe de l'opérateur.

**Impact.** Si RG-103 était appliqué littéralement, aucune expérience ne serait publiable, puisque
aucun budget ni aucune ressource ne permet de produire des visuels.

**Résolution retenue.** La lecture « produites » est **superseded** par la révision la plus récente.
Les visuels sont fournis par l'opérateur ; Aslivo **fixe le standard, curate, retouche et exerce un
droit de refus** — ce que le business plan §7 nomme la « charte photographique opposable » et
identifie comme l'une des sept innovations du projet.

Traduction technique en Phase 4 : contrôles automatiques à la soumission (nombre minimal de clichés,
résolution, cadrage horizontal **et** vertical, absence de filigrane ou de logo), plus un workflow
de refus motivé traçable. Le différenciateur n'est pas de produire les images, c'est d'avoir un
droit de refus **et de l'exercer**.

**Point de vigilance signalé par le plan marketing** : il n'existe désormais aucun budget de
rattrapage visuel. Si le taux de conversion reste sous 1,2 % à M6 alors que les autres indicateurs
sont au vert, la cause la plus probable est visuelle — le premier arbitrage à rouvrir est le
financement d'un reportage professionnel sur les vingt expériences de tête (≈ 24 000 MAD).

---

### B7. Classement contradictoire d'EF-128 (gestion des ressources)

**Constat.** Le cahier des charges classe EF-128 (gestion des ressources véhicules/guides/
équipements avec détection automatique des conflits) en **V2**, tandis que les spécifications
techniques V2 §2.5 décrivent le module complet — tables `resources` et `resource_allocations`,
détection automatique des conflits, vue calendaire, affectation guide et véhicule — en **V1.5**,
chiffré à 16 jours.

**Résolution retenue.** Suivre les spécifications techniques V2 : le module est traité comme **V1.5**
et implémenté en Phase 17, aux côtés d'EF-127 (jauge partagée, V1.5 au cahier des charges) et
d'EF-212 (affectation guide/véhicule, V1.5 également). Les scinder n'aurait pas de sens : c'est le
même module de 16 jours, et EF-127 sans EF-128 laisserait la détection de conflits manuelle.

---

### B8. Commission des réservations issues du widget marque blanche

**Constat.** Le widget (EF-239) est une extension V2 retenue. Le business plan §10.1 en fait une
ligne de revenu distincte (R5 : abonnement de 250 à 600 MAD/mois payé par l'hébergement), séparée de
la commission conciergerie (R2 : 22 % dont 8-10 points rétrocédés). Aucun document ne précise le
taux de commission applicable à une réservation passée via le widget.

**Résolution retenue.** Commission au **taux standard en ligne (18-22 %), sans rétrocession**. Le
principe « le taux suit le canal » est respecté : le widget est le canal web propre de
l'hébergement, dont la valeur est déjà captée par l'abonnement mensuel. Cumuler abonnement et
rétrocession paierait deux fois la même acquisition.

Pour supprimer l'arbitrage — un hébergement à fort volume préférerait 22 % avec 10 points de
rétrocession, un petit préférerait l'abonnement — ajouter
`hotels.billing_model enum('COMMISSION_REBATE','SUBSCRIPTION')`, exclusif par contrat et choisi une
seule fois, jamais par réservation.

**À confirmer par le porteur** au moment de rédiger la convention de partenariat hébergement.

---

### B9. Données personnelles du message pré-arrivée

**Constat.** Le message pré-arrivée (EF-240, Phase 18) suppose l'import des listes d'arrivées de
l'établissement — nom du client et date d'arrivée. Ce sont des données personnelles de tiers,
traitées par Aslivo **pour le compte de l'hébergement**.

**Résolution retenue.** Qualifier Aslivo de **sous-traitant** au sens du RGPD pour ce traitement
précis, et prévoir : un accord de sous-traitance annexé à la convention de partenariat hébergement,
une base légale documentée, une durée de conservation courte (suppression après la date d'arrivée),
et un mécanisme d'opposition. À traiter avec le conseil juridique **avant** la Phase 18, pas
pendant.

---

## C. Points de méthode et d'outillage

### C1. `make` n'est pas disponible nativement sous Windows

**Constat.** L'environnement de développement principal est Windows 11. Les commandes demandées
(`make setup`, `make dev`, `make test`…) supposent GNU Make, absent par défaut sous Windows.

**Résolution retenue.** L'interface canonique devient **`pnpm run <tâche>`**, strictement identique
sur Windows, macOS et Linux. Un `Makefile` est fourni en simple alias, sans logique propre, pour
les utilisateurs Unix et la CI. L'intention (des commandes courtes et reproductibles) est respectée
sans dépendre d'un outil absent de l'environnement réel.

---

### C2. Génération PDF — écart délibéré par rapport à la dette planifiée

**Constat.** La Spec V2 §7 inscrit « Génération PDF synchrone → passage en file asynchrone » comme
dette planifiée de 4 jours, acceptant donc une génération synchrone en V1.

**Décision retenue.** Générer les PDF **en asynchrone via BullMQ dès la V1**, avec
`@react-pdf/renderer`. BullMQ est déjà présent ; l'asynchrone ne coûte quasiment rien de plus et
supprime la dette. `@react-pdf/renderer` évite en outre toute dépendance à Chromium/Puppeteer dans
l'image du worker (≈ 300 Mo et une surface de maintenance en moins), ce qui compte pour un
mainteneur unique.

Sans dégradation d'expérience : le bon d'échange reste immédiatement disponible en **page HTML mise
en cache par le service worker**, le PDF étant une pièce jointe courriel/WhatsApp — canal
intrinsèquement asynchrone.

---

### C3. Documents complémentaires non importés

**Constat.** D'autres documents ASLIVO ont été localisés hors du dépôt au moment du cadrage : pitch
investisseur, plan marketing détaillé (`.md` et `.docx`), versions `.docx` des quatre documents de
référence.

**Résolution.** Le plan marketing a été fourni et importé comme cinquième document de référence
(`docs/reference/source/ASLIVO-Plan-marketing.md`). Le pitch investisseur et les versions `.docx`
restent hors du dépôt, n'ayant pas été désignés comme documents de référence technique.

---

### C4. Mécanismes du plan marketing différés

**Constat.** Le plan marketing introduit trois mécanismes de rétribution absents de tous les cahiers
des charges :

| Mécanisme                                     | Référence | Implication technique                                                                                                                     |
| --------------------------------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Programme d'affiliation permanent à 8 %       | §7.4      | Liens traçables, attribution, calcul et règlement de commission — un **quatrième canal de rétribution** à côté d'opérateur et hébergement |
| Parrainage client (50 MAD parrain et filleul) | §10       | Génération de codes personnels et suivi de parrainage ; s'appuierait sur EF-168 (codes promotionnels, Phase 17)                           |
| Prime de parrainage opérateur (500 MAD)       | §4.2      | Traçabilité du parrain et déclenchement à l'activation                                                                                    |

**Décision du porteur : hors périmètre pour l'instant.** À arbitrer une fois la V1 lancée et le coût
d'acquisition réel mesuré par canal.

**Note de conception** : l'affiliation serait le plus intrusif des trois — elle ajouterait une
troisième entité rétribuée au registre financier. Si elle devait être engagée, la valeur
`ledger_entry_type = 'COMMISSION'` avec un nouvel `entity_type = AFFILIATE` suffirait, sans
migration destructrice, puisque `entity_type` est déjà une énumération extensible.

---

### C5. Contrainte rédactionnelle opposable

**Constat.** Le plan marketing §6.2 proscrit **de tout support, oral ou écrit**, les expressions
« zéro risque » et « aucune responsabilité », tant que la consultation juridique écrite n'a pas
validé le montage contractuel et la répartition des responsabilités entre plateforme, opérateur et
établissement.

**Résolution retenue.** À inscrire dans les règles éditoriales du projet et à vérifier lors de la
rédaction des CGU, de la convention de partenariat hébergement et de tout contenu commercial. La
formulation autorisée décrit **qui vend, qui exécute, qui assure et qui traite la réclamation** —
plus longue, vraie, et opposable.

---

## D. Décisions techniques prises en Phase 0 (closes, pour mémoire)

Ces points ont été tranchés et n'appellent pas d'arbitrage du porteur. Ils seront formalisés en ADR
lors de leur implémentation.

| Décision              | Choix                                                                                                                                                                    | Formalisation  |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------- |
| ORM                   | Drizzle (et non Prisma) — PostGIS natif, SQL brut de première classe, migrations SQL éditables                                                                           | ADR en Phase 2 |
| Monorepo              | pnpm workspaces + Turborepo                                                                                                                                              | ADR en Phase 1 |
| Serveur HTTP          | NestJS + adaptateur Fastify (et non Express) — cible ENF-04 p95 < 350 ms                                                                                                 | ADR en Phase 2 |
| Site voyageur         | Next.js 15 RSC-first (et non Astro) — `packages/ui` partagé avec les trois SPA                                                                                           | ADR en Phase 7 |
| Applications internes | Trois SPA séparées (PRO/CONC/ADM) — isolation de sécurité des bundles, trois mécanismes d'authentification distincts                                                     | ADR en Phase 3 |
| Validation            | Zod 4 comme source unique, pont `nestjs-zod` (et non `class-validator`)                                                                                                  | ADR en Phase 2 |
| Worker                | Même base de code que `apps/api`, entrypoint distinct, même image Docker                                                                                                 | ADR en Phase 1 |
| Immuabilité           | Deux rôles PostgreSQL + `REVOKE` + trigger (et non discipline applicative)                                                                                               | ADR en Phase 2 |
| Journalisation        | Pino (redaction PII native)                                                                                                                                              | ADR en Phase 2 |
| Modèle de commande    | Table `orders` dès la Phase 2, paiements attachés à `order_id` — sans quoi le panier multi-expériences (Phase 19) serait une réécriture de la couche financière          | ADR en Phase 2 |
| Soldes du registre    | Table `entity_balances` verrouillée `FOR UPDATE` — corrige une course qui corromprait `balance_after_cents` de façon irréparable                                         | ADR en Phase 2 |
| Verrous de jauge      | `pg_advisory_xact_lock` sur clés hachées et **triées**, signature ensembliste dès la Phase 6 — évite l'interblocage lors de l'ajout des ressources partagées en Phase 17 | ADR en Phase 6 |
| Tarification          | `audience` + `validity daterange` avec contrainte `EXCLUDE`, et `price_breakdown jsonb` figé sur la réservation                                                          | ADR en Phase 5 |

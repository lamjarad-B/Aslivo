# ASLIVO — Frontière avec ce qui reste exclu

> Le périmètre engagé est **V1 + V1.5 + trois extensions V2** (voir
> [`../product/scope.md`](../product/scope.md)). Ce document définit ce qui reste **hors périmètre**
> et les rares éléments de préparation autorisés à son égard.
>
> Les anticipations de modèle de données pour V1.5 et les extensions V2 retenues ne relèvent plus de
> ce document : elles font partie du périmètre engagé et sont décrites dans
> [`overview.md`](overview.md) §4.6 à §4.8.

## Règle

Est autorisé un élément de préparation uniquement s'il relève de :

- une **valeur d'énumération réservée**, dont l'ajout ultérieur coûterait une migration ;
- une **frontière modulaire** ou une interface d'adaptateur déjà nécessaire au périmètre engagé.

Est **interdit** : toute logique métier hors périmètre, toute interface utilisateur (même inactive),
toute table créée en avance, tout appel réseau vers un service hors périmètre, tout feature flag
masquant du code à moitié écrit.

---

## 1. Aslivo Connect — l'exclusion principale

### 1.1 Ce qui existe déjà en V1 et qui n'est pas Connect

Trois éléments du périmètre V1 sont souvent confondus avec Connect. Ils sont **pleinement
implémentés et exploités en V1** :

**`bookings.source` et `bookings.channel`** — non négociables dès la première réservation. Une
donnée d'attribution non capturée au moment de la réservation n'est jamais reconstituable. Ils
portent en V1 la règle de commission RG-201/RG-203 (taux nul sur les canaux propres de l'opérateur,
22 % sur le canal conciergerie quel que soit le lien utilisé) et le tableau de bord de pilotage par
canal (EF-296), ainsi que la mesure du coût par réservation exigée par le plan marketing.

**`availability_slots` comme source de vérité unique**, avec `capacity_total`, `capacity_held`,
`capacity_booked` et `capacity_external` **distincts**. Les fusionner imposerait une migration
risquée sur des créneaux actifs.

**`external_blocks`** (EF-126) — la déclaration manuelle par l'opérateur des places vendues
ailleurs. C'est une **exigence V1 à part entière**, la version manuelle qui apporte environ 80 % de
la valeur de Connect pour deux jours de développement : suppression du risque de double vente,
calendrier unique, abandon du cahier papier. `capacity_external` est alimenté en V1 par ces
déclarations ; le calcul de disponibilité serait identique si une synchronisation automatique
l'alimentait un jour.

### 1.2 Ce qui reste strictement interdit

| Élément                                                                                            | Signal de déclenchement                                           |
| -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Tables `channels`, `channel_listings`, `channel_bookings`, `channel_sync_log`, `channel_conflicts` | 300 opérateurs + 20 000 réservations + dossier partenaire accepté |
| Interface `Channel`, synchronisation bidirectionnelle, webhooks de canaux                          | idem                                                              |
| Export/import de flux calendaires iCal (Connect V0.5)                                              | 100 opérateurs                                                    |
| Marge de sécurité par expérience (places non exposées aux canaux externes)                         | idem                                                              |
| Tarification différenciée par canal externe                                                        | idem                                                              |

Le motif architectural nécessaire à Connect — adaptateur + simulateur + tests contractuels — est
déjà établi et prouvé par les adaptateurs de paiement et de messagerie. L'interface `Channel`
elle-même n'est pas écrite.

## 2. Application mobile — exclue

Ni application professionnelle React Native, ni application grand public native. La PWA couvre les
besoins hors ligne du voyageur ; la feuille de route opérateur est couverte par l'export PDF.

## 3. Valeurs d'énumération réservées

Réserver une valeur ne coûte rien et évite une migration ; **implémenter la fonctionnalité
correspondante est interdit**.

| Énumération         | Valeurs engagées                                                                                                        | Valeurs réservées sans implémentation |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| `channel`           | `WEB`, `CONCIERGE`, `ADMIN`, `WIDGET`                                                                                   | `API`, `KIOSK`                        |
| `source`            | les sept d'origine, `PRE_ARRIVAL`                                                                                       | `EMAIL`, `QR_ONSITE`                  |
| `ledger_entry_type` | `SALE`, `COMMISSION`, `REFUND`, `PAYOUT`, `CASH_OFFSET`, `ADJUSTMENT`, `DISCOUNT`, `REBATE`, `SUBSCRIPTION`, `REVERSAL` | `CHARGEBACK`, `FEE`, `FX_DIFF`        |

## 4. Autres exclusions — ne rien créer en avance

| Élément                                                                                      | Version                     |
| -------------------------------------------------------------------------------------------- | --------------------------- |
| Arabe voyageur avec mise en page RTL complète                                                | V2                          |
| Bons cadeaux, paiement échelonné                                                             | V2                          |
| Groupes et séminaires (MICE)                                                                 | V2                          |
| Liste d'attente et notification de désistement                                               | V2                          |
| Récurrences calendaires complexes                                                            | V2                          |
| Zones de prise en charge, géolocalisation « près de vous », comparateur, recherche par photo | V2                          |
| Statistiques opérateur avancées, multi-utilisateurs opérateur                                | V2                          |
| Photos, traduction et import d'avis                                                          | V2                          |
| Export institutionnel anonymisé, allemand et italien                                         | V2                          |
| Recommandation personnalisée, tarification dynamique, baromètre sectoriel, API partenaires   | V3                          |
| Migration de la recherche vers Typesense                                                     | > 2 000 expériences         |
| Anticipation d'un palier d'infrastructure                                                    | Règle : ne jamais anticiper |

## 5. Infrastructure multilingue

L'infrastructure i18n est construite de façon extensible (locale explicite dans l'URL, dictionnaires
séparés, contenu métier traduit en base via les tables `*_i18n`). Le **français et l'anglais** sont
livrés en V1, l'**espagnol** en Phase 20.

Les propriétés CSS logiques (`margin-inline`, `padding-inline`) sont employées systématiquement dès
le départ pour que l'arabe RTL voyageur, s'il était un jour engagé, ne coûte pas une refonte.
**Interdit** : livrer des dictionnaires pour des langues hors périmètre, ou exposer un sélecteur
proposant des langues non livrées.

## 6. Signaux de déclenchement des versions

| Version | Thème                       | Signal                            |
| ------- | --------------------------- | --------------------------------- |
| V1      | Lancement Marrakech         | —                                 |
| V1.5    | Consolidation et qualité    | 500 réservations cumulées         |
| V2.0    | Connect et multi-villes     | 300 opérateurs actifs             |
| V2.1    | Application professionnelle | 1 000 réservations mensuelles     |
| V2.2    | Extensions produit          | Rentabilité opérationnelle en vue |
| V3.0    | Intelligence et données     | 3 000 réservations mensuelles     |

Le tableau complet figure dans [`../product/exclusions.md`](../product/exclusions.md).

# ASLIVO — Feuille de route d'implémentation

> **21 phases, de 0 à 20.** Phases 1 à 14 : V1. Phases 15 à 20 : V1.5 et les trois extensions V2
> retenues.
>
> **Rien n'est en production.** Cet en-tête a longtemps affirmé le contraire — « V1, livrée et
> validée en production » — alors que dix critères sur douze seulement sont prouvés, sur une pile
> Docker locale. L'état réel et vérifié est dans
> [`acceptance-v1.md`](../traceability/acceptance-v1.md), qui est la seule référence.
>
> **Chaque phase doit être explicitement autorisée avant de commencer.** Une phase n'est jamais
> déclarée terminée si le build échoue, si le typecheck échoue, si les migrations échouent, si un
> test critique échoue, si Docker ne démarre pas, ou si une régression financière ou de jauge est
> détectée.

## Charge globale

| Périmètre              | Charge        | Phases   |
| ---------------------- | ------------- | -------- |
| V1                     | 152 j-h       | 1 à 14   |
| V1.5                   | ≈ 132 j-h     | 15 à 20  |
| Extensions V2 retenues | 53 j-h        | 18 et 19 |
| **Total**              | **≈ 337 j-h** |          |

Au facteur de productivité de 2,17× assumé par les spécifications, cela représente environ
**31 semaines à temps plein**.

## Correspondance avec les lots de la spécification

Le découpage des phases V1 est plus fin que les lots L0-L6 de la spécification (152 jours-homme),
pour permettre une validation phase par phase. Correspondance approximative :

| Lot spec                                          | Charge | Phases correspondantes |
| ------------------------------------------------- | ------ | ---------------------- |
| L0 — Socle                                        | 12 j   | 1, 2, 3                |
| L1 — Catalogue, disponibilités, jauges, recherche | 30 j   | 4, 5, 6                |
| L2 — Site voyageur, SEO, tunnel, paiement, PWA    | 35 j   | 7, 8, 9, 10            |
| L3 — Bon d'échange, scan, notifications           | 18 j   | 10                     |
| L4 — Espace opérateur                             | 22 j   | 11                     |
| L5 — Back-office, réconciliation                  | 20 j   | 12, 13                 |
| L6 — Recette, tests, mise en production           | 15 j   | 14                     |

---

## Phase 0 — Cadrage et architecture ✅

**Périmètre.** Lecture des quatre documents de référence, matrice de traçabilité, définition du
périmètre V1, exclusions explicites, décisions d'architecture, identification des contradictions.
**Aucune fonctionnalité métier, aucun code applicatif.**

**Livrables.** `docs/product/scope.md`, `docs/product/exclusions.md`,
`docs/architecture/overview.md`, `docs/architecture/v2-readiness.md`,
`docs/traceability/requirements.md`, `docs/decisions/open-questions.md`, ce document,
`docs/reference/` (cinq documents source versionnés).

**Révision.** Ces documents ont été mis à jour après l'extension du périmètre à V1.5 et aux trois
extensions V2 retenues, et après la fourniture du plan marketing.

---

## Phase 1 — Socle du monorepo et Docker

**Périmètre.** Monorepo pnpm + Turborepo ; TypeScript strict ; lint et formatage ; Dockerfiles
multi-stage avec utilisateur non-root ; `compose.yaml` (dev), `compose.test.yaml`,
`compose.production.yaml` ; PostgreSQL 16 + PostGIS, Redis, MinIO, capture de courriel locale ;
worker BullMQ ; healthchecks ; CI GitHub Actions initiale ; `.env.example` ; documentation de
démarrage.

**Exigences visées.** ENF-11 (sauvegardes), ENF-12 (maintenabilité).

**Décisions à formaliser en ADR.** Monorepo (pnpm + Turborepo) ; worker partageant l'image de
l'API ; interface de commandes `pnpm run` avec `Makefile` en alias.

**Critères de fin.** `pnpm run dev` démarre l'ensemble de la pile ; tous les healthchecks passent ;
la CI est verte ; aucun secret dans le dépôt ni dans les images.

---

## Phase 2 — Base de données et socle API

**Périmètre.** Schéma Drizzle complet ; migrations versionnées ; contraintes SQL réelles ; index
prioritaires ; PostGIS ; deux rôles PostgreSQL et immuabilité append-only (`REVOKE` + triggers) ;
`audit_log` ; seed ; format d'erreur normalisé ; observabilité (Pino, corrélation) ; OpenAPI ;
`packages/contracts` (Zod 4).

**Exigences visées.** RG-007, RG-008, EF-274, EF-299, ENF-09, ENF-10.

**Points d'attention** (issus des questions ouvertes) : scission
`payment_webhooks` / `payment_webhook_processing` (A1) ; `bigint` sur les colonnes agrégées (A2) ;
table `capacity_holds` explicite (A3).

**Anticipations obligatoires pour les phases 15 à 20** — leur absence imposerait une réécriture, pas
une migration. Détail dans [`../architecture/overview.md`](../architecture/overview.md) §4.6 à §4.8 :

- table **`orders`**, `bookings.order_id`, paiements attachés à `order_id`, `refunds.booking_id`
  nullable — prérequis du panier multi-expériences (Phase 19) ;
- `bookings.commission_channel` et `commission_rate_bps` figés à la confirmation ;
- **`entity_balances`** verrouillée `FOR UPDATE` — corrige la course sur `balance_after_cents` ;
- `capacity_holds` avec `order_id` **et** `booking_id` nullables ;
- `pricing_rules.audience`, `priority`, `validity daterange` avec contrainte `EXCLUDE` ;
  `bookings.price_breakdown jsonb` ;
- valeurs d'énumération réservées (`channel`, `source`, `ledger_entry_type`) ;
- `hotels.billing_model` ;
- colonnes de registre à valeur rétroactive : `order_id`, `related_entry_id`, `metadata`,
  `currency`.

**Décisions à formaliser en ADR.** ORM Drizzle ; NestJS + Fastify ; Zod comme source unique ;
immuabilité au niveau base ; journalisation Pino.

**Critères de fin.** Migrations réversibles ; tests prouvant qu'`app_role` ne peut ni modifier ni
supprimer une ligne des quatre tables append-only ; OpenAPI généré et versionné.

---

## Phase 3 — Authentification et autorisations

**Périmètre.** Comptes internes (Argon2id + TOTP obligatoire) ; opérateur par code à usage unique par
e-mail (ADR-0007 — initialement prévu par téléphone, jamais livré faute de canal) ;
conciergerie par PIN individuel ; JWT accès court + rafraîchissement ; rôles et permissions ;
contrôle d'autorisation systématique côté serveur ; limitation de débit ; journalisation d'audit.

**Exigences visées.** EF-200, EF-231, RG-009, ENF-09.

**Décisions à formaliser en ADR.** Trois applications séparées et isolation des bundles ; stockage
du jeton de rafraîchissement (cookie httpOnly) et jeton d'accès en mémoire, jamais en
`localStorage`.

**Critères de fin.** Tests d'autorisation horizontale (un opérateur ne peut pas lire les données
d'un autre) ; limitation de débit vérifiée (5 OTP par adresse et par quart d'heure, 20 par IP et par
heure) ; aucun secret ni jeton
dans les logs.

---

## Phase 4 — Catalogue et conformité

**Périmètre.** Opérateurs ; documents justificatifs (empreinte SHA-256, chiffrement, contrôle MIME
et taille) ; guides ; catégories ; expériences et traductions ; médias ; machine à états de
publication ; job quotidien de conformité (J-30 / J-7 / J-0, dépublication automatique).

**Exigences visées.** EF-101 à EF-104, EF-107, EF-201, EF-292, RG-101 à RG-104, RG-001 à RG-003.

**Ajouts issus du plan marketing.**

- **Charte photographique opposable** : contrôles automatiques à la soumission (nombre minimal de
  clichés, résolution, cadrage horizontal _et_ vertical, absence de filigrane) et workflow de refus
  motivé. Les visuels sont fournis par l'opérateur — voir question ouverte B6.
- **Taux de remplissage déclaré avant Aslivo**, saisi à l'inscription de l'opérateur. Donnée
  **non reconstituable a posteriori**, indispensable à l'indicateur n°5 du tableau de bord marketing.

**Critères de fin.** **Critères d'acceptation n°7 et n°8** vérifiés (dépublication automatique sur
agrément puis assurance expirés) ; job de conformité idempotent, testé avec horloge injectée.

---

## Phase 5 — Tarification, disponibilités et recherche

**Périmètre.** Règles tarifaires (par personne, groupe, palier ; adulte/enfant/bébé) ; récurrences
simples ; génération de créneaux ; exceptions ponctuelles ; délai minimum ; recherche PostgreSQL
(`pg_trgm`, `unaccent`) ; filtres et tri ; blocs externes (`external_blocks`) ; calendrier.

**Exigences visées.** EF-105, EF-106, EF-120 à EF-123, EF-126, EF-140 à EF-142, RG-121.

**Critères de fin.** Couverture > 85 % sur le moteur de tarification ; `capacity_external` réduit
effectivement la disponibilité.

---

## Phase 6 — Verrou de jauge

**Phase la plus critique du projet.**

**Périmètre.** `AvailabilityRepository` ; holds de 15 minutes ; transaction `SELECT ... FOR UPDATE` ;
table `capacity_holds` ; verrous consultatifs triés (`acquireCapacity`) ; job de libération
périodique ; idempotence ; gestion de la course
« hold expiré / confirmation tardive » ; départ sous condition de minimum de participants.

**Exigences visées.** EF-124, EF-125, RG-120.

**Critères de fin.** **Critère d'acceptation n°5** : 200 requêtes concurrentes sur 12 places →
exactement 12 confirmations, 188 rejets propres (409, aucun 500), `capacity_booked = 12`,
`capacity_held = 0`, jamais de jauge négative, aucun hold orphelin, aucun interblocage non géré.
Test exécuté **contre un vrai PostgreSQL dockerisé, jamais mocké**.

---

## Phase 7 — Site voyageur et SEO

**Périmètre.** Next.js 15 RSC-first ; pages fr/en ; destinations, catégories, fiches, contenu
éditorial ; métadonnées uniques et localisées ; canonical ; hreflang réciproque + x-default ;
sitemaps ; `robots.txt` ; JSON-LD (`Organization`, `WebSite`, `BreadcrumbList`, `Product`, `Offer`,
`Place`) ; fil d'Ariane ; images optimisées ; budget de performance.

**Exigences visées.** EF-143, EF-144, EF-320, EF-326, RG-140, RG-141, RG-320, ENF-01, ENF-02.

**Interdictions.** Aucun `AggregateRating` ni `Review` **tant que la Phase 15 n'a pas livré d'avis
réels** ; aucune page quasi-dupliquée ; aucune traduction automatique sur page indexable ; aucune
redirection automatique agressive selon `Accept-Language`.

**Jalon de mise en production intermédiaire.** Le plan marketing publie les pages de référencement
en **M4** pour une ouverture commerciale en **M6** (« une page mise en ligne au mois 4 commence à
générer du trafic au mois 7 »). Cette phase doit donc être **déployable en production de façon
autonome** : catalogue et contenu éditorial visibles et indexables, avant que le tunnel de
réservation (Phases 8-9) ne soit actif. Objectif de contenu à ce jalon : 139 pages (120 fiches
FR + EN, 4 pages destination, 15 guides éditoriaux).

**Critères de fin.** **Critère d'acceptation n°4** (Core Web Vitals vert sur mobile, rapports
Lighthouse conservés) ; budget de 250 Ko de JS initial vérifié en CI ; HTML utile disponible sans
JavaScript ; le site est déployable sans le tunnel de réservation.

---

## Phase 8 — Tunnel de réservation

**Périmètre.** Devis ; sélection date et participants ; coordonnées ; réservation sans compte ;
récapitulatif transparent ; annulation en autonomie ; multi-devises avec taux et marge affichés ;
accessibilité de base ; UX mobile.

**Exigences visées.** EF-160 à EF-162, EF-165, EF-166, EF-322, RG-160, RG-161, RG-164, RG-004,
RG-009.

**Critères de fin.** **Critère d'acceptation n°2** : réservation et paiement en moins de 90
secondes sur mobile, sans compte. Montant du récapitulatif strictement égal au montant capturé.

---

## Phase 9 — Paiements et registre financier

**Périmètre.** Interface `PaymentProvider` et simulateurs (`FakePaymentProvider`, contrats CMI et
passerelle internationale documentés) ; webhooks avec vérification de signature et stockage brut
préalable ; idempotence (`Idempotency-Key`) ; machine à états de paiement ; registre append-only ;
paiement sur place et `cash_collections` ; remboursements ; commissions par canal.

**Exigences visées.** EF-163, EF-211, EF-273, RG-005, RG-006, RG-162, RG-163, RG-201, RG-203,
RG-007, ENF-08.

**Points d'attention.** Empreinte de carte au-delà de 1 500 MAD (question ouverte B2) ; course
« hold expiré / confirmation tardive » (A4).

**Critères de fin.** Zéro écart de réconciliation sur 100 scénarios financiers ; aucune donnée de
carte stockée ni transitant par le serveur ; webhooks rejouables sans effet de bord.

---

## Phase 10 — Bon d'échange et PWA

**Périmètre.** QR unique ; code court à 6 chiffres ; génération PDF asynchrone
(`@react-pdf/renderer` via BullMQ) ; manifeste et service worker ; cache du bon d'échange ; page
hors ligne ; courriels transactionnels ; WhatsApp simulé ; notifications planifiées J-2 et J-0.

**Exigences visées.** EF-180 à EF-185, EF-189, EF-205, EF-270, EF-271, ENF-06.

**Critères de fin.** **Critère d'acceptation n°6** : le bon s'affiche intégralement sans connexion
réseau, testé sur appareil ou navigateur réel en mode hors ligne. Aucune donnée privée mise en
cache de façon dangereuse.

---

## Phase 11 — Espace opérateur

**Périmètre.** Inscription ; dépôt de pièces ; assistant de création d'expérience ; tableau de bord ;
réservations ; feuille de route imprimable ; scan du QR ; marquage « client absent » ; blocs
externes ; règlements et factures ; interface fr/ar.

**Exigences visées.** EF-186, EF-202 à EF-204, EF-206 à EF-210, EF-321, RG-200 à RG-203, RG-202.

**Critères de fin.** **Critère d'acceptation n°1** : un opérateur non technicien crée sa première
expérience complète en moins de 10 minutes, sans assistance. Commission à taux nul correctement
appliquée au canal propre, et **jamais** au canal conciergerie (RG-203).

---

## Phase 12 — Conciergerie

**Périmètre (volontairement réduit en V1).** Accès par PIN ; page dédiée par établissement ;
recherche « disponible aujourd'hui / demain » triée par distance (PostGIS) ; fiche client rapide ;
encaissement carte / espèces / note de chambre ; commission affichée en temps réel ; envoi du bon
par WhatsApp.

**Exigences visées.** EF-230 à EF-236, RG-230 à RG-232, RG-231.

**Hors périmètre V1.** Tableau de bord établissement (EF-237) et mode « sélection maison »
(EF-238) — V1.5.

**Critères de fin.** **Critère d'acceptation n°3** : un réceptionniste réserve pour un client en
moins de 45 secondes, chronométré.

---

## Phase 13 — Back-office

**Périmètre.** Validation opérateur et expérience ; suivi de conformité ; gestion des réservations
et remboursements ; réconciliation financière quotidienne ; lots de règlement opérateur ; gestion
des hébergements et commissions ; gestion éditoriale ; tableau de bord de pilotage ; journal
d'audit ; référentiels.

**Exigences visées.** EF-290 à EF-300, EF-275, RG-180, RG-270 à RG-272, RG-010, RG-008.

**Ajout issu du plan marketing.** Saisie manuelle de la dépense marketing par canal, et calcul du
coût par réservation par canal — support de la règle de discipline budgétaire (arrêt d'un canal
au-delà de 34 MAD par réservation, mesure hebdomadaire).

**Critères de fin.** **Critère d'acceptation n°9** : réconciliation d'une journée type
automatiquement à zéro écart. **Critère n°10** : cycle complet sans intervention manuelle.
**Critère n°11** : paiement sur place compensé automatiquement.

---

## Phase 14 — Stabilisation et mise en production

**Périmètre.** Tests complets ; tests de charge k6 (1 000 visiteurs simultanés, 30 réservations par
minute) ; tests financiers (100 scénarios) ; tests de concurrence ; audits SEO, sécurité, i18n,
Docker ; sauvegarde et restauration réellement testées ; runbooks ; corrections ; validation des
douze critères d'acceptation.

**Exigences visées.** ENF-01 à ENF-04, ENF-11, ENF-12, et vérification finale de l'ensemble.

**Critères de fin.** **Critère d'acceptation n°12** : 50 réservations de test de bout en bout avec
un taux d'erreur nul sur les opérations financières. Les douze critères sont vérifiés en
environnement de production et le rapport automatisé de suivi est vert.

**🚩 Jalon majeur — la V1 est en production.** Les phases suivantes ne sont engagées qu'après cette
validation.

---

# PHASES V1.5 ET EXTENSIONS V2

> Engagées **après** la mise en production de la V1 et la validation de ses douze critères
> d'acceptation. Le signal de déclenchement documenté pour la V1.5 est de **500 réservations
> cumulées**.

## Phase 15 — Avis et réputation

**Périmètre.** Tables `reviews` et `review_photos` ; dépôt d'avis conditionné à une prestation
exécutée **et scannée** ; notes détaillées ; moyenne pondérée par la récence ; droit de réponse de
l'opérateur ; signalement et modération ; alerte interne à deux avis sous 3/5 en 30 jours ; règles
de retrait de la mise en avant et de déréférencement.

**Exigences visées.** EF-250 à EF-254, EF-301, RG-250, RG-251.

**Débloque** : le filtre « note minimale » d'EF-141, le balisage `AggregateRating` en JSON-LD (à
n'activer qu'à partir de cette phase, et uniquement sur des avis réels), et l'indicateur marketing
n°6 (note moyenne > 4,5).

**Charge.** 14 j.

## Phase 16 — Litiges et incidents

**Périmètre.** Tables `disputes`, `dispute_messages`, `dispute_evidence` ; ouverture de litige avec
motif et pièces justificatives ; délai de résolution suivi ; historique consolidé par opérateur ;
statistiques de litige ; signalement d'incident pendant la prestation.

**Exigences visées.** EF-272, EF-187. _Le fil tripartite (EF-276) reste hors périmètre._

**Charge.** ≈ 16 j.

## Phase 17 — Tarification avancée et ressources partagées

**Périmètre.** Tarif résident marocain avec justificatif ; périodes tarifaires haute/moyenne/basse
et surcharge par date ; expériences privatisables ; tables `resources` et `resource_allocations` ;
jauge partagée entre expériences ; détection automatique des conflits ; vue calendaire par
ressource ; affectation guide et véhicule ; modification de date en autonomie ; codes promotionnels
et campagnes.

**Exigences visées.** EF-108 à EF-110, EF-127, EF-128, EF-212, EF-167, EF-168, EF-303.

**Contrainte de conception critique.** L'ajout des ressources partagées **ne doit pas modifier le
chemin de concurrence** validé en Phase 6 : il pousse simplement des cibles supplémentaires dans
`acquireCapacity`, dont la signature ensembliste et l'ordre de verrouillage trié ont été conçus pour
cela. **Le test des 200 requêtes doit continuer à passer à l'identique**, et un test de concurrence
croisée est ajouté (réserver l'expérience A décrémente bien la ressource partagée avec B).

**Charge.** ≈ 35 j.

## Phase 18 — Réseau hôtelier étendu

**Périmètre.** Interface conciergerie complète optimisée tablette ; tableau de bord établissement
(réservations du mois, commissions acquises, calendrier de règlement) ; mode « sélection maison » ;
**widget de réservation en marque blanche** ; **message pré-arrivée automatisé** à J-5.

**Exigences visées.** EF-230 (complète), EF-237, EF-238, **EF-239**, **EF-240**.

**Points d'attention.**

- Le widget est servi en cross-origin : CSP, CORS, thématisation par établissement.
  `channel = WIDGET`, commission au taux standard **sans rétrocession** ;
  `hotels.billing_model` rend abonnement et rétrocession exclusifs (question ouverte B8).
- Le message pré-arrivée traite des **données personnelles de tiers** pour le compte de
  l'hébergement : accord de sous-traitance, base légale documentée, conservation courte et
  mécanisme d'opposition — à traiter avec le conseil juridique **avant** la phase (question
  ouverte B9).
- EF-237 résout la zone grise B1 (règlement des commissions hôtelières).

**Charge.** ≈ 51 j (18 + 15 + 18).

## Phase 19 — Panier multi-expériences

**Périmètre.** Réservation de plusieurs expériences, éventuellement de plusieurs opérateurs, en un
seul paiement ; répartition du paiement ; annulations et remboursements partiels ; combinaisons et
forfaits.

**Exigences visées.** EF-169, EF-111.

**Prérequis satisfait dès la Phase 2** : table `orders`, paiements attachés à `order_id`,
`capacity_holds.order_id`, `refunds.booking_id` nullable, `bookings.commission_channel`. Sans ces
anticipations, cette phase serait une réécriture de la couche financière plutôt qu'un ajout.

**Critères de fin.** Zéro écart de réconciliation sur une commande à trois opérateurs ; annulation
partielle d'une ligne sans affecter les autres ; remboursement au prorata correct.

**Charge.** 20 j.

## Phase 20 — Espagnol, accessibilité et finitions

**Périmètre.** Interface voyageur en espagnol (traduction humaine, hreflang fr/en/es réciproque) ;
audit WCAG 2.1 AA complet et remédiation ; recommandations liées ; carte interactive des expériences
par zone ; portefeuilles électroniques marocains ; réconciliation des espèces entièrement
automatisée avec rapprochement bancaire.

**Exigences visées.** EF-323, ENF-07, EF-145, EF-146, EF-164, EF-211b.

**Note.** L'accessibilité a été construite dès la V1 (HTML sémantique, navigation clavier,
contrastes, ARIA) ; cette phase apporte l'**audit formel et sa remédiation**, pas une reprise
complète.

**Charge.** ≈ 40 j.

---

## Chaînes externes à lancer en parallèle (hors développement)

L'assistance par IA accélère la production de code, **pas les délais externes**. Ces démarches
suivent leur propre rythme et conditionnent le lancement commercial plus que le développement
lui-même :

| Chaîne                                               | Délai typique    | Conséquence d'un retard                                |
| ---------------------------------------------------- | ---------------- | ------------------------------------------------------ |
| Dossier CMI                                          | 3 à 8 semaines   | Perte du segment MRE et résidents au lancement         |
| Compte et modèles WhatsApp Business                  | 4 à 6 semaines   | Perte du canal de notification principal               |
| Production photographique du catalogue               | 12 à 16 semaines | Catalogue sans photos = catalogue invendable           |
| Consultation juridique (qualification de l'activité) | —                | Retarde les comités d'engagement de plusieurs semaines |
| Dépôt OMPIC, réservation des domaines                | —                | Bloque toute production graphique                      |

Ces chaînes ne sont pas des phases de développement mais doivent démarrer **avant la première ligne
de code applicatif**.

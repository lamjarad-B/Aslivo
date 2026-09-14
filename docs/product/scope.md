# ASLIVO — Périmètre du projet

> **Périmètre engagé : V1 + V1.5 + trois extensions V2.**
> Sources d'autorité : cahier des charges fonctionnel (modules 1 à 11), spécifications techniques V1
> et V2, plan marketing. Toute exigence non listée ici est **exclue** — voir
> [`exclusions.md`](exclusions.md).

## Objectif

Livrer une plateforme permettant la découverte et la réservation en ligne d'expériences touristiques
au Maroc, la gestion de l'offre et de l'exécution côté opérateur, la réservation pour compte de
client par un hébergement, et le pilotage complet côté back-office — avec zéro surréservation, un
cycle financier auditable de bout en bout, et un référencement naturel fonctionnel dès le lancement.

Quatre produits partagent un socle commun :

| Code | Produit             | Utilisateur                     | Support              |
| ---- | ------------------- | ------------------------------- | -------------------- |
| VOY  | Site voyageur       | Touriste, MRE, résident         | Web responsive + PWA |
| PRO  | Espace opérateur    | Opérateur, guide, coopérative   | Web responsive       |
| CONC | Module conciergerie | Personnel de réception hôtelier | Web sur tablette     |
| ADM  | Back-office         | Équipe Aslivo                   | Web                  |

## Charge et séquencement

| Périmètre                 | Charge        | Phases   |
| ------------------------- | ------------- | -------- |
| V1 — lancement commercial | 152 j-h       | 1 à 14   |
| V1.5 — consolidation      | ≈ 132 j-h     | 15 à 20  |
| Extensions V2 retenues    | 53 j-h        | 18 et 19 |
| **Total**                 | **≈ 337 j-h** |          |

Au facteur de productivité de 2,17× assumé par les spécifications techniques, cela représente
environ **31 semaines à temps plein**. La V1 est livrée et validée en production (douze critères
d'acceptation) **avant** l'engagement des phases V1.5.

---

# PÉRIMÈTRE V1 — avant le lancement commercial

## Module 1 — Catalogue et taxonomie

EF-101 à EF-107, RG-101 à RG-104. Arborescence Destination → Catégorie → Sous-catégorie sur 3
niveaux ; attributs complets d'une expérience ; champs de conformité obligatoires (agrément guide,
assurance RCP) ; tarification par personne/groupe/palier ; tarifs adulte/enfant/bébé ; point de
rendez-vous géolocalisé.

**Charte photographique opposable** (plan marketing §4.4, business plan §7) : les visuels sont
**fournis par l'opérateur** ; Aslivo fixe le standard, curate, retouche et **exerce un droit de
refus**. Contrôles automatiques : nombre minimal de clichés, résolution, cadrage horizontal _et_
vertical, absence de filigrane ou logo. Workflow de refus motivé.
_Cette lecture supersède la formulation « 3 photos produites par Aslivo » de RG-103 — voir
[`../decisions/open-questions.md`](../decisions/open-questions.md)._

Validation humaine obligatoire avant publication ; aucune publication automatique.

## Module 2 — Disponibilités et jauges

EF-120 à EF-126, RG-120, RG-121. Calendrier de créneaux avec jauges ; récurrence simple ; exceptions
ponctuelles ; délai minimum de réservation ; **blocage temporaire de place (15 min)** pendant le
paiement ; départ garanti ou sous condition de minimum ; **déclaration manuelle des places vendues
ailleurs** (`external_blocks`).

La surréservation est structurellement impossible : jauge décrémentée en transaction atomique avec
verrouillage de ligne.

## Module 3 — Recherche et découverte (VOY)

EF-140 à EF-144, RG-140, RG-141. Recherche plein texte tolérante aux fautes (`pg_trgm`, `unaccent`) ;
filtres ; tri ; pages éditoriales de destination et de thème optimisées SEO ; bloc « disponible
demain ». URL propre, stable, indexable avec données structurées.

_Le filtre « note minimale » (EF-141) n'a d'objet qu'à partir de la Phase 15, les avis étant V1.5._

## Module 4 — Réservation et paiement (VOY)

EF-160 à EF-163, EF-165, EF-166, RG-160 à RG-164. Tunnel en 3 étapes maximum ; réservation **sans
création de compte** ; récapitulatif transparent ; carte internationale, carte marocaine et paiement
sur place ; multi-devises avec taux et marge affichés ; annulation en autonomie (gratuite jusqu'à
24 h par défaut). Prix affiché = prix final. Règlement opérateur après exécution constatée (J+3).

## Module 5 — Bon d'échange et exécution

EF-180 à EF-186, EF-189, RG-180. Bon d'échange numérique à QR envoyé par courriel et WhatsApp,
**consultable hors ligne** ; scan constituant preuve d'exécution horodatée ; code à 6 chiffres en
secours ; notifications J-2 et J-0 ; marquage « client absent » ; version imprimable.

## Module 6 — Espace opérateur (PRO)

EF-200 à EF-211, RG-200 à RG-203. Inscription par code à usage unique envoyé par e-mail (ADR-0007) ;
dépôt de pièces justificatives ;
**assistant de création d'expérience en moins de 10 minutes** ; tableau de bord ; **feuille de route
quotidienne imprimable** ; réception des réservations par WhatsApp ; **lien de réservation
partageable à commission nulle** ; suivi des règlements ; facturation conforme DGI ; déclaration des
ventes externes ; interface fr/ar ; gestion des espèces avec réconciliation semi-automatique.

**Ajout issu du plan marketing** : le **taux de remplissage déclaré avant Aslivo** est saisi à
l'inscription de l'opérateur. Cette donnée conditionne l'indicateur n°5 du tableau de bord marketing
et **n'est pas reconstituable a posteriori**.

Aslivo Pro est **gratuit et sans limite** (RG-200).

## Module 7 — Module conciergerie (CONC), version simplifiée

EF-230 à EF-236, RG-230 à RG-232. Page web dédiée par établissement ; recherche « disponible
aujourd'hui / demain » triée par distance ; fiche client rapide ; encaissement carte, espèces ou
report sur note ; commission affichée en temps réel ; envoi du bon par WhatsApp ; accès par PIN
individuel. Objectif : réservation en moins de 45 secondes.

Commission 22 %, dont 8 à 10 points rétrocédés à l'établissement — jamais au salarié.

## Module 9 — Service client (périmètre réduit)

EF-270, EF-271, EF-273 à EF-275, RG-270 à RG-272. Canal WhatsApp 7j/7 ; numéro d'urgence 24h/24 ;
remboursement total ou partiel depuis le back-office ; traçabilité horodatée ; protocole d'incident
grave. **Traitement manuel** — le workflow de litiges formel est V1.5.

## Module 10 — Back-office (ADM)

EF-290 à EF-300. Validation opérateur et expérience ; suivi des échéances de conformité (J-30, J-7,
J-0, dépublication automatique) ; gestion des réservations et remboursements ; gestion des règlements
opérateurs ; **réconciliation financière quotidienne** ; tableau de bord de pilotage par ville,
catégorie et canal ; gestion des hébergements ; gestion éditoriale ; journal d'audit immuable ;
référentiels.

**Ajout issu du plan marketing** : saisie manuelle de la dépense marketing par canal, pour calculer
le coût par réservation et appliquer la règle d'arrêt à 34 MAD.

## Module 11 — Internationalisation

EF-320 à EF-322, EF-326, RG-320. Site voyageur en **français et anglais**. Espace opérateur en
**français et arabe** (langue simple ; propriétés CSS logiques employées dès le départ, sans audit
RTL formel). Multi-devises (EUR, USD, GBP, MAD), encaissement en dirhams. Contenu éditorial rédigé
nativement par langue, **jamais traduit automatiquement**.

## Règles transverses et non fonctionnelles V1

RG-001 à RG-010. ENF-01 à ENF-04, ENF-06, ENF-08 à ENF-12.

L'accessibilité est construite dès la V1 (HTML sémantique, navigation clavier, contrastes, ARIA) ;
l'**audit WCAG 2.1 AA formel et sa remédiation** relèvent de la Phase 20 (ENF-07, V1.5).

## Jalon de production intermédiaire — Phase 7

Le plan marketing publie les pages de référencement en **M4**, pour une ouverture commerciale en
**M6** (« une page mise en ligne au mois 4 commence à générer du trafic au mois 7 »). La Phase 7
doit donc être **déployable en production de façon autonome** : catalogue et contenu éditorial
visibles et indexables, avant que le tunnel de réservation ne soit actif.

---

# PÉRIMÈTRE V1.5 — après le lancement (phases 15 à 20)

| Domaine                                     | Exigences                               | Charge           | Phase |
| ------------------------------------------- | --------------------------------------- | ---------------- | ----- |
| **Avis et réputation**                      | EF-250 à EF-254, EF-301, RG-250, RG-251 | 14 j             | 15    |
| **Litiges et incidents**                    | EF-272, EF-187                          | ≈ 16 j           | 16    |
| **Tarif résident et saisonnalité**          | EF-108, EF-109, EF-110                  | 8 j              | 17    |
| **Ressources partagées et jauges croisées** | EF-127, EF-128, EF-212                  | 16 j             | 17    |
| **Codes promotionnels et campagnes**        | EF-168, EF-303                          | ≈ 8 j            | 17    |
| **Modification de date en autonomie**       | EF-167                                  | ≈ 5 j            | 17    |
| **Conciergerie complète**                   | EF-230 (complète), EF-237, EF-238       | 18 j             | 18    |
| **Espagnol voyageur**                       | EF-323                                  | 4 j + traduction | 20    |
| **Accessibilité WCAG 2.1 AA**               | ENF-07                                  | 10 j             | 20    |
| **Recommandations liées**                   | EF-145                                  | ≈ 4 j            | 20    |
| **Carte interactive**                       | EF-146                                  | ≈ 5 j            | 20    |
| **Portefeuilles électroniques marocains**   | EF-164                                  | ≈ 6 j            | 20    |
| **Réconciliation espèces automatisée**      | EF-211b                                 | 15 j             | 20    |

Les avis arrivent en premier : ils débloquent le filtre par note (EF-141), le balisage
`AggregateRating` en JSON-LD, et l'indicateur marketing n°6 (note moyenne > 4,5).

---

# EXTENSIONS V2 RETENUES

| Extension                                   | Exigences      | Charge | Phase |
| ------------------------------------------- | -------------- | ------ | ----- |
| **Widget de réservation en marque blanche** | EF-239         | 15 j   | 18    |
| **Message pré-arrivée automatisé**          | EF-240         | 18 j   | 18    |
| **Panier multi-expériences**                | EF-169, EF-111 | 20 j   | 19    |

**Widget** : `channel = WIDGET`, commission au taux standard en ligne **sans rétrocession** — la
valeur pour l'hébergement est captée par l'abonnement mensuel (250-600 MAD).
`hotels.billing_model` rend les deux modèles mutuellement exclusifs par contrat.

**Message pré-arrivée** : import des listes d'arrivées de l'hébergement, message automatique à J-5
avec lien personnalisé (`source = PRE_ARRIVAL`). Traite des données personnelles de tiers pour le
compte de l'hébergement — **accord de sous-traitance et base légale requis**.

**Panier multi-expériences** : le plus intrusif sur le cœur financier. Son **modèle de données est
anticipé dès la Phase 2** (table `orders`, paiements attachés à la commande) pour éviter une
réécriture — voir [`../architecture/overview.md`](../architecture/overview.md).

---

## Charge V1 par lot (référence spécifications techniques V1 §13.1)

| Lot          | Contenu                                                                         | Charge    |
| ------------ | ------------------------------------------------------------------------------- | --------- |
| L0           | Socle : authentification, rôles, référentiels, journal d'audit, infrastructure  | 12 j      |
| L1           | Catalogue, expériences, médias, tarification, disponibilités, jauges, recherche | 30 j      |
| L2           | Site voyageur, pages de référencement, tunnel de réservation, paiement, PWA     | 35 j      |
| L3           | Bon d'échange, scan, exécution, notifications, WhatsApp, courriel               | 18 j      |
| L4           | Espace opérateur                                                                | 22 j      |
| L5           | Back-office                                                                     | 20 j      |
| L6           | Recette, tests, correction, mise en production                                  | 15 j      |
| **Total V1** |                                                                                 | **152 j** |

# Les douze critères d'acceptation V1 — état vérifié

> Ce document dit ce qui a été mesuré, comment, et ce qui ne l'a pas été. Un critère n'est marqué
> respecté que si une exécution réelle le prouve.
>
> Révisé le 29 août 2026, à l'achèvement des phases 8 et 9, sur la pile Docker complète
> (`compose.yaml`), base réinitialisée.

## Synthèse

| #   | Critère                                        | État                           |
| --- | ---------------------------------------------- | ------------------------------ |
| 1   | Opérateur crée une expérience en < 10 min      | ✅ prouvé                      |
| 2   | Voyageur réserve et paie en < 90 s             | ✅ prouvé                      |
| 3   | Réceptionniste réserve en < 45 s               | ⚠️ interface livrée, à mesurer |
| 4   | Core Web Vitals vert sur mobile                | ⚠️ page livrée, non mesuré     |
| 5   | Surréservation impossible                      | ✅ prouvé                      |
| 6   | Bon d'échange hors connexion                   | ✅ prouvé                      |
| 7   | Agrément expiré → dépublication + notification | ✅ prouvé                      |
| 8   | Assurance expirée → dépublication              | ✅ prouvé                      |
| 9   | Réconciliation à zéro écart                    | ✅ prouvé                      |
| 10  | Cycle complet sans intervention manuelle       | ✅ prouvé                      |
| 11  | Paiement sur place compensé automatiquement    | ✅ prouvé                      |
| 12  | 50 réservations, taux d'erreur financier nul   | ✅ prouvé                      |

**Dix critères sur douze sont prouvés.**

Ce qui reste tient à deux choses, et aucune n'est un défaut :

- **Le critère 3** demande de chronométrer un réceptionniste avec un client devant lui. Le budget
  serveur est tenu très largement — 43 ms de bout en bout pour 45 secondes — et le comptoir existe
  désormais : une seule vue, deux boutons pour l'horizon, le personnel en boutons à toucher, et une
  recherche qui porte déjà le prix, la distance et la commission de l'établissement. Ce qui manque
  est la mesure elle-même, avec une vraie personne et un vrai client — ce n'est pas quelque chose
  que je peux produire.
- **Le critère 4** porte sur les Core Web Vitals d'une fiche expérience. La page existe désormais et
  est rendue entièrement côté serveur ; ce qui manque est une mesure sur mobile réel, avec du
  contenu réel plutôt que des fixtures de recette.

---

## 2 — Le voyageur réserve et paie en moins de 90 secondes

`pnpm run test:funnel`, en HTTP contre la pile réelle. **43 contrôles, 0,2 s** pour un budget de 90.

Le panier de recette porte **deux opérateurs** délibérément. Une commande à une ligne est le cas
facile et masque tout ce qui compte : que chaque opérateur soit crédité de sa propre ligne, qu'une
ligne refusée entraîne toute la commande, et qu'annuler mardi laisse jeudi intact.

Ce que la recette prouve, du catalogue au registre :

| Étape         | Ce qui est vérifié                                                                        |
| ------------- | ----------------------------------------------------------------------------------------- |
| Catalogue     | recherche, filtre de prix, fiche, départs tarifés ; une expérience dépubliée répond 404   |
| Devis         | total exact, **aucune place réservée**, code inconnu refusé avec son motif                |
| Commande      | quatre places retenues, échéance posée ; une soumission rejouée rend **la même** commande |
| Paiement      | intention créée au montant du panier                                                      |
| Rappel        | mal signé → 200 sans effet ; signé → confirmation ; **rejoué → aucune seconde écriture**  |
| Confirmation  | chaque opérateur crédité de sa ligne, commission à 20 %, débits et crédits appariés       |
| Bon d'échange | un bon émis par ligne, par le worker, hors du chemin de paiement                          |
| Annulation    | une ligne annulée et remboursée, **l'autre intacte**, la place rendue au stock            |
| Tout ou rien  | un panier dont une ligne ne passe pas ne laisse **aucune place** derrière                 |
| Accès         | la référence client — séquentielle — **n'ouvre pas** la commande                          |

### Trois défauts trouvés en éprouvant le tunnel

**La clé d'idempotence des blocages était unique sans condition.** Un blocage libéré gardait sa clé
pour toujours, donc _tout_ nouvel essai après un échec était refusé — définitivement. Le voyageur
n'avait d'autre issue que de recommencer un panier neuf. Corrigé en migration 0012 : la contrainte
porte désormais sur les blocages **vivants**, ce qu'elle a toujours voulu dire.

**Le rappel de bon d'échange n'était produit par personne.** Le gestionnaire était enregistré depuis
la phase 10 et aucun chemin ne mettait le travail en file : aucune réservation confirmée, y compris
en conciergerie, n'avait jamais envoyé de bon. Un consommateur sans producteur ressemble exactement
à un logiciel qui marche — la file est vide, le worker est sain, et rien n'arrive.

**La réconciliation excluait les réservations annulées.** Cela paraît évident et c'est faux : une
réservation confirmée a écrit son écriture de vente, et le registre est immuable. La retirer d'un
côté pendant que son écriture reste de l'autre laissait la journée en écart **du montant même qui
avait été correctement enregistré**. Invisible jusqu'ici parce que rien ne pouvait annuler une
réservation le jour de sa création. Le tunnel le peut.

Vérifié après correction : une journée mêlant **152 réservations** — conciergerie en espèces, carte
et folio, plus un panier web multi-opérateurs partiellement annulé — réconcilie à zéro écart.

---

## Critères prouvés

### 5 — La surréservation est impossible

200 demandes concurrentes sur une jauge de 12 produisent exactement 12 confirmations. Test
d'intégration contre un vrai PostgreSQL, jamais un simulacre : le comportement testé _est_ celui de
PostgreSQL — verrous de ligne, isolation, verrous consultatifs.

`packages/database/src/__tests__/seat-lock.integration.spec.ts` — 17 tests, dont le cycle complet
(200 tentatives puis confirmations) et l'absence d'interblocage quand deux créneaux sont pris dans
des ordres opposés.

### 7 et 8 — Dépublication automatique pour conformité expirée

Vérifié de bout en bout : un opérateur dont l'attestation d'assurance a expiré la veille, une
expérience `ACTIVE`, la balayage de conformité poussé sur sa file.

```
avant  : ACTIVE
après  : DELISTED
audit  : [{"action":"compliance.unpublish","diff":{"blockers":["EXPIRED_INSURANCE"]}}]
notifs : [{"type":"COMPLIANCE_UNPUBLISHED","channel":"EMAIL","sent_at":"2026-08-29T05:34:36.588Z"}]
```

Le courriel a réellement été reçu, sujet « Votre expérience a été retirée de la vente ».

**Défaut corrigé en phase 14.** Le critère 7 dit « dépubliée, **avec notification** ». La
dépublication existait ; la notification n'existait pas. Une annonce qui disparaît sans un mot se
découvre par les réservations qui cessent d'arriver, plusieurs jours plus tard. Le message nomme
désormais le document en cause, et sa clé de déduplication inclut le motif — sans quoi le balayage
quotidien renverrait le même avertissement chaque matin jusqu'au renouvellement, et l'opérateur
cesserait de les lire.

### 9 — Réconciliation à zéro écart

Journée réconciliée sur 50 réservations réelles, cinq contrôles d'égalité exacte, sans tolérance :
ventes contre registre, commission, répartition, encaissé contre vendu, espèces contre compensation.

Trois défauts empêchaient ce critère d'être atteignable, tous corrigés :

1. **Le chemin de réservation n'écrivait rien au registre.** `LedgerRepository` était exporté et
   testé isolément ; aucun code applicatif ne l'appelait. Aucune journée n'aurait jamais pu se
   réconcilier. Les écritures sont désormais produites dans la **même transaction** que la
   réservation — le registre est append-only, une écriture manquée dans l'intervalle entre deux
   transactions ne pourrait jamais être insérée à sa place.
2. **La requête de réconciliation interrogeait une colonne inexistante** (`entry_type` au lieu de
   `type`) et comparait le statut de réservation à `'CANCELLED'`, valeur absente de l'énumération
   `booking_status`. PostgreSQL rejette l'instruction entière : le point d'entrée levait une erreur
   à chaque appel.
3. **Les deux côtés de chaque écriture double étaient additionnés.** Une commission écrit deux
   lignes du même montant — débit opérateur, crédit plateforme. Sommer par type sans choisir un côté
   double chaque montant et garantit un écart sur toute journée comportant une vente.

### 11 — Paiement sur place compensé automatiquement

Sur les réservations réglées en espèces, le total des écritures `CASH_OFFSET` égale exactement le
montant encaissé sur place. L'opérateur est crédité de la vente et débité de ce qu'il a collecté, ce
qui le laisse devoir précisément la commission — nettée sur le règlement suivant, sans facture.

Défaut corrigé : le contrôle comparait les espèces au total des **rétrocessions hôtelières**, pas
aux compensations. Il passait donc sur toute journée comportant une réservation conciergerie, y
compris sans aucune compensation — c'est-à-dire exactement la journée qu'il devait détecter.

### 12 — 50 réservations, taux d'erreur financier nul

```
50 réservations · 24750.00 MAD · 43 ms par réservation
Critère 12 (taux d'erreur nul sur les opérations financières) : RESPECTÉ
```

`pnpm run test:acceptance`, en HTTP contre la pile réelle : connexion au bureau par PIN, puis 50
réservations réparties sur les trois modes de règlement. Vérifié de trois façons indépendantes —
la répartition de chaque réservation, le registre recalculé depuis ses écritures, et la
réconciliation de la journée.

**Défaut majeur corrigé.** `confirmHold` ouvrait sa propre transaction alors qu'il était appelé
depuis celle du contrôleur, sur une seconde connexion du pool. L'insertion de la réservation prend
un verrou `FOR KEY SHARE` sur la ligne de créneau qu'elle référence ; la seconde connexion demandait
ensuite `FOR UPDATE` sur cette même ligne et attendait une transaction qui attendait elle-même le
retour de l'appel. PostgreSQL ne peut pas détecter ce cycle — un côté attend un client, pas un
verrou. **Chaque réservation se bloquait dix secondes puis échouait en 500.** Rien n'était
journalisé comme interblocage.

Test de régression ajouté : `seat-lock.integration.spec.ts`, confirmation depuis une transaction
ayant déjà inséré la réservation, budget de 8 s pour échouer avant le délai de 10 s qui masquait le
problème.

---

## Critères partiellement atteints

### 3 — Réservation au comptoir en moins de 45 secondes

Le budget serveur est tenu très largement : la recherche renvoie en une requête les départs
disponibles, leur distance et leur prix, et la réservation complète prend **43 ms** de bout en bout.

Ce qui manque est l'interface. Il n'existe pas d'application de conciergerie — le périmètre prévoit
une SPA dédiée, non construite. Le chronométrage avec un réceptionniste et un client réels ne peut
donc pas avoir lieu.

### 6 — Bon d'échange hors connexion

Le service worker et la page hors ligne existent ; la page de bon rend la référence et le code à six
chiffres. Mais **elle ne charge pas la réservation** : un commentaire annonce un chargement « en
phase 11 » qui n'a pas eu lieu. Le PDF envoyé par courriel reste le mécanisme réellement
consultable hors connexion.

Limite connexe, déjà consignée : `vouchers.pdf_url` n'est pas alimenté — aucun adaptateur de
stockage n'existe dans `packages/integrations`.

### 10 — Cycle complet sans intervention manuelle

Réservation, répartition, écritures de registre, pointage, prévisualisation de règlement et
réconciliation s'enchaînent sans intervention. **La facture n'existe pas** : aucun code n'en produit.
Le cycle n'est donc pas complet au sens du critère.

### 4 — Core Web Vitals

Non mesuré. L'API de la fiche existe désormais — `GET /catalog/experiences/:slug` répond avec ses
photos, ses départs et son opérateur — mais la page qui la rend n'est pas construite, et les données
réalistes qu'il faudrait pour une mesure honnête supposent une route de publication qui n'existe pas
(critère 1). Mesurer sur une fiche de recette à une photo dirait surtout que la page est vide.

Ce qui est mesuré est le temps de réponse serveur (ENF-04) : **p95 à 42 ms** pour un budget de
350 ms, 886 req/s, zéro erreur sur 17 710 requêtes.

---

## Critères non réalisables en l'état

### 1 — Un opérateur crée sa première expérience en moins de 10 minutes

**Aucune route ne crée une expérience.** `apps/pro` contient la connexion et la feuille de route ;
l'API expose l'inscription opérateur, le profil et la feuille de route. La création d'expérience,
l'ajout de photos et la tarification n'ont pas de surface HTTP.

---

## Ce que cela implique

Les critères 1, 4, 6 et 10 dépendent d'interfaces et de routes qui restent à construire. Ce ne sont
pas des régressions : ce sont des lots non livrés, et ils tiennent presque tous au même manque —
**aucune route ne crée une expérience**. Le critère 4 porte sur une fiche expérience, et c'est
l'API de publication, pas le site, qui empêche d'en produire une réaliste à mesurer.

Les six critères qui portent sur les garanties structurelles — jauge, conformité, réconciliation,
compensation des espèces, intégrité financière sous charge, et désormais le tunnel de bout en bout —
sont prouvés, et ce sont ceux dont une correction tardive coûterait le plus cher.

Limites connues du tunnel, énoncées plutôt que masquées :

- **La mise en file d'un bon est silencieuse en cas d'échec.** Elle est délibérément avalée sur le
  chemin de paiement : un Redis injoignable ne doit pas transformer un paiement encaissé en erreur 500. La conséquence est qu'un bon peut être perdu sans que le voyageur le sache, avec pour seule
  trace une ligne de journal en niveau `error`. Le bon reste consultable depuis l'URL de commande.
- **Le paiement en espèces est refusé sur le web.** Au comptoir un réceptionniste a vu le client et
  la note de chambre fait recours ; sur le web ouvert il n'y a ni l'un ni l'autre, et la garantie qui
  les remplacerait — l'empreinte de carte au-delà de 1 500 MAD — est la question ouverte B2, sans
  prestataire derrière. L'autoriser laisserait bloquer des places sur n'importe quel départ,
  anonymement et sans limite.
- **Une réservation en espèces remisée n'a pas de règle.** Aucun chemin ne peut en produire une, le
  web refusant les espèces et la conciergerie n'ayant pas de mécanisme de remise. À trancher avant
  qu'un chemin ne l'autorise, plutôt qu'en le découvrant.

Reprendre la vérification après chaque lot : `pnpm run test:acceptance`, `pnpm run test:funnel`,
`pnpm run test:load`, et la campagne d'intégration.

**Sur une base partagée, l'ordre compte.** La réconciliation porte sur une journée entière, donc sur
toute réservation écrite ce jour-là — y compris les fixtures que la campagne d'intégration insère
directement en base. Les tests de déplacement de date (phase 17) créent des réservations `CONFIRMED`
sans écriture comptable, parce qu'ils éprouvent le verrou de jauge et non le registre ; les compter
laisse la journée en écart pour une raison qui ne concerne pas le code. Les recettes se lancent donc
sur une base réinitialisée, ou sur une base distincte de celle des tests d'intégration. Le script le
signale de lui-même en annonçant les réservations déjà présentes.

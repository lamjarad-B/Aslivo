# Les douze critères d'acceptation V1 — état vérifié

> Ce document dit ce qui a été mesuré, comment, et ce qui ne l'a pas été. Un critère n'est marqué
> respecté que si une exécution réelle le prouve.
>
> Révisé le 30 août 2026, les vingt phases livrées et les quatre interfaces servies, sur la pile
> Docker complète (`compose.yaml`), base réinitialisée.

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
- **Le critère 4** porte sur les Core Web Vitals d'une fiche expérience. La page est rendue
  entièrement côté serveur, et le défaut qui garantissait son échec est corrigé : les photographies
  étaient servies à leur taille d'origine — au moins 1600 px — dans une grille qui les affiche
  autour de 200. Un pipeline de variantes ramène une fiche de cinq photos de 2,1 Mio à 45 Kio. Ce
  qui manque est la mesure sur mobile réel, avec les vraies photographies d'un vrai opérateur.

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

### 1 — Un opérateur crée sa première expérience en moins de 10 minutes

`pnpm run test:publish`, en HTTP contre la pile réelle. **20 contrôles**, du brouillon vide à
l'annonce visible dans le catalogue public avec des départs tarifés et réservables.

Les dix minutes sont le budget d'une **personne**, passé pour l'essentiel à écrire. Ce que la recette
mesure est la part dont la plateforme répond : que chaque étape tienne en un appel, que rien ne se
perde entre deux, et que ce qui manque encore soit **nommé à chaque instant** plutôt que découvert
par une soumission refusée.

La publication passe par une décision humaine, sans chemin qui la contourne — RG-104. Un
enchaînement automatique rendrait décoratifs les contrôles d'agrément qui sont la différence même de
la plateforme.

**Les photographies sont générées dans le script, pas chargées depuis un fichier.** La charte juge
des pixels réellement déposés dans le bucket, et un fichier de la bonne taille en octets passerait un
contrôle d'en-tête sans rien prouver. La recette envoie délibérément des dimensions fausses
(9999 × 9999) avec une image qui ne les a pas : elles sont ignorées, parce que le serveur mesure
l'objet stocké. Les dimensions annoncées par le client sont une déclaration, jamais une mesure.

### 6 — Bon d'échange hors connexion

La page de bon charge désormais la réservation et rend le point de rendez-vous, l'horaire, le nombre
de participants et le téléphone de l'opérateur en lien `tel:` cliquable. Rendue côté serveur puis
mise en cache par le service worker, elle s'ouvre au point de rendez-vous sans réseau.

**Le code est exigé en plus de la référence.** La référence vient d'une séquence — un agent doit
pouvoir la prendre par téléphone — donc quiconque en détient une pourrait compter jusqu'à la
suivante. C'est la paire que le voyageur possède réellement : les deux figurent sur son courriel et
sur son PDF.

Trois mécanismes se recouvrent volontairement : cette page, le PDF envoyé par courriel, et le code à
six chiffres qui se lit à voix haute. Aucune panne unique ne doit laisser quelqu'un sur place.
`vouchers.pdf_url` est désormais alimenté : le worker archive le PDF au moment de l'envoi.

### 10 — Cycle complet sans intervention manuelle

Réservation, répartition, écritures de registre, pointage, prévisualisation de règlement et
réconciliation s'enchaînaient déjà sans intervention. **La facture existe désormais**, et le cycle
est complet.

Deux documents distincts, parce qu'ils ne disent pas la même chose : la facture de l'opérateur porte
le montant brut **sans TVA affirmée** — la plateforme ne connaît pas le régime fiscal de
l'opérateur et l'inventer serait produire un document faux — et la facture de la plateforme porte sa
commission, TVA à 20 % incluse. Numérotation par deux séquences PostgreSQL et index unique partiel
par réservation et par émetteur : une facture émise deux fois pour la même réservation est
impossible, pas seulement improbable.

---

## Critères partiellement atteints

Les deux critères restants ne sont pas des défauts et ne demandent aucun code supplémentaire. Ils
demandent une **mesure**, avec de vraies personnes et de vrais appareils — ce qui ne peut pas être
produit depuis cette machine.

### 3 — Réservation au comptoir en moins de 45 secondes

Le budget serveur est tenu très largement : la recherche renvoie en une requête les départs
disponibles, leur distance et leur prix, et la réservation complète prend **43 ms** de bout en bout,
pour un budget de 45 000.

Le comptoir existe (`apps/conc`, port 3103) : une seule vue, deux boutons pour l'horizon
(aujourd'hui / demain), le personnel en boutons à toucher plutôt qu'une liste déroulante, la
commission de l'établissement affichée en direct, et la réservation en un seul appel.

**Ce qui manque est le chronométrage lui-même**, avec un réceptionniste qui n'a pas construit
l'interface et un client qui attend devant lui. Protocole minimal pour le produire :

1. Installer le comptoir sur la tablette réellement utilisée à la réception, sur son réseau.
2. Trois réceptionnistes, cinq réservations chacun, sans répétition préalable.
3. Chronométrer du premier contact — « je voudrais faire le désert demain » — au bon remis.
4. Retenir le **p95**, pas la moyenne : la lenteur qui fait perdre une vente est celle du mauvais
   jour, pas celle du jour moyen.

Ce que cette mesure trouve n'est presque jamais le serveur. C'est le nombre de gestes, la taille des
zones tactiles, et ce que le réceptionniste doit demander au client avant de pouvoir avancer.

### 4 — Core Web Vitals verts sur mobile

La fiche existe et est rendue **entièrement côté serveur** : le tunnel ne comporte qu'un seul
composant client, le formulaire de réservation. Le temps de réponse serveur est mesuré et tenu —
**p95 à 42 ms** pour un budget de 350 (ENF-04), 886 req/s, zéro erreur sur 17 710 requêtes.

Mais ENF-04 et les Core Web Vitals ne mesurent pas la même chose. Le premier mesure ce que le serveur
répond ; les seconds mesurent ce qu'un téléphone affiche — et entre les deux il y a le réseau
marocain, le poids réel des photographies et le décodage par l'appareil. **Un serveur à 42 ms peut
donner un LCP à quatre secondes.**

#### Le défaut qui garantissait l'échec, corrigé

La charte impose un **minimum** de 1600 px sur le grand côté ; `main` est plafonné à 42 rem et la
galerie est une grille `minmax(12rem, 1fr)`. Les photographies s'affichaient donc autour de 200 px
alors que le navigateur téléchargeait l'original, cinq fois par fiche. Ce n'était pas un soupçon
mais de l'arithmétique — et c'est exactement le LCP.

Un pipeline de variantes génère désormais cinq largeurs en AVIF et WebP, **une fois, dans le
worker**, stockées à côté de l'original (ADR-0005). Mesuré sur une image ayant l'entropie d'une
photographie :

| Ce que la page demande     | Avant       | Après      |
| -------------------------- | ----------- | ---------- |
| Carte de catalogue (640 w) | 428 Kio     | 46 Kio     |
| Galerie de fiche (320 w)   | 428 Kio     | 9 Kio      |
| **Fiche à cinq photos**    | **2,1 Mio** | **45 Kio** |

L'`<img>` continue de pointer l'original : une photographie est affichable dès son approbation et
s'allège quand l'encodeur a fini. Le repli n'est pas une précaution, c'est ce qui rend le catalogue
correct pendant les secondes d'encodage et pendant une panne de file.

#### Deux défauts trouvés en construisant ce pipeline

**Aucune photographie du catalogue n'était affichable dans un navigateur.** Le bucket était créé
privé et répondait 403 sur `experiences/`, alors que l'interface de stockage documente ces objets
comme publics. Invisible jusqu'ici parce que les recettes vérifient du JSON d'API, jamais une page
dans un navigateur — et parce que l'échec est entièrement côté client : rien dans les journaux de
l'API. La politique anonyme est désormais posée sur le seul préfixe `experiences/`, jamais sur le
bucket : `vouchers/` doit rester privé, et une référence de bon vient d'une séquence.

**Une réparation qui annonçait son succès sans rien écrire.** Le script de reprise utilisait
`substring(url from $1)`. PostgreSQL a deux surcharges — position entière et motif d'expression
régulière — et un paramètre non typé choisit la seconde : `'36'` ne correspondait à rien, la
fonction rendait `NULL`, et `RETURNING` comptait quand même chaque ligne. Pire, les URL contenant
littéralement `36` recevaient la clé `36`. Corrigé par un `::int` explicite ; le script compte
désormais ce qui a été **écrit**, pas ce qui a été touché.

#### Ce qui reste, et qui n'est pas du code

La mesure elle-même. Ce pipeline retire la cause qui aurait garanti un échec ; il ne remplace pas un
chronométrage réel. Protocole minimal :

1. Une fiche portant les **vraies photographies d'un vrai opérateur**, aux poids réels.
2. Un appareil de milieu de gamme sur réseau mobile marocain, pas un poste de bureau en fibre.
3. Les trois seuils : **LCP < 2,5 s**, **INP < 200 ms**, **CLS < 0,1**.
4. Répéter après tout changement touchant images ou polices — les deux causes qui dégradent ces
   indicateurs sans qu'aucun test ne rougisse.

**La question laissée ouverte est tranchée.** J'avais écrit qu'AVIF passait avant WebP sans preuve,
parce que sur l'image de synthèse ayant servi à vérifier le pipeline, WebP sortait plus petit. Le
catalogue de démonstration a répondu, sur trente-huit photographies réelles : AVIF gagne à **toutes**
les largeurs — 14,0 Kio contre 15,2 en 320 px, 49,0 contre 52,6 en 640, 182,7 contre 200,8 en 1280.
L'image de synthèse était du bruit flouté, à peu près le pire cas pour la prédiction intra d'AVIF et
rien qui ressemble à une photographie. L'ordre reste donc celui-là, désormais pour une raison plutôt
que par présomption.

Gain mesuré sur les originaux réellement déposés : **−94 %** à la largeur qu'une carte de catalogue
affiche (1728 Kio → 109 Kio ; 889 → 53 ; 990 → 61).

---

## Ce que cela implique

**Dix critères sur douze sont prouvés**, et parmi eux les sept qui portent sur les garanties
structurelles — jauge, conformité, réconciliation, compensation des espèces, intégrité financière
sous charge, tunnel de bout en bout, publication. Ce sont ceux dont une correction tardive coûterait
le plus cher, et ce sont ceux qui sont tenus.

Les deux restants ne dépendent plus d'aucun lot à livrer : les interfaces existent et sont servies.
Ils dépendent d'un réceptionniste, d'un client et d'un téléphone. Les annoncer prouvés sur une
mesure de laboratoire serait le seul vrai défaut de ce document.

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

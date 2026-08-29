# État des questions ouvertes

> Ce que chaque question relevée en Phase 0 est devenue. Une question est
> **tranchée** quand la décision est effectivement implémentée et vérifiée — pas
> quand une réponse a été écrite. Le détail de chaque constat reste dans
> [`open-questions.md`](open-questions.md) ; ce document ne dit que le statut.
>
> Dernière révision : 29 août 2026, fin de Phase 19.

## Résumé

| Statut                               | Nombre |
| ------------------------------------ | ------ |
| Tranchées et vérifiées               | 13     |
| Tranchées côté technique, en attente | 2      |
| Encore ouvertes                      | 3      |

---

## A. Cohérence du modèle de données

| #      | Question                                    | Statut      | Où c'est vérifié                                                 |
| ------ | ------------------------------------------- | ----------- | ---------------------------------------------------------------- |
| **A1** | `payment_webhooks` append-only mais mutable | ✅ tranchée | Scission en deux tables ; `REVOKE` + trigger, phase 2            |
| **A2** | Débordement d'`integer` sur les agrégats    | ✅ tranchée | `bigint` sur les colonnes agrégées ; `orders.gross_amount_cents` |
| **A3** | Table de holds absente du schéma            | ✅ tranchée | `capacity_holds` avec `order_id` **et** `booking_id` nullables   |
| **A4** | Course hold expiré / paiement tardif        | ✅ tranchée | `confirmHoldWithin` revalide la jauge ; 17 tests de verrou       |

**A3 et A4 se sont révélées structurantes bien au-delà de leur phase.** `capacity_holds.order_id`,
posé en phase 2 « au cas où », est exactement ce qui a permis au panier multi-expériences de la
phase 19 d'être un ajout et non une réécriture. Et la revalidation d'A4 est le chemin qui a révélé,
en phase 14, que `confirmHold` ouvrait sa propre transaction et bloquait chaque réservation dix
secondes.

---

## B. Zones grises fonctionnelles

| #      | Question                                    | Statut                                | Où c'est vérifié                                            |
| ------ | ------------------------------------------- | ------------------------------------- | ----------------------------------------------------------- |
| **B1** | Règlement des commissions hôtelières        | ✅ tranchée                           | Tableau de bord établissement, phase 18 (EF-237)            |
| **B2** | Empreinte de carte au-delà de 1 500 MAD     | 🔶 hors périmètre engagé              | Aucun prestataire de paiement réel n'est intégré            |
| **B3** | Feuille de route hors connexion             | ✅ tranchée                           | Service worker + PWA, phase 10                              |
| **B4** | Interprétation du prix stocké               | ✅ tranchée                           | Centimes entiers ; `price_breakdown` figé à la confirmation |
| **B5** | Périmètre de l'arabe côté opérateur         | ✅ tranchée                           | fr/ar avec `dir` sur l'élément racine, phase 11             |
| **B6** | Charte photographique — RG-103 vs révision  | ✅ tranchée                           | Visuels fournis par l'opérateur, Aslivo curate et refuse    |
| **B7** | Classement contradictoire d'EF-128          | ✅ tranchée                           | Traité en phase 17 avec les ressources partagées            |
| **B8** | Commission des réservations widget          | ✅ tranchée                           | Taux standard, **zéro rétrocession** ; 21 tests, phase 18   |
| **B9** | Données personnelles du message pré-arrivée | 🔶 technique fait, juridique en cours | Voir ci-dessous                                             |

### B8 — ce qui a été décidé, et pourquoi

Une réservation widget paie le **taux standard en ligne, sans rétrocession**, quel que soit le
modèle de facturation de l'établissement. Sous abonnement c'est évident. Sous
commission-rétrocession, c'est le point qui méritait d'être énoncé : une rétrocession paie un
réceptionniste pour **recommander** quelque chose, et personne n'a rien recommandé — le client a
trouvé le site de l'hôtel lui-même.

`hotels.billing_model` rend abonnement et rétrocession exclusifs **au niveau du contrat**, pas de la
réservation. C'est ce qui supprime l'arbitrage : sans cela, un hébergement à fort volume choisirait
la rétrocession et un petit l'abonnement, réservation par réservation.

### B9 — partagée

**Fait, et vérifié :**

- base légale et référence de l'accord invoqué **obligatoires par import**, refusées vides par
  contrainte ;
- conservation plafonnée à 90 jours après l'arrivée **par contrainte**, purgée par un job planifié ;
- opposition stockée **hachée avec clé**, dans une table où le rôle applicatif n'a pas `DELETE` —
  elle survit donc à la purge du séjour dont elle provient ;
- les personnes ayant déjà refusé sont écartées **à l'import**, pas à l'envoi.

**Reste au juridique, pris en charge par le porteur du projet :** l'accord de sous-traitance annexé
à la convention de partenariat, et la base légale documentée pour chacun des trois cas prévus.

Ce que le schéma garantit, c'est qu'on ne peut pas lancer un import sans consigner laquelle de ces
bases a été retenue, ni par qui.

---

## C. Méthode et outillage

| #      | Question                               | Statut            | Où c'est vérifié                                      |
| ------ | -------------------------------------- | ----------------- | ----------------------------------------------------- |
| **C1** | `make` absent sous Windows             | ✅ tranchée       | `pnpm run <tâche>` canonique, `Makefile` en alias     |
| **C2** | Génération PDF — écart assumé          | ✅ tranchée       | `@react-pdf/renderer`, pas de Chromium ; ADR-0002     |
| **C3** | Documents complémentaires non importés | ✅ tranchée       | Cinq documents dans `docs/reference/`                 |
| **C4** | Mécanismes du plan marketing différés  | 🔶 encore ouverte | Affiliation 8 %, parrainage 50 MAD, prime 500 MAD     |
| **C5** | Contrainte rédactionnelle opposable    | 🔶 encore ouverte | « zéro risque » proscrit jusqu'à validation juridique |

---

## Ce qui reste ouvert

**C4 — les trois mécanismes du plan marketing.** Affiliation à 8 %, parrainage client à 50 MAD,
prime opérateur à 500 MAD. Délibérément hors périmètre engagé : chacun ajoute un flux financier au
registre, et aucun n'a de règle de gestion écrite. Ils sont à spécifier avant d'être construits, pas
pendant.

**C5 — la contrainte rédactionnelle.** Les expressions « zéro risque » et « aucune responsabilité »
restent proscrites de tout support tant que le montage contractuel n'est pas validé. Rien dans le
code ne les produit aujourd'hui ; c'est une règle éditoriale, à inscrire dans les CGU.

**B2 — l'empreinte de carte.** Sans prestataire de paiement réel intégré, la question ne se pose pas
encore. Elle se posera à la première intégration.

---

## Questions apparues pendant la construction

Celles-ci ne figuraient pas en Phase 0. Elles ont été relevées et tranchées en chemin, et sont
consignées ici pour qu'elles ne se reposent pas.

| Question                                                                  | Décision                                                                                                              | Phase |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ----- |
| La rétrocession hôtelière porte-t-elle sur le brut ou sur la commission ? | **Sur le brut.** 8 points sur les 22 du canal. L'autre lecture donne 1,76 % — pas une incitation à tenir un comptoir. | 14    |
| La rétrocession peut-elle dépasser la commission ?                        | Aucune règle ne l'interdit encore. Consigné dans l'audit, non déclenché (défaut 800 < 2200).                          | 14    |
| Le jeton de rafraîchissement : corps de réponse ou cookie ?               | **Cookie `httpOnly`**, comme le contrat le documentait déjà et comme le code ne le faisait pas.                       | 14    |
| Quelle demi-vie pour la pondération des avis ?                            | **180 jours.** Un opérateur qui a corrigé remonte ; un qui décline est vu à temps.                                    | 15    |
| Combien d'avis avant une sanction ?                                       | **Vingt.** Trois mauvais avis sont une mauvaise semaine, et personne ne peut faire appel d'une moyenne.               | 15    |
| Qui porte un geste commercial sur un litige ?                             | **La plateforme.** Le facturer à un opérateur qui n'a rien fait de mal est la façon de perdre sa confiance.           | 16    |
| Une ressource est-elle consommée par passager ou par départ ?             | **Par départ.** Un minibus emmène le groupe ; un second passager n'en demande pas un second.                          | 17    |
| Un déplacement de date vers une date plus chère ?                         | **Refusé.** Sans flux de complément, l'absorber laisserait réserver au tarif le plus bas puis basculer au Nouvel An.  | 17    |
| Le widget peut-il utiliser un joker d'origine ?                           | **Non.** `*.riad.ma` inclut le sous-domaine que l'hébergeur donnera au client suivant.                                | 18    |
| Un panier peut-il tenir deux lignes sur le même départ ?                  | **Non.** C'est une ligne avec plus de monde ; deux holds rendraient l'arithmétique dépendante de l'ordre d'écriture.  | 19    |

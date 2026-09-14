# ASLIVO — Matrice de traçabilité

> Périmètre engagé : **V1 (phases 1-14) + V1.5 et trois extensions V2 (phases 15-20)**.
> Les exigences hors périmètre sont absentes par construction — voir
> [`../product/exclusions.md`](../product/exclusions.md).
>
> Colonne « Phase » : référence au découpage de [`../implementation/roadmap.md`](../implementation/roadmap.md).
> Colonne « Vérification » : comment l'exigence est prouvée, pas simplement « implémentée ».

## Légende des modules techniques

`catalog` · `inventory` · `booking` · `payment` · `voucher` · `payout` · `compliance` ·
`notification` · `auth` · `admin` · `seo` · `i18n`

---

## Module 1 — Catalogue et taxonomie

| ID     | Exigence                                                                                                                                                                           | Module     | Phase  | Vérification                                                                                          |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------ | ----------------------------------------------------------------------------------------------------- |
| EF-101 | Arborescence 3 niveaux Destination → Catégorie → Sous-catégorie                                                                                                                    | catalog    | 4      | Test d'intégration sur la hiérarchie ; rendu du fil d'Ariane                                          |
| EF-102 | Les 10 catégories du référentiel                                                                                                                                                   | catalog    | 4      | Seed vérifié + test de complétude du référentiel                                                      |
| EF-103 | Attributs d'expérience (durée, langues, groupe, âge, difficulté, accessibilité, point de RDV, prise en charge, inclus/non-inclus, annulation)                                      | catalog    | 4      | Tests de schéma Zod ; e2e création d'expérience                                                       |
| EF-104 | Champs de conformité obligatoires (agrément, catégorie de guide, expiration RCP)                                                                                                   | compliance | 4      | Test : publication refusée si champ manquant                                                          |
| EF-105 | Tarification par personne / groupe / palier                                                                                                                                        | domain     | 5      | Tests unitaires du moteur de tarification (couverture > 85 %)                                         |
| EF-106 | Tarifs adulte / enfant / bébé                                                                                                                                                      | domain     | 5      | Tests unitaires du calcul par type de participant                                                     |
| EF-107 | Point de rendez-vous : instructions + coordonnées géographiques                                                                                                                    | catalog    | 4      | Test PostGIS d'insertion/lecture `geography(POINT,4326)`                                              |
| RG-101 | Aucune expérience de guidage publiée sans agrément valide et non expiré                                                                                                            | compliance | 4      | Test : tentative de publication → refus ; critère d'acceptation n°7                                   |
| RG-102 | Aucune expérience publiée sans RCP valide ; alertes J-30/J-7 ; dépublication à expiration                                                                                          | compliance | 4      | Test avec horloge injectée ; critère d'acceptation n°8                                                |
| RG-103 | Minimum 5 photos conformes à la charte photographique opposable — **visuels fournis par l'opérateur, validés ou refusés par Aslivo** (lecture révisée, voir questions ouvertes B6) | catalog    | 4      | Contrôles automatiques (résolution, orientation H et V, filigrane, nombre) + workflow de refus motivé |
| RG-104 | Validation humaine obligatoire avant publication, aucune publication automatique                                                                                                   | admin      | 4 / 13 | Test de machine à états : `IN_REVIEW → ACTIVE` impossible sans acteur admin                           |

## Module 2 — Disponibilités et jauges

| ID     | Exigence                                                                                 | Module    | Phase | Vérification                                                                          |
| ------ | ---------------------------------------------------------------------------------------- | --------- | ----- | ------------------------------------------------------------------------------------- |
| EF-120 | Calendrier de disponibilités avec créneaux et jauges                                     | inventory | 5     | e2e : affichage du calendrier opérateur                                               |
| EF-121 | Récurrence simple (jours de semaine, plage de dates)                                     | inventory | 5     | Tests unitaires de génération de créneaux                                             |
| EF-122 | Exceptions ponctuelles (fermeture, jauge, prix)                                          | inventory | 5     | Tests d'intégration sur `slot_exceptions`                                             |
| EF-123 | Délai minimum de réservation paramétrable                                                | inventory | 5     | Tests aux bornes (cutoff dépassé → créneau non réservable)                            |
| EF-124 | Blocage temporaire pendant le paiement, expiration 15 min                                | inventory | 6     | Test du reaper avec horloge injectée ; test de concurrence                            |
| EF-125 | Départ garanti ou sous condition de minimum, annulation et remboursement auto à J-1      | booking   | 6 / 9 | Test du job de seuil minimum + écritures de remboursement                             |
| EF-126 | Déclaration manuelle des places vendues ailleurs (`external_blocks`)                     | inventory | 5     | Test : `capacity_external` décrémente la disponibilité                                |
| RG-120 | Surréservation structurellement impossible (transaction atomique, verrouillage de ligne) | inventory | 6     | **Critère d'acceptation n°5** : 200 requêtes concurrentes / 12 places → exactement 12 |
| RG-121 | EF-126 est la version manuelle de la distribution multicanal                             | inventory | 5     | Documenté dans `v2-readiness.md` ; pas de code de synchronisation                     |

## Module 3 — Recherche et découverte (VOY)

| ID     | Exigence                                                                         | Module  | Phase | Vérification                                                                                                                                         |
| ------ | -------------------------------------------------------------------------------- | ------- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| EF-140 | Recherche plein texte tolérante aux fautes                                       | catalog | 5     | Tests sur `pg_trgm`/`unaccent` avec jeux de fautes réels                                                                                             |
| EF-141 | Filtres (destination, date, catégorie, durée, prix, langue, note, accessibilité) | catalog | 5 / 7 | Tests d'intégration API + e2e. _Le filtre « note minimale » n'a d'objet qu'à partir de la Phase 15 (avis)_                                           |
| EF-142 | Tri (recommandé, prix, note, durée)                                              | catalog | 5     | Tests d'intégration sur l'ordre retourné                                                                                                             |
| EF-143 | Pages éditoriales par destination et par thème, optimisées SEO                   | seo     | 7     | Audit SEO : indexabilité, métadonnées uniques, JSON-LD                                                                                               |
| EF-144 | Bloc « disponible demain »                                                       | catalog | 7     | e2e sur l'accueil et les pages destination                                                                                                           |
| RG-140 | URL propre, stable, indexable, avec données structurées `Product`/`Offer`        | seo     | 7     | Tests des générateurs JSON-LD ; **`AggregateRating` interdit jusqu'à la Phase 15**, puis autorisé et souhaitable une fois des avis réels disponibles |
| RG-141 | Un changement de titre ne modifie jamais le slug sans redirection permanente     | seo     | 7     | Test : renommage → 301 historisée                                                                                                                    |

## Module 4 — Réservation et paiement (VOY)

| ID     | Exigence                                                                                      | Module  | Phase  | Vérification                                                              |
| ------ | --------------------------------------------------------------------------------------------- | ------- | ------ | ------------------------------------------------------------------------- |
| EF-160 | Tunnel en 3 étapes maximum                                                                    | booking | 8      | e2e du parcours complet                                                   |
| EF-161 | Réservation sans création de compte                                                           | booking | 8      | **Critère d'acceptation n°2** : réservation mobile < 90 s sans compte     |
| EF-162 | Récapitulatif transparent (prix TTC, inclusions, annulation, point de RDV)                    | booking | 8      | e2e + revue de contenu                                                    |
| EF-163 | Carte internationale, carte marocaine, paiement sur place                                     | payment | 9      | Tests contractuels des trois adaptateurs                                  |
| EF-165 | Prix affiché dans la devise de l'utilisateur, encaissement en dirhams, taux et marge affichés | payment | 8      | Tests unitaires de conversion ; vérification de l'affichage de la marge   |
| EF-166 | Annulation en autonomie selon la politique affichée                                           | booking | 8 / 9  | Tests de machine à états + écritures de remboursement                     |
| RG-160 | Prix affiché = prix final, aucun frais ajouté en fin de tunnel                                | domain  | 8      | Test : montant du récapitulatif == montant capturé                        |
| RG-161 | Annulation gratuite jusqu'à 24 h ; l'opérateur peut durcir, jamais assouplir sans validation  | domain  | 8      | Tests aux bornes de la politique d'annulation                             |
| RG-162 | Règlement opérateur après exécution constatée, cycle J+3 ouvrés                               | payout  | 9 / 13 | **Critère d'acceptation n°10** : cycle complet sans intervention manuelle |
| RG-163 | Paiement sur place > 1 500 MAD : empreinte de carte ou caution                                | payment | 9      | Voir zone grise n°2 des questions ouvertes ; test du seuil                |
| RG-164 | Taux de change affiché avec sa marge, jamais dissimulé                                        | payment | 8      | Test de rendu ; revue de contenu                                          |

## Module 5 — Bon d'échange et exécution

| ID     | Exigence                                                                | Module       | Phase   | Vérification                                                       |
| ------ | ----------------------------------------------------------------------- | ------------ | ------- | ------------------------------------------------------------------ |
| EF-180 | Bon d'échange numérique à QR unique, envoyé par courriel et WhatsApp    | voucher      | 10      | Tests d'intégration avec simulateurs ; unicité du QR               |
| EF-181 | Bon consultable hors ligne                                              | voucher      | 10      | **Critère d'acceptation n°6** : test navigateur en mode hors ligne |
| EF-182 | Contenu du bon (référence, RDV géolocalisé, contacts, langue, mentions) | voucher      | 10      | Test de complétude du gabarit                                      |
| EF-183 | Scan du QR = preuve d'exécution horodatée                               | voucher      | 10 / 11 | e2e : scan → `executed_at` renseigné                               |
| EF-184 | Validation de secours par code à 6 chiffres                             | voucher      | 10      | Test d'intégration ; unicité du code court                         |
| EF-185 | Notifications J-2 et J-0                                                | notification | 10      | Test des jobs planifiés avec horloge injectée                      |
| EF-186 | Marquage « client absent » avec justification                           | booking      | 11      | Test de machine à états `NO_SHOW`                                  |
| EF-189 | Version imprimable du bon                                               | voucher      | 10      | Test de rendu PDF                                                  |
| RG-180 | Bon non scanné ni confirmé sous 48 h → alerte back-office               | admin        | 13      | Test du job d'alerte                                               |

## Module 6 — Espace opérateur (PRO)

| ID     | Exigence                                                                                                                                                           | Module       | Phase   | Vérification                                                                |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------ | ------- | --------------------------------------------------------------------------- |
| EF-200 | Inscription avec code à usage unique — **par e-mail, non par téléphone** (décision du 14/09/2026, [ADR-0007](../decisions/adr/0007-operator-signs-in-by-email.md)) | auth         | 3       | Tests de sécurité : limitation de débit (5 OTP/adresse/15 min, 20/IP/heure) |
| —      | **Taux de remplissage déclaré avant Aslivo, saisi à l'inscription** (plan marketing, indicateur n°5)                                                               | compliance   | 4       | Champ obligatoire à l'inscription ; **non reconstituable a posteriori**     |
| EF-201 | Dépôt des pièces justificatives (RC, CIN, agrément, RCP, RIB)                                                                                                      | compliance   | 4       | Test de téléversement : type MIME, taille, empreinte SHA-256                |
| EF-202 | Assistant de création d'expérience en moins de 10 minutes                                                                                                          | catalog      | 11      | **Critère d'acceptation n°1** : test utilisateur non technicien             |
| EF-203 | Tableau de bord (réservations, CA, remplissage, note)                                                                                                              | admin        | 11      | e2e ; tests d'agrégation                                                    |
| EF-204 | Feuille de route quotidienne imprimable et exportable                                                                                                              | voucher      | 11      | Test de génération PDF ; complétude des champs                              |
| EF-205 | Réception des réservations par WhatsApp                                                                                                                            | notification | 10 / 11 | Test d'intégration avec simulateur                                          |
| EF-206 | Lien de réservation partageable à commission nulle                                                                                                                 | booking      | 11      | Test : `source=OPERATOR_LINK` → commission 0                                |
| EF-207 | Suivi des règlements (dus, versés, calendrier, justificatifs)                                                                                                      | payout       | 11      | Tests d'intégration sur les lots de règlement                               |
| EF-208 | Facturation automatique conforme, prête pour la DGI                                                                                                                | payout       | 11      | Test de génération ; présence du format UBL                                 |
| EF-209 | Déclaration des places vendues sur d'autres canaux                                                                                                                 | inventory    | 11      | e2e : déclaration → disponibilité réduite                                   |
| EF-210 | Interface disponible en français et en arabe, langue simple                                                                                                        | i18n         | 11      | Test de complétude des dictionnaires fr/ar                                  |
| EF-211 | Gestion des espèces : saisie, registre, réconciliation semi-auto, compensation                                                                                     | payout       | 9 / 13  | **Critère d'acceptation n°11** : compensation automatique vérifiée          |
| RG-200 | Aslivo Pro gratuit, sans limite d'expériences ni de réservations                                                                                                   | domain       | 11      | Test : aucun plafond appliqué                                               |
| RG-201 | Réservations issues du lien propre → commission à taux nul                                                                                                         | domain       | 11      | Tests unitaires du calcul de commission par canal                           |
| RG-202 | Modification d'une expérience publiée → revalidation, sauf prix et disponibilités                                                                                  | catalog      | 11      | Test de machine à états                                                     |
| RG-203 | Le taux suit le canal, jamais la personne : réservation pour un client d'hébergement = canal conciergerie à 22 % même via le lien opérateur                        | domain       | 11 / 12 | Tests unitaires couvrant explicitement le contournement                     |

## Module 7 — Module conciergerie (CONC), version V1 simplifiée

| ID     | Exigence                                                                                        | Module       | Phase   | Vérification                                                 |
| ------ | ----------------------------------------------------------------------------------------------- | ------------ | ------- | ------------------------------------------------------------ |
| EF-230 | Interface simplifiée tablette, utilisable sans formation (**version V1 simplifiée**)            | —            | 12      | Test utilisateur ; **critère d'acceptation n°3**             |
| EF-231 | Accès par code PIN individuel                                                                   | auth         | 3 / 12  | Tests de sécurité ; journalisation de chaque accès           |
| EF-232 | Recherche « disponible aujourd'hui / demain », triée par distance                               | catalog      | 12      | Test PostGIS de tri par `ST_Distance`                        |
| EF-233 | Fiche client rapide (nom, nationalité, langue, participants, chambre)                           | booking      | 12      | e2e du parcours                                              |
| EF-234 | Encaissement : carte au comptoir, espèces, report sur note                                      | payment      | 12      | Tests des trois modes                                        |
| EF-235 | Commission établissement calculée et affichée en temps réel                                     | domain       | 12      | Tests unitaires ; vérification de l'affichage                |
| EF-236 | Envoi du bon au client par WhatsApp depuis l'interface                                          | notification | 12      | Test d'intégration avec simulateur                           |
| RG-230 | La simplicité prime : réservation en moins de 45 secondes                                       | —            | 12      | **Critère d'acceptation n°3**, chronométré                   |
| RG-231 | 22 % de commission, 8-10 points rétrocédés à l'établissement, jamais au salarié, par virement   | payout       | 12 / 13 | Tests unitaires ; voir zone grise n°1 des questions ouvertes |
| RG-232 | Le contournement du canal conciergerie est un manquement contractuel, pas un incident technique | domain       | 12      | Couvert par RG-203 ; documenté dans les CGU                  |

## Module 9 — Service client et litiges (périmètre V1 réduit)

| ID     | Exigence                                                                  | Module       | Phase  | Vérification                                |
| ------ | ------------------------------------------------------------------------- | ------------ | ------ | ------------------------------------------- |
| EF-270 | Canal WhatsApp 7j/7, 8h-22h                                               | notification | 10     | Configuration + procédure documentée        |
| EF-271 | Numéro d'urgence 24h/24 pendant l'exécution                               | —            | 10     | Présent sur le bon d'échange (EF-182)       |
| EF-273 | Remboursement total ou partiel depuis le back-office                      | payment      | 9 / 13 | Tests d'intégration + écritures de registre |
| EF-274 | Traçabilité horodatée complète de chaque échange et décision              | admin        | 2 / 13 | `audit_log` immuable ; tests d'immuabilité  |
| EF-275 | Procédure d'incident grave (escalade, suspension conservatoire, assureur) | admin        | 13     | Runbook documenté + test de suspension      |
| RG-270 | Motifs de litige recevables                                               | —            | 13     | Documenté ; traitement manuel en V1         |
| RG-271 | Délai d'ouverture : 72 h après la prestation                              | —            | 13     | Documenté ; traitement manuel en V1         |
| RG-272 | Décision sous 72 h ouvrées ; bénéfice du doute au client                  | —            | 13     | Documenté ; traitement manuel en V1         |

## Module 10 — Back-office (ADM)

| ID     | Exigence                                                                                                         | Module     | Phase  | Vérification                                                |
| ------ | ---------------------------------------------------------------------------------------------------------------- | ---------- | ------ | ----------------------------------------------------------- |
| EF-290 | Validation des opérateurs avec liste de contrôle                                                                 | admin      | 13     | e2e de la file de validation                                |
| EF-291 | Validation des expériences avec liste de contrôle qualité                                                        | admin      | 13     | e2e ; RG-104                                                |
| EF-292 | Suivi des échéances de conformité, alertes J-30/J-7/J-0                                                          | compliance | 4 / 13 | Tests avec horloge injectée ; critères n°7 et n°8           |
| EF-293 | Gestion des réservations (recherche, modification, annulation, remboursement)                                    | admin      | 13     | Tests d'intégration                                         |
| EF-294 | Gestion des règlements opérateurs (lots, exécution, réconciliation, justificatifs)                               | payout     | 13     | Tests financiers                                            |
| EF-295 | Réconciliation financière quotidienne                                                                            | payout     | 13     | **Critère d'acceptation n°9** : zéro écart sur journée type |
| EF-296 | Tableau de bord de pilotage par ville, catégorie et canal                                                        | admin      | 13     | Tests d'agrégation ; s'appuie sur `source`/`channel`        |
| —      | **Saisie de la dépense marketing par canal** et coût par réservation (plan marketing §1.3, seuil d'arrêt 34 MAD) | admin      | 13     | Saisie manuelle ; calcul hebdomadaire vérifié               |
| EF-297 | Gestion des établissements hébergeurs et de leurs commissions                                                    | admin      | 13     | Tests d'intégration ; voir zone grise n°1                   |
| EF-298 | Gestion éditoriale des pages destination et thème                                                                | admin      | 13     | e2e ; impact SEO vérifié                                    |
| EF-299 | Journal d'audit immuable de toute action administrateur                                                          | admin      | 2 / 13 | Test d'immuabilité au niveau base (REVOKE + trigger)        |
| EF-300 | Gestion des référentiels (catégories, langues, devises, politiques)                                              | admin      | 13     | Tests d'intégration                                         |

## Module 11 — Internationalisation

| ID     | Exigence                                                                                               | Module     | Phase | Vérification                                               |
| ------ | ------------------------------------------------------------------------------------------------------ | ---------- | ----- | ---------------------------------------------------------- |
| EF-320 | Interface voyageur en français et anglais                                                              | i18n       | 7     | Test de complétude des dictionnaires ; audit hreflang      |
| EF-321 | Interface opérateur en français et arabe                                                               | i18n       | 11    | Test de complétude fr/ar                                   |
| EF-322 | Multi-devises (EUR, USD, GBP, MAD), encaissement en dirhams                                            | payment    | 8     | Tests de conversion et d'affichage                         |
| EF-326 | Contenu éditorial rédigé nativement par langue, jamais traduit automatiquement pour les pages indexées | seo / i18n | 7     | Revue éditoriale ; contrôle de non-régression              |
| RG-320 | Une traduction automatique sur une page SEO dégrade le positionnement                                  | seo        | 7     | Interdiction documentée ; fiches traduites par des humains |

## Règles de gestion transverses

| ID     | Règle                                                                                          | Phase  | Vérification                                   |
| ------ | ---------------------------------------------------------------------------------------------- | ------ | ---------------------------------------------- |
| RG-001 | Aucun prestataire publié sans vérification humaine des pièces                                  | 4 / 13 | Test de machine à états                        |
| RG-002 | Aucune expérience publiée sans RCP valide                                                      | 4      | Critère d'acceptation n°8                      |
| RG-003 | Aucune prestation de guidage sans agrément valide (loi 05-12)                                  | 4      | Critère d'acceptation n°7                      |
| RG-004 | Prix affiché = prix final, toutes taxes et commissions comprises                               | 8      | Test bout en bout du montant                   |
| RG-005 | L'opérateur reçoit le prix convenu, commission incluse dans le prix client                     | 9      | Tests unitaires de commission                  |
| RG-006 | Règlement après exécution constatée, jamais avant                                              | 9 / 13 | Test : règlement impossible sans `executed_at` |
| RG-007 | Toute opération financière génère une écriture immuable                                        | 2 / 9  | Tests d'immuabilité de `ledger_entries`        |
| RG-008 | Toute action administrateur est journalisée de façon inaltérable                               | 2 / 13 | Tests d'immuabilité d'`audit_log`              |
| RG-009 | Coordonnées client transmises à l'opérateur après confirmation seulement, au strict nécessaire | 8 / 11 | Test d'autorisation ; revue de minimisation    |
| RG-010 | En cas de doute non tranchable, le bénéfice va au client                                       | 13     | Documenté ; traitement manuel en V1            |

## Exigences non fonctionnelles

| ID     | Exigence                                                                              | Cible                    | Phase   | Vérification                                                         |
| ------ | ------------------------------------------------------------------------------------- | ------------------------ | ------- | -------------------------------------------------------------------- |
| ENF-01 | Chargement d'une fiche expérience (p75, mobile 4G)                                    | < 2,0 s                  | 7 / 14  | Lighthouse mobile ; rapports conservés                               |
| ENF-02 | Core Web Vitals                                                                       | Vert sur les 3 métriques | 7 / 14  | **Critère d'acceptation n°4** ; budget 250 Ko de JS en CI            |
| ENF-03 | Disponibilité en haute saison                                                         | ≥ 99,7 %                 | 14      | Supervision configurée + alertes                                     |
| ENF-04 | Temps de réponse API (p95)                                                            | < 350 ms                 | 14      | Test de charge k6                                                    |
| ENF-06 | Connexion dégradée : bon d'échange et feuille de route hors ligne                     | —                        | 10 / 11 | Critère n°6 ; feuille de route via PDF (voir questions ouvertes n°3) |
| ENF-08 | Sécurité des paiements : aucune donnée de carte stockée, tokenisation intégrale       | —                        | 9       | Revue de sécurité ; aucun champ carte au schéma                      |
| ENF-09 | Données personnelles : loi 09-08, CNDP, RGPD                                          | —                        | 2 / 14  | Registre de traitement ; tests d'export/suppression                  |
| ENF-10 | Traçabilité financière : toute opération immuable et auditable                        | —                        | 2 / 9   | Tests d'immuabilité au niveau base                                   |
| ENF-11 | Sauvegardes quotidiennes chiffrées, restauration testée mensuellement                 | —                        | 1 / 14  | Test de restauration réel documenté                                  |
| ENF-12 | Maintenabilité : code documenté, technologies standards, exploitable par une personne | —                        | Toutes  | Revue d'architecture ; ADR à jour                                    |

---

# PÉRIMÈTRE V1.5 — phases 15 à 20

> Engagé **après** validation des douze critères d'acceptation V1 en production.

## Module 8 — Avis et réputation (Phase 15)

| ID     | Exigence                                                                              | Module | Phase | Vérification                                                    |
| ------ | ------------------------------------------------------------------------------------- | ------ | ----- | --------------------------------------------------------------- |
| EF-250 | Avis déposable uniquement après une prestation exécutée et scannée                    | —      | 15    | Test : dépôt refusé sans `vouchers.scanned_at`                  |
| EF-251 | Note globale 1 à 5 + notes détaillées (qualité-prix, guide, organisation, conformité) | —      | 15    | Tests d'intégration ; calcul de moyenne pondérée par la récence |
| EF-252 | Droit de réponse de l'opérateur                                                       | —      | 15    | e2e espace opérateur                                            |
| EF-253 | Signalement d'avis abusif et procédure de modération                                  | —      | 15    | Tests de machine à états `PUBLISHED`/`PENDING`/`REJECTED`       |
| EF-254 | Alerte interne dès 2 avis < 3/5 en 30 jours                                           | —      | 15    | Test du job d'alerte avec horloge injectée                      |
| EF-301 | Modération des avis en back-office                                                    | admin  | 15    | e2e ; traçabilité de la décision                                |
| RG-250 | Sous 3,8/5 sur ≥ 20 avis : retrait de la mise en avant ; sous 3,5/5 : déréférencement | —      | 15    | Tests aux bornes                                                |
| RG-251 | Aucun avis supprimé sur demande de l'opérateur                                        | —      | 15    | Test : suppression impossible hors modération justifiée         |

**Débloque également** : le filtre « note minimale » d'EF-141, le balisage `AggregateRating` en
JSON-LD, et l'indicateur marketing n°6 (note moyenne > 4,5).

## Module 9 étendu — Litiges et incidents (Phase 16)

| ID     | Exigence                                                                  | Module | Phase | Vérification                                                    |
| ------ | ------------------------------------------------------------------------- | ------ | ----- | --------------------------------------------------------------- |
| EF-272 | Ouverture de litige avec motif et pièces jointes                          | —      | 16    | Tables `disputes`, `dispute_messages`, `dispute_evidence` ; e2e |
| EF-187 | Signalement d'incident par l'opérateur ou le client pendant la prestation | —      | 16    | e2e ; escalade vers le back-office                              |

_Le fil de discussion tripartite (EF-276) reste hors périmètre._

## Tarification avancée et ressources partagées (Phase 17)

| ID     | Exigence                                                                                        | Module    | Phase | Vérification                                                                           |
| ------ | ----------------------------------------------------------------------------------------------- | --------- | ----- | -------------------------------------------------------------------------------------- |
| EF-108 | Tarif résident marocain distinct, justificatif exigé à la réservation                           | domain    | 17    | `pricing_rules.audience = RESIDENT_MA` ; test de vérification du justificatif          |
| EF-109 | Saisonnalité tarifaire (haute, moyenne, basse) + surcharge par date                             | domain    | 17    | Contrainte `EXCLUDE` sur `validity daterange` ; tests de résolution déterministe       |
| EF-110 | Expériences privatisables (mode privé, prix distinct)                                           | domain    | 17    | Tests unitaires de tarification                                                        |
| EF-127 | Jauge partagée entre plusieurs expériences (un minibus servant 3 excursions)                    | inventory | 17    | Test de concurrence croisée : réserver A décrémente bien B                             |
| EF-128 | Gestion des ressources (véhicules, guides, équipements) avec détection automatique des conflits | inventory | 17    | Tables `resources`, `resource_allocations` ; vue calendaire ; voir question ouverte B7 |
| EF-212 | Affectation d'un guide et d'un véhicule à chaque départ                                         | inventory | 17    | e2e espace opérateur                                                                   |
| EF-167 | Modification de date en autonomie par le client, sous conditions                                | booking   | 17    | Test : déplacement atomique entre deux créneaux via `acquireCapacity`                  |
| EF-168 | Code promotionnel                                                                               | domain    | 17    | Écriture `DISCOUNT` au débit plateforme ; règlement opérateur inchangé                 |
| EF-303 | Gestion des codes promotionnels et campagnes en back-office                                     | admin     | 17    | e2e ; table `promotions` avec `funded_by`                                              |

**Contrainte de conception** : l'ajout des ressources partagées **ne doit pas modifier le chemin de
concurrence** validé en Phase 6 — il pousse simplement des cibles supplémentaires dans
`acquireCapacity`. Le test des 200 requêtes doit continuer à passer à l'identique.

## Réseau hôtelier étendu (Phase 18)

| ID         | Exigence                                                                                   | Module       | Phase | Vérification                                                                                               |
| ---------- | ------------------------------------------------------------------------------------------ | ------------ | ----- | ---------------------------------------------------------------------------------------------------------- |
| EF-230     | Interface conciergerie complète, optimisée tablette                                        | —            | 18    | e2e ; parcours < 45 s maintenu                                                                             |
| EF-237     | Tableau de bord établissement (réservations du mois, commissions, calendrier de règlement) | admin        | 18    | e2e ; résout la zone grise B1                                                                              |
| EF-238     | Mode « sélection maison »                                                                  | —            | 18    | e2e                                                                                                        |
| **EF-239** | **Widget de réservation en marque blanche** (extension V2 retenue)                         | —            | 18    | Tests cross-origin (CSP, CORS) ; `channel = WIDGET` ; commission au taux standard sans rétrocession        |
| **EF-240** | **Message pré-arrivée automatisé** à J-5 (extension V2 retenue)                            | notification | 18    | Import des listes d'arrivées ; job planifié ; `source = PRE_ARRIVAL` ; **accord de sous-traitance requis** |

## Panier multi-expériences (Phase 19)

| ID         | Exigence                                                                            | Module  | Phase | Vérification                                                           |
| ---------- | ----------------------------------------------------------------------------------- | ------- | ----- | ---------------------------------------------------------------------- |
| **EF-169** | **Réservation de plusieurs expériences en un seul paiement** (extension V2 retenue) | booking | 19    | Commande multi-opérateurs ; répartition du paiement ; tests financiers |
| **EF-111** | **Combinaisons et forfaits multi-expériences**                                      | catalog | 19    | Tests de tarification combinée                                         |

**Prérequis satisfait dès la Phase 2** : table `orders`, paiements attachés à `order_id`,
`capacity_holds.order_id`, `refunds.booking_id` nullable. Sans ces anticipations, cette phase serait
une réécriture de la couche financière.

## Espagnol, accessibilité et finitions (Phase 20)

| ID      | Exigence                                                                       | Module  | Phase | Vérification                                                                     |
| ------- | ------------------------------------------------------------------------------ | ------- | ----- | -------------------------------------------------------------------------------- |
| EF-323  | Interface voyageur en espagnol                                                 | i18n    | 20    | Complétude des dictionnaires ; hreflang fr/en/es réciproque ; traduction humaine |
| ENF-07  | Accessibilité WCAG 2.1 niveau AA                                               | —       | 20    | Audit complet + remédiation (contrastes, clavier, ARIA, lecteurs d'écran)        |
| EF-145  | Recommandations liées « souvent réservé avec »                                 | catalog | 20    | Tests de pertinence                                                              |
| EF-146  | Carte interactive des expériences par zone                                     | catalog | 20    | PostGIS + MapLibre ; chargement différé pour ne pas dégrader le LCP              |
| EF-164  | Portefeuilles électroniques marocains                                          | payment | 20    | Nouvel adaptateur `PaymentProvider` + tests contractuels                         |
| EF-211b | Réconciliation des espèces entièrement automatisée avec rapprochement bancaire | payout  | 20    | Zéro écart sur scénarios ; étend la réconciliation semi-automatique V1           |

---

## Les douze critères d'acceptation V1

Ces critères conditionnent l'autorisation du lancement commercial. Ils sont vérifiés **en
environnement de production**.

| #   | Critère                                                                                                              | Phase de vérification |
| --- | -------------------------------------------------------------------------------------------------------------------- | --------------------- |
| 1   | Un opérateur non technicien crée sa première expérience complète en moins de 10 minutes, sans assistance             | 11 / 14               |
| 2   | Un voyageur réserve et paie en moins de 90 secondes sur mobile, sans créer de compte                                 | 8 / 14                |
| 3   | Un réceptionniste réserve pour un client en moins de 45 secondes                                                     | 12 / 14               |
| 4   | Une fiche expérience obtient un score Core Web Vitals vert sur mobile                                                | 7 / 14                |
| 5   | La surréservation est impossible : 200 réservations simultanées sur 12 places → exactement 12 confirmations          | **6**                 |
| 6   | Le bon d'échange s'affiche intégralement sans connexion réseau                                                       | 10 / 14               |
| 7   | Une expérience de guidage dont l'agrément est expiré est automatiquement dépubliée, avec notification                | 4 / 14                |
| 8   | Une expérience dont l'assurance est expirée est automatiquement dépubliée                                            | 4 / 14                |
| 9   | La réconciliation financière d'une journée type se produit automatiquement, à zéro écart                             | 13 / 14               |
| 10  | Un cycle complet — réservation, paiement, exécution, scan, règlement, facture — s'exécute sans intervention manuelle | 9-13 / 14             |
| 11  | Le paiement sur place s'enregistre et se compense automatiquement sur le règlement opérateur                         | 9 / 14                |
| 12  | 50 réservations de test passées de bout en bout, taux d'erreur nul sur les opérations financières                    | 14                    |

**Règles de gestion structurantes** (à ne pas modifier sans réexamen du modèle économique) :
RG-101, RG-102, RG-120, RG-160, RG-162, RG-200, RG-201, RG-203, RG-230, RG-231, RG-250.
_(RG-250 concerne le système d'avis et devient applicable à la Phase 15.)_

# Revue globale de code et de sécurité — 21 décembre 2026

Code revu : `23a3a90`, en entier, par huit revues parallèles en lecture seule. Les doublons entre
revues sont fusionnés.

**Ne pas publier tant que les points ouverts ne sont pas corrigés.**

- **✔** : relu une seconde fois dans le code après la revue.
- **○** : établi par une seule revue, à la lecture du code.
- Sauf mention contraire, rien n'a été reproduit sur une base ou une application en marche.

## 1. Bloque l'usage normal

| N°   | Constat                                                                                                                                                                                                    | Où                                                                                                              | Correction                                                                             |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| B1 ✔ | L'éditeur d'annonces n'enregistre rien : infos, contenu, tarif, photos, départs, ventes externes. `mutationFn` lit `event.currentTarget` une fois que React l'a remis à `null`. Présent depuis le 31 août. | `apps/pro/src/pages/experience-editor.tsx` 245, 415, 582, 795, 943, 969, 1127 (et `reset()` 608, 808, 957, 982) | Lire le formulaire dans `onSubmit`, passer le `FormData` à `mutate`                    |
| B2 ✔ | Première soumission impossible : il faut cinq photos **approuvées**, mais la file de revue ne montre que les annonces déjà soumises. Le script d'acceptation approuve les photos en SQL.                   | `experience.service.ts` 524, 919 ; `catalog-review.controller.ts` 66                                            | Compter en attente + approuvées à la soumission, exiger l'approbation à la publication |
| B3 ✔ | Une expérience guidée est retirée la nuit suivant sa publication : le contrôle lit la table `guides`, que rien ne remplit.                                                                                 | `compliance.job.ts` 106                                                                                         | Se baser sur la pièce `GUIDE_LICENSE` validée                                          |
| B4 ✔ | Départs hebdomadaires enregistrés environ 2 h trop tard, si la base est en UTC. `generate_series` sur des dates rend un `timestamptz`. Non exécuté.                                                        | `experience.service.ts` 408-433                                                                                 | Convertir les bornes en `::timestamp`, tester l'heure, réparer les départs déjà créés  |
| B5 ✔ | Un tarif ne peut être ni modifié ni supprimé. Un second tarif sur la même période rend une erreur 500 et l'ancien prix reste en vente.                                                                     | `experience.service.ts` 257 ; migration 0021                                                                    | Remplacement et suppression, erreur 409 claire                                         |
| B6 ✔ | Le délai minimal de réservation choisi par l'opérateur n'est jamais appliqué.                                                                                                                              | `experience.service.ts` 399 ; `pricing.service.ts` 232                                                          | Le porter sur le départ et le vérifier au paiement                                     |
| B7 ○ | Une annonce retirée pour conformité n'a aucun écran pour revenir en ligne ; le courriel promet le contraire.                                                                                               | `compliance.job.ts` 278                                                                                         | Liste des retirées et action « Rouvrir »                                               |
| B8 ○ | Le calendrier des moyens reçoit toujours une erreur 400, sans l'afficher.                                                                                                                                  | `apps/pro/src/pages/resources.tsx` 80                                                                           | Accepter `AAAA-MM-JJ`                                                                  |
| B9 ○ | Une privatisation ne peut pas être vendue : le public « privé » manque dans la liste.                                                                                                                      | `experience-editor.tsx`                                                                                         | Ajouter l'option                                                                       |

## 2. Argent

| N°    | Constat                                                                                                                                                     | Où                                                                                 | Correction                                                            |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| A1 ✔  | Règlements opérateurs : erreur 500 dès qu'une réservation est exécutée (date reçue en texte). **Cette panne masque A2 à A5 : corriger les cinq ensemble.**  | `payout-batch.service.ts` 199 ; `admin.controller.ts` 194                          | `new Date(...)`, plus un test                                         |
| A2 ✔  | Les espèces déjà encaissées par l'opérateur ne sont pas déduites. Sur 1 000 MAD, il reçoit encore 780 au lieu d'en devoir 220.                              | `payout-batch.service.ts` 257                                                      | Calculer `cash_offset_cents`                                          |
| A3 ✔  | Un remboursement de litige à la charge de l'opérateur n'est jamais déduit.                                                                                  | `payout-batch.service.ts` 258                                                      | Calculer `refund_offset_cents`                                        |
| A4 ✔  | Deux brouillons couvrant la même période peuvent être exécutés tous les deux.                                                                               | `payout-batch.service.ts` 155, 294                                                 | Table liant réservation et règlement, avec unicité                    |
| A5 ✔  | Une réservation écartée d'un lot (délai de 3 jours, litige) n'est plus jamais réglée.                                                                       | idem                                                                               | Même table                                                            |
| A6 ✔  | Changement de date : « Différence remboursée » est affiché mais rien n'est remboursé, et le prix comparé ignore enfants, résidents, groupes et suppléments. | `resource.service.ts` 375-486                                                      | Passer par le calcul de prix du paiement, programmer le remboursement |
| A7 ✔  | Reporter puis annuler contourne la règle « pas de remboursement tardif ».                                                                                   | `cancellation.service.ts` 109                                                      | Mémoriser le report tardif                                            |
| A8 ✔  | Le remboursement total d'un litige se base sur le prix brut, sans la remise ni les remboursements déjà faits.                                               | `disputes.ts` 171 ; `dispute.service.ts` 200                                       | Plafonner à ce qui a été payé, moins ce qui est rendu                 |
| A9 ✔  | Un paiement interrompu en cours de traitement n'est jamais repris : client débité, sans réservation ni alerte.                                              | `webhook.controller.ts` 107 ; `payment-recovery.service.ts` 102                    | Une transaction, et reprendre les lignes en attente anciennes         |
| A10 ○ | Relancer un paiement crée une seconde intention et rend la première orpheline.                                                                              | `payment.service.ts` 112                                                           | Réutiliser la clé enregistrée                                         |
| A11 ✔ | Réessayer après une coupure réserve deux fois, au comptoir et sur le site : la clé change à chaque clic.                                                    | `conc/desk.tsx` 235 ; `web/checkout-form.tsx` 335 ; `checkout.service.ts` 116, 479 | Une clé par formulaire, gérée aussi côté serveur                      |
| A12 ○ | Annuler une réservation du comptoir n'inverse pas les écritures ; un client ayant payé par carte au comptoir n'est pas signalé.                             | `cancellation.service.ts` 129 ; `departure-cancellation.service.ts` 160            | Écritures inverses, tâche de remboursement manuel                     |
| A13 ○ | Promotion financée par l'opérateur : tout est imputé à la plateforme.                                                                                       | `checkout.service.ts` 277                                                          | Enregistrer la part de l'opérateur                                    |
| A14 ○ | Le plafond d'un code promotionnel peut être dépassé.                                                                                                        | `pricing.service.ts` 378                                                           | Compter les commandes en cours                                        |
| A15 ○ | La réconciliation du jour compare un chiffre à lui-même et ne lit pas les paiements réels.                                                                  | `reconciliation.service.ts` 111                                                    | Lire `payments` et `refunds`                                          |
| A16 ○ | Remboursement d'une vente remisée : le registre garde un solde.                                                                                             | `ledger.ts` 205                                                                    | Inverser aussi la remise                                              |
| A17 ○ | Abandon et paiement simultanés : l'argent est gardé (fenêtre étroite).                                                                                      | `checkout.service.ts` 455                                                          | Une transaction qui verrouille la commande                            |
| A18 ○ | Montant reçu incorrect : seulement journalisé.                                                                                                              | `payment.service.ts` 210                                                           | Alerter                                                               |
| A19 ○ | Factures : numéros manquants possibles, TVA non prélevée, pas d'avoir. À valider avec un comptable.                                                         | `invoicing.service.ts` 73                                                          | Compteur transactionnel                                               |

## 3. Sécurité et données personnelles

| N°    | Gravité   | Constat                                                                                                                                                                                                                                                           | Où                                                          | Correction                                                |
| ----- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------- |
| S1 ✔  | Haute     | Un opérateur non vérifié ou suspendu peut être publié. Rien ne contrôle son statut ni ses pièces à l'approbation, et le contrôle nocturne ignore ces opérateurs.                                                                                                  | `catalog-review.controller.ts` 229 ; `compliance.job.ts` 75 | Contrôle dans la transition vers « en ligne »             |
| S2 ✔  | Haute     | La limite d'essais sur le code d'un bon se contourne : le site transmet une adresse écrite par le visiteur. Le code ouvre l'export et l'effacement des données. Exploitable si le proxy ajoute à l'en-tête au lieu de le remplacer, ou si le port web est exposé. | `web/src/lib/visitor.ts` ; `client-ip.decorator.ts`         | Adresse fixée par le proxy, budget d'échecs par référence |
| S3 ✔  | Haute     | Pointage sans limite d'essais : un opérateur malhonnête peut deviner les codes et être payé pour des sorties qui n'ont pas eu lieu.                                                                                                                               | `roadsheet.controller.ts` 136 ; `voucher.service.ts` 183    | Limiter les refus, exiger la référence                    |
| S4 ○  | Moyenne   | L'adresse d'envoi de fichier ne verrouille pas le type : une page HTML peut être hébergée sur le domaine des médias (signature vérifiée hors ligne par la revue).                                                                                                 | `s3-object-storage.ts` 98                                   | Signer `content-type`, contrôler le contenu               |
| S5 ○  | Moyenne   | Noms, courriels et téléphones partent dans les journaux et les alertes externes quand une requête SQL échoue (exécuté par la revue).                                                                                                                              | `api-exception.filter.ts` 54, 70                            | Nettoyer le message d'erreur                              |
| S6 ○  | Moyenne   | Codes PIN du comptoir : 960 essais par jour et par personne.                                                                                                                                                                                                      | `rate-limit.service.ts` ; `concierge-auth.controller.ts`    | Compteur quotidien et blocage                             |
| S7 ○  | Moyenne   | Connexion admin limitée par adresse seulement, pas par compte.                                                                                                                                                                                                    | `admin-auth.controller.ts` 67                               | Budget par compte                                         |
| S8 ○  | Moyenne   | Secrets de double authentification stockés en clair, alors que le schéma les dit chiffrés.                                                                                                                                                                        | `schema/admin.ts` 32                                        | Chiffrer                                                  |
| S9 ○  | Moyenne   | Une annonce peut être modifiée pendant sa relecture.                                                                                                                                                                                                              | `experience.service.ts` 176                                 | Refuser, ou vérifier la version                           |
| S10 ○ | Moyenne   | L'effacement ne couvre qu'une commande et laisse les bons PDF ; un opérateur peut effacer un avis avec le code lu sur le bon.                                                                                                                                     | `privacy.service.ts`                                        | Confirmation par courriel, tout le périmètre              |
| S11 ✔ | Haute     | Le lien de désinscription des messages avant l'arrivée mène à une page 404.                                                                                                                                                                                       | `prearrival.service.ts` 287                                 | Créer la page                                             |
| S12 ○ | Moyenne   | Un refus n'arrête pas tous les envois, et une liste importée deux fois envoie deux messages.                                                                                                                                                                      | `prearrival.service.ts`                                     | Contrôler les deux contacts à l'envoi                     |
| S13 ○ | Moyenne   | Concierge : les données de l'hôtel précédent restent en mémoire après déconnexion.                                                                                                                                                                                | `conc/src/main.tsx` 85                                      | `queryClient.clear()`                                     |
| S14 ○ | Faible    | Pièce de litige : l'opérateur fournit une adresse libre et l'empreinte.                                                                                                                                                                                           | `contracts/src/disputes.ts` 66                              | Clé de stockage interne                                   |
| S15 ○ | Faible    | Un changement de rôle n'atteint pas une session ouverte.                                                                                                                                                                                                          | `token.service.ts`                                          | Relire le rôle au renouvellement                          |
| S16 ○ | Faible    | Le rôle Contenu peut écrire dans un litige qu'il ne peut pas lire.                                                                                                                                                                                                | `dispute.controller.ts` 57, 80                              | Contrôler le rôle                                         |
| S17 ○ | À décider | Le rôle « responsable » d'un hôtel n'est appliqué nulle part.                                                                                                                                                                                                     | `widget.controller.ts`                                      | Décision produit                                          |

Dépendances de production : 14 alertes (9 modérées, 5 faibles) sur `nodemailer`, `fast-uri`,
`fastify`, `js-yaml` et `semver`. Toutes ont une version corrigée.

## 4. Places et réservations

- **R1 ✔ haute** : deux changements de date simultanés, ou un changement et une annulation, rendent les places deux fois. Le départ peut être survendu. `availability.repository.ts` 747-812.
- **R2 ✔ haute** : annuler une privatisation ne libère que les places du groupe ; les autres restent bloquées. `cancellation.service.ts` 71, 161.
- **R3 ✔ moyenne** : un opérateur peut déclarer absent un voyageur avant le départ, sans retour possible. `roadsheet.controller.ts` 156.
- **R4 ✔ moyenne** : confirmation de places lue avant le verrou (fenêtre étroite). `availability.repository.ts` 629.
- **R5 ○ moyenne** : l'avertissement « tarif résident » n'apparaît jamais au guide. `roadsheet.controller.ts` 103.
- **R6 ○ faible** : interblocage possible entre deux paniers. `settlement.service.ts` 173.
- **R7 ○ faible** : moyens partagés comptés en trop quand deux sorties ne se chevauchent pas. `availability.repository.ts` 522.

## 5. Courriels et tâches de fond

- **N1 ✔ haute** : une panne de messagerie de 15 secondes fait perdre le bon définitivement, et le comptoir ne peut plus le renvoyer. `queues.ts` 46 ; `notification.service.ts` 78.
- **N2 ✔ haute** : un courriel « départ annulé » en échec n'est jamais renvoyé. `notification.service.ts` 179 n'a aucun appelant.
- **N3 ○ moyenne** : si Redis est injoignable, le paiement reste bloqué au lieu de continuer. `job-dispatcher.service.ts` 30 (exécuté par la revue).
- **N4 ○ moyenne** : pas de courriel au second retrait d'une même annonce ; les alertes d'échéance n'atteignent pas l'opérateur. `compliance.job.ts` 140, 266.
- **N5 ○ moyenne** : après une erreur fatale, le processus continue au lieu de redémarrer. `main.ts` 157 ; `main.worker.ts` 52.
- **N6 ○ faible** : rappels possibles après le départ ; alertes perdues sur une erreur HTTP.

## 6. Site voyageur et widget

- **W1 ✔ haute** : un bon annulé s'affiche encore comme valide. `bon/[reference]/page.tsx`.
- **W2 ✔ haute** : si le paiement ne démarre pas, le voyageur lit « en cours de confirmation », sans bouton pour réessayer. `checkout-form.tsx` 360.
- **W3 ○ moyenne** : une annulation tardive annonce un remboursement qui vaut zéro. `cancel-booking-button.tsx` 78.
- **W4 ○ moyenne** : une panne de l'API transforme les fiches en 404, y compris pour Google. `web/src/lib/api.ts` 151.
- **W5 ✔ moyenne** : le bon hors ligne n'est jamais enregistré en espagnol ; une page d'erreur peut écraser un bon enregistré (○). `sw.js` 51.
- **W6 ○ moyenne** : un départ passé rend tout le panier impossible à chiffrer. `cart-view.tsx` 104.
- **W7 ○ moyenne** : champ du nombre de personnes difficile à modifier sur téléphone. `cart-view.tsx` 205 ; `checkout-form.tsx` 679.
- **W8 ○ moyenne** : le widget et le comptoir affichent un prix faux pour les tarifs de groupe ou à paliers. `widget.service.ts` 189 ; `concierge.service.ts` 113.
- **W9 ○ moyenne** : la fiche propose des départs pour un nombre de personnes refusé ensuite. `catalog.service.ts` 732.
- **W10 ○ moyenne** : une annonce saisonnière apparaît dans la recherche mais sa page est introuvable. `catalog.service.ts` 640.
- **W11 ○ faible** : titres français sur les pages espagnoles et anglaises du paiement, centimes arrondis, code promo modifié après application.

## 7. Outils internes

- **O1 corrigé (`8399d9d`)** : la page Litiges n'affichait ni référence ni échéance, et devenait blanche depuis la refonte.
- **O2 ○ haute** : une session qui expire en cours d'usage n'est pas gérée, dans les trois outils. `src/lib/api.ts`.
- **O3 ○ moyenne** : après une annulation, ouvrir une autre réservation montre le résultat de la précédente. `adm/bookings.tsx` 76.
- **O4 ○ moyenne** : boutons visibles pour des rôles que l'API refuse. Ce n'est pas une fuite de droits.
- **O5 ○ moyenne** : geste commercial impossible à enregistrer, car le montant est forcé à zéro. `dispute-detail.tsx` 116.
- **O6 ○ moyenne** : plusieurs actions en échec n'affichent aucun message ; les erreurs de saisie sont en anglais.
- **O7 ○ moyenne** : rétrocession laissée vide enregistrée à 0 %. `adm/hotels.tsx` 206.
- **O8 ○ moyenne** : motifs de refus jamais montrés à l'opérateur ; une pièce refusée n'est pas comptée comme manquante. `operator.controller.ts` 391.
- **O9 ○ moyenne** : la première traduction d'une annonce perd les listes. `experience.service.ts` 222.
- **O10 ○ moyenne** : photo de téléphone en portrait mesurée en paysage. `measure-image.ts`.

## 8. Mise en production

- **P1 ✔ haute** : l'identifiant et le mot de passe SMTP ne sont pas transmis aux conteneurs : aucun courriel ne part avec un vrai fournisseur. `compose.yaml` 195, 240.
- **P2 ✔ haute** : après une restauration, le compte applicatif n'a plus aucun droit sur la base. `backup.mjs` 90 ; `migrate.ts`.
- **P3 ✔ haute** : les commandes de sauvegarde et de restauration documentées ignorent leurs options. `backup.mjs` 29 ; `restore.mjs` 29.
- **P4 ○ haute** : deux répliques sur le même port, et API et site exposés en HTTP. `compose.production.yaml` 62-103.
- **P5 ○ moyenne** : le guide de mise en production ne peut pas être suivi depuis un serveur vide (mot de passe applicatif, premier administrateur, WhatsApp).
- **P6 ○ moyenne** : suivre le guide à la lettre sur les proxies bloque tout le personnel après dix échecs de connexion.
- **P7 ○ moyenne** : adresses `localhost` acceptées en production sans avertissement ; lien « Devenir partenaire » vers localhost. `env.ts` ; `site-footer.tsx` 35.
- **P8 ○ moyenne** : la recherche de secrets en CI ne couvre pas tout l'historique.
- **P9 ✔ faible** : `pnpm run test:integration` n'exécute aucun test PostgreSQL. La CI les exécute bien.
- **P10 ○ faible** : fichiers (pièces de conformité) non sauvegardés ; quelques affirmations inexactes dans `SECURITY.md` et le README.

## Vérifications faites

- 699 tests unitaires et 116 tests de base de données réussis (les seconds sur une base jetable).
- Vérifié sans défaut trouvé : aucune route accessible sans connexion par erreur, aucun accès aux données d'un autre opérateur ou hôtel, pas d'injection SQL, signatures de paiement, journaux financiers non modifiables, chiffrement des sauvegardes.

## Non couvert

- Le proxy de production, absent du dépôt, et les vrais prestataires de paiement et WhatsApp, non branchés.
- Aucun test de concurrence contre une base, aucun parcours complet dans un navigateur.

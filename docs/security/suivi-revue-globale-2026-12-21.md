# Suivi de la revue du 21 décembre 2026

Ce document reprend les identifiants du [constat initial](revue-globale-2026-12-21.md).
Les changements sont dans le dépôt local. Les contrôles automatisés couvrent les parcours indiqués plus bas.
Les opérations propres aux données existantes et aux prestataires restent à réaliser avant ouverture.

## Catalogue et opérateurs

| Points     | Correction                                                                                                                                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1         | L'éditeur capture les données et le formulaire avant l'appel asynchrone.                                                                                                                                      |
| B2, B3, S1 | Les photos en attente comptent à la soumission. La mise en vente vérifie les photos approuvées, le statut de l'opérateur et ses pièces, dont GUIDE_LICENSE. Le contrôle nocturne lit les mêmes justificatifs. |
| B4, B6     | Génération en heure de Casablanca et délai de réservation sur chaque départ. Le catalogue, le devis et le démarrage du paiement contrôlent le délai.                                                          |
| B5, B9     | Tarifs modifiables et supprimables, conflit de période signalé, audience privée proposée. La vente standard doit conserver un tarif.                                                                          |
| B7, S9     | Section des annonces retirées, motif et réouverture en brouillon. Verrouillage pendant la relecture et contrôle de la version lors des décisions.                                                             |
| B8         | Dates du calendrier au format AAAA-MM-JJ et erreurs visibles.                                                                                                                                                 |

## Paiement et comptabilité

| Points            | Correction                                                                                                                                                                                                                                                                                               |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1 à A5           | Conversion des dates SQL, espèces et remboursements déduits, lien unique entre réservation et règlement exécuté. Le lot reprend les réservations éligibles non réglées jusqu'à sa date de fin, y compris celles antérieures à son début. Une ligne négative indique une dette et ne crée aucun virement. |
| A6, A7            | Les reports utilisent la tarification du panier, ajustent la capacité et programment le remboursement du trop-perçu. Un report tardif reste signalé pour l'annulation.                                                                                                                                   |
| A8, A12           | Le solde tient compte des remises et des remboursements déjà engagés. Inversion des écritures et tâches manuelles disponibles dans les règlements pour les ventes sans paiement en ligne.                                                                                                                |
| A9, A10, A17, A18 | Enregistrement atomique de l'événement et de son suivi, reprise des événements interrompus, clé d'intention persistée, verrou de commande lors de l'abandon et alerte sur montant incohérent.                                                                                                            |
| A11               | Clés réutilisées lors d'une nouvelle tentative sur le site et au comptoir. La commande est recherchée par sa clé avant une nouvelle prise de places.                                                                                                                                                     |
| A13, A14, A16     | Répartition de la remise par financeur, réservation du quota pendant les commandes en cours et inversion des remises au remboursement.                                                                                                                                                                   |
| A15               | Rapprochement des ventes, du registre, des captures, des déclarations de caisse et des remboursements. Les cartes au comptoir restent déclaratives en l'absence de flux bancaire du terminal.                                                                                                            |
| A19               | Commission considérée TTC, TVA ventilée à l'intérieur du montant prélevé au taux déjà configuré. Compteur transactionnel par émetteur et avoirs liés aux factures. Convention à valider par la comptabilité.                                                                                             |

## Accès et données

| Points         | Correction                                                                                                                                                                                                                                    |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S2, S3         | IP du frontal de confiance, budget d'échecs par référence partagé entre les accès au bon et limitation des refus de pointage. La saisie manuelle demande la référence et le code.                                                             |
| S4, S14        | Type signé sur les téléversements, contrôle des fichiers et des clés de stockage privées. Empreinte des justificatifs de litige calculée côté serveur.                                                                                        |
| S5             | Les erreurs SQL passent par un filtre qui retire les valeurs et les requêtes des journaux et des alertes.                                                                                                                                     |
| S6 à S8        | Budget quotidien par utilisateur au comptoir, limites par compte administrateur, chiffrement des secrets TOTP et script de reprise des comptes existants.                                                                                     |
| S10            | Confirmation par courriel distincte pour l'export et l'effacement. Les profils liés à l'adresse vérifiée sont traités ensemble. Suppression des PDF, anonymisation des avis et conservation des écritures financières.                        |
| S11, S12       | Page de désinscription, contrôle des deux coordonnées lors de l'envoi et déduplication par établissement, séjour et destinataire.                                                                                                             |
| S13, S15 à S17 | Cache vidé à la sortie et rôles relus au renouvellement. Le rôle Contenu ne peut pas écrire dans les litiges. Seul le responsable de l'hôtel modifie le widget et la sélection. La réception conserve l'usage du comptoir et la consultation. |

## Réservations et notifications

| Points         | Correction                                                                                                                                                  |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1, R2, R4, R6 | Verrouillage et relecture de la réservation et des places, conservation de la capacité réellement privatisée et ordre stable des départs à la confirmation. |
| R3, R5         | Absence refusée avant le départ et affichage du contrôle résident sur la feuille de route.                                                                  |
| R7             | Le calcul de capacité partagée utilise le maximum des occupations simultanées.                                                                              |
| N1, N2         | Reprise des bons et des avis d'annulation en échec, renvoi manuel après épuisement des tentatives.                                                          |
| N3, N4         | Délai borné pour la mise en file, alertes d'échéance et clé distincte à chaque retrait.                                                                     |
| N5, N6         | Sortie du processus après erreur fatale, rappels limités aux départs futurs et prise en compte des réponses HTTP en erreur pour les alertes.                |

## Interfaces

| Points      | Correction                                                                                                                                                                                                                 |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| W1, W5      | Un bon annulé ou utilisé est marqué inactif. Le cache hors ligne reconnaît les trois langues et conserve la dernière réponse métier en cas de panne. Sans réseau, seule la dernière situation synchronisée est disponible. |
| W2 à W4     | Nouvelle tentative de paiement, message adapté au remboursement nul et distinction entre panne du catalogue et absence de fiche.                                                                                           |
| W6, W7, W11 | Départs passés filtrés, saisie des effectifs modifiable, langue transmise au devis, centimes conservés et code modifié à revalider.                                                                                        |
| W8 à W10    | Prix de groupe et paliers au comptoir et dans le widget, bornes d'effectif et prix saisonnier sur la fiche.                                                                                                                |
| O1 à O4     | Correction O1 conservée depuis `8399d9d`, renouvellement de session et retour à la connexion dans les trois outils, remise à zéro de l'annulation et actions conditionnées au rôle.                                        |
| O5 à O8     | Geste commercial chiffrable, erreurs de chargement et d'action visibles, rétrocession vide distincte de zéro et motifs de refus affichés.                                                                                  |
| O9, O10     | Listes enregistrées dès la première traduction et orientation EXIF prise en compte.                                                                                                                                        |

## Exploitation

| Points      | Correction                                                                                                                                                                                                                                                  |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1, P4 à P7 | Paramètres SMTP transmis aux deux processus, suppression des ports hôte en production, configuration des origines publiques et [procédure de déploiement](../runbooks/production-deployment.md) avec premier administrateur, proxy et image de maintenance. |
| P2, P3, P10 | [Sauvegarde et restauration](../runbooks/backup-restore.md) de la base et des objets avec manifeste, arguments stricts, réapplication des droits et mise à jour de la documentation.                                                                        |
| P8, P9      | Analyse de tous les commits accessibles en CI et exécution des tests PostgreSQL sur une pile de test distincte avec migrations et rôle applicatif.                                                                                                          |
| Dépendances | Versions corrigées et verrou pnpm actualisé. L'audit de production du dépôt ne signale plus les 14 alertes.                                                                                                                                                 |

## Contre-vérification

Six défauts restaient après la première correction. Chacun a maintenant un test.

| Points | Correction                                                                                                                                                                                                                            |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A2     | Un opérateur dont le solde est négatif n'a plus de ligne dans le lot. Ses réservations restent ouvertes et la dette est déduite du lot suivant. Le total du lot ne soustrait plus de dettes.                                          |
| A3     | La migration 0030 garde ce que chaque règlement a couvert. Un remboursement à la charge de l'opérateur décidé après le règlement est repris au lot suivant, même si la réservation est remboursée. Un litige ouvert le gèle toujours. |
| A6     | Le changement de date compare le prix payé avec le nouveau prix diminué de la même remise. Un client qui a utilisé un code promo peut à nouveau changer de date au même prix.                                                         |
| A10    | Choisir un autre moyen de paiement clôt la tentative non encore acceptée par le prestataire. Si elle est encaissée plus tard, le remboursement automatique de la capture inutile s'applique.                                          |
| A15    | La réconciliation compare les remboursements décidés dans la journée avec la part exécutée depuis. Un remboursement payé le lendemain ne crée plus d'écart. Un remboursement encore dû reste signalé.                                 |
| N4     | Plus de rappel pour une pièce déjà remplacée par une pièce valide plus récente du même type, ni pour un opérateur sorti de la plateforme.                                                                                             |

## Vérifications et limites

- Compilation, contrôle TypeScript, lint et tests avec `pnpm exec turbo run build typecheck lint test`.
- Base et API dans Docker avec `pnpm run test:integration`. Les tests sur PostgreSQL sont volontairement ignorés hors de cette pile en l'absence des URL de test.
- Recettes `test:publish`, `test:funnel` et `test:acceptance` sur une base dédiée avec Mailpit, MinIO et le simulateur de paiement. Ne pas les lancer sur la base des tests d'intégration. Les écritures artificielles de ces tests faussent la réconciliation de la journée.
- Vérification des options de sauvegarde et du chiffrement, restauration PostgreSQL dans une seconde base, contrôle des privilèges et aller-retour d'un objet chiffré dans un MinIO temporaire.
- Les parcours API ne remplacent pas une recette sur navigateur et téléphone. Les fournisseurs réels de paiement et WhatsApp restent à brancher. Aucun paiement réel ni déploiement public ne fait partie de ces contrôles.

## Reprise des installations existantes

1. Sauvegarder puis tester la restauration. Préparer la clé TOTP dédiée et conserver la même clé pour tous les processus qui en ont besoin.
2. Contrôler la migration 0027 sur une copie. Les anciennes règles ne référencent pas directement les départs générés. La migration déduit leur origine et laisse en place les horaires déjà engagés. Vérifier les avertissements avec les opérateurs.
3. Rapprocher les historiques de 0028 des relevés bancaires. L'ancienne base ne conservait pas la composition des lots. Recréer les brouillons antérieurs à la migration et faire valider les montants, avoirs et conventions de 0029. La migration 0030 considère comme soldé ce que 0028 a reconstitué. Un remboursement passé après un lot réel depuis 0028 est repris au lot suivant : vérifier ces montants avant le premier lot.
4. Appliquer les migrations et le chiffrement des comptes selon le guide de déploiement. Vérifier le premier accès administrateur, le relais SMTP et les en-têtes du proxy avant d'autoriser les ventes.

# Registre des traitements (ENF-09)

> Loi 09-08, CNDP, RGPD. Ce registre décrit **ce que le logiciel fait réellement**,
> table par table, pour que la déclaration CNDP et la politique de
> confidentialité soient rédigées à partir des faits et non d'une intention.

**Ce document n'est pas un avis juridique et n'en tient pas lieu.** Les mentions
légales, la déclaration CNDP, les contrats de sous-traitance et les CGU relèvent
du conseil juridique retenu par l'entreprise. Ce qui est écrit ici est
vérifiable dans le code et dans le schéma : c'est la matière première de ces
documents, pas leur substitut.

Dernière vérification contre le schéma : migrations `0000` à `0023`.

---

## 1. Voyageurs

|                   |                                                                                                                                                                                                                                                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Finalité**      | Vendre, exécuter et prouver une réservation d'activité.                                                                                                                                                                                                                                                            |
| **Base légale**   | Exécution du contrat. Le paiement, le bon d'échange et le point de rendez-vous en découlent directement.                                                                                                                                                                                                           |
| **Personnes**     | Toute personne réservant sur le site, au comptoir d'un hébergement, ou via le widget.                                                                                                                                                                                                                              |
| **Données**       | Nom complet, courriel, téléphone, nationalité, langue, résidence déclarée (`customers`) ; note libre au moment de la réservation (`bookings.customer_note`) ; composition du groupe.                                                                                                                               |
| **Sensibilité**   | `customer_note` est le champ le plus sensible de la plateforme : les voyageurs y écrivent une allergie, un fauteuil roulant, un enfant sujet au mal des transports — donc, en pratique, des données de santé. Il n'est jamais indexé, jamais exporté vers un tiers, et il est le premier champ effacé sur demande. |
| **Destinataires** | L'opérateur de l'expérience réservée (nom, téléphone, note, sur sa feuille de route uniquement) ; l'hébergement lorsqu'il a pris la réservation ; le prestataire de paiement pour la transaction.                                                                                                                  |
| **Conservation**  | Identité : jusqu'à demande d'effacement. Factures, écritures et paiements : dix ans (obligations comptables).                                                                                                                                                                                                      |
| **Droits**        | Accès et effacement en libre-service : `/{langue}/donnees/`, authentifié par la référence du bon et son code à six chiffres.                                                                                                                                                                                       |

**Ce que l'effacement fait exactement** — `PrivacyService.eraseSubject` :

- `customers` : nom remplacé par une constante, courriel, téléphone et
  nationalité vidés, `deleted_at` posé ;
- `bookings.customer_note` : vidée ;
- `reviews` : titre et corps vidés, **la note chiffrée est conservée** ;
- `disputes.description` : vidée sur les litiges clos ;
- `audit_log` : une entrée `PRIVACY_ERASURE` portant le seul identifiant.

**Ce que l'effacement ne fait pas**, et pourquoi : il ne supprime aucune ligne.
Le registre financier est en ajout seul et les factures se conservent dix ans ;
un droit à l'effacement ne supprime pas la comptabilité d'une entreprise. La
ligne demeure et dit qu'une vente de 620 MAD a eu lieu à telle date, sans plus
dire par qui. Détacher la réservation de son client — `customer_id` à `NULL` —
casserait les clés étrangères par lesquelles le registre se réconcilie ; la
ligne reste, rattachée à une fiche client vide.

La note d'un avis publié est effacée, **sa note chiffrée non**. Supprimer le
score réécrirait le classement d'un opérateur pour une raison étrangère à cet
opérateur : c'est un préjudice à un tiers, auquel le droit à l'effacement ne
s'étend pas.

---

## 2. Opérateurs

|                   |                                                                                                                                                                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Finalité**      | Vérifier qu'un opérateur peut légalement vendre, et le payer.                                                                                                                                                                         |
| **Base légale**   | Exécution du contrat ; obligation légale pour les pièces de conformité.                                                                                                                                                               |
| **Données**       | Raison sociale, ICE, RC, forme juridique, nom du contact, téléphone, WhatsApp, courriel, ville, adresse, IBAN et titulaire (`operators`) ; pièces justificatives (`operator_documents`) — RC, CIN, licence de guide, attestation RCP. |
| **Destinataires** | Personnel Aslivo habilité uniquement. Les pièces sont dans un stockage privé, servies par URL signée à durée limitée, jamais publiques.                                                                                               |
| **Conservation**  | Durée de la relation, puis dix ans pour ce qui touche à la facturation.                                                                                                                                                               |

Une CIN et une licence de guide sont des pièces d'identité. Elles ne
transitent jamais par un canal public et ne figurent dans aucun export.

---

## 3. Clients d'hébergement — message avant l'arrivée (EF-240)

|                   |                                                                                                                                                                                                                                                           |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Finalité**      | Proposer des activités cinq jours avant l'arrivée, pour le compte de l'hébergement.                                                                                                                                                                       |
| **Base légale**   | **Celle de l'hébergement, déclarée à l'import** : consentement recueilli à la réservation, intérêt légitime formalisé, ou demande du client. Le motif et sa référence sont stockés avec le lot (`prearrival_batches.consent_basis`, `consent_reference`). |
| **Rôle d'Aslivo** | **Sous-traitant.** Ces personnes sont clientes de l'hébergement et n'ont jamais entendu parler d'Aslivo. Un accord de sous-traitance écrit est requis pour chaque hébergement — c'est une question ouverte inscrite au plan, non résolue par le code.     |
| **Données**       | Nom, téléphone, courriel, langue, dates d'arrivée et de départ.                                                                                                                                                                                           |
| **Conservation**  | **Trente jours après l'arrivée**, purge automatique par tâche nocturne (`PREARRIVAL_RETENTION_DAYS`), bornée en base à quatre-vingt-dix jours.                                                                                                            |
| **Opposition**    | Lien dans chaque message ; le refus est stocké en empreinte du contact, pas en clair, et vaut pour tous les hébergements.                                                                                                                                 |

---

## 4. Journaux et traces techniques

|                  |                                                                                                                                                                                                                                         |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Finalité**     | Sécurité, diagnostic, preuve des décisions.                                                                                                                                                                                             |
| **Données**      | `audit_log` : qui a fait quoi, sur quelle entité, avec l'IP et l'agent utilisateur. `notifications` : quoi a été envoyé, à quel type de destinataire, quand. Journaux applicatifs : identifiant de corrélation, méthode, route, statut. |
| **Rédaction**    | Le logger rédige les champs sensibles connus. Les journaux ne contiennent ni corps de requête ni jeton.                                                                                                                                 |
| **Conservation** | `audit_log` est en ajout seul et se conserve avec la comptabilité. Les journaux applicatifs : trente jours (voir `docs/runbooks/supervision.md`).                                                                                       |

`audit_log` conserve une entrée d'effacement. Elle ne porte que l'identifiant :
la trace d'avoir effacé ne peut pas contenir ce qui a été effacé.

---

## 5. Sous-traitants et transferts

| Sous-traitant                                | Ce qu'il voit                                    | Où                                                                                       |
| -------------------------------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| Hébergeur applicatif                         | Tout, par nature                                 | À déterminer — **le choix d'une localisation hors Maroc est un transfert et se déclare** |
| Prestataire de paiement (CMI, international) | Identité et montant de la transaction            | Selon le contrat                                                                         |
| Messagerie sortante (SMTP, WhatsApp)         | Destinataire et contenu du message               | Selon le contrat                                                                         |
| Stockage objet                               | Photographies, bons en PDF, pièces de conformité | Même localisation que la base                                                            |

Aucune donnée personnelle n'est transmise à un service d'analyse d'audience :
il n'y en a aucun sur le site voyageur, ce qui est aussi la raison pour
laquelle il n'affiche pas de bandeau de consentement.

---

## 6. Mesures techniques

- Chiffrement en transit (TLS) et **sauvegardes chiffrées** en AES-256-GCM
  (ENF-11, `scripts/lib/backup-crypto.mjs`).
- Rôle applicatif restreint : `REVOKE UPDATE, DELETE` sur les tables en ajout
  seul, doublé de déclencheurs — un effacement de journal n'est pas seulement
  interdit par convention.
- Bons d'échange authentifiés par une paire référence + code ; la référence
  seule vient d'une séquence et n'autorise rien.
- Purge automatique des listes d'arrivées, avec borne en base.
- Cloisonnement par origine : quatre bundles distincts, de sorte qu'une session
  de back-office n'est jamais joignable depuis une page qu'un visiteur peut
  ouvrir.

---

## Ce qui reste à faire, et qui n'est pas du code

1. **Déclaration CNDP** — à déposer avant l'ouverture commerciale.
2. **Accords de sous-traitance** — un par hébergement utilisant le message
   avant l'arrivée, et un par sous-traitant technique.
3. **Politique de confidentialité et CGU** — rédigées par le conseil juridique,
   à partir de ce registre.
4. **Registre des violations** — procédure et destinataire, avec le délai de
   soixante-douze heures.

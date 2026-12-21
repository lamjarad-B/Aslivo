# Aslivo — Guide de démonstration locale

Le jeu de démonstration comprend **23 comptes** répartis entre l’administration, la conciergerie et les prestataires. Le voyageur réserve sans compte.

| Interface                               | Accès                               | Comment se connecter                                          |
| --------------------------------------- | ----------------------------------- | ------------------------------------------------------------- |
| [Voyageur](http://localhost:3100)       | Public                              | Aucune connexion                                              |
| [Prestataire](http://localhost:3102)    | 10 opérateurs                       | Courriel puis code reçu dans [Mailpit](http://localhost:8026) |
| [Conciergerie](http://localhost:3103)   | 3 responsables et 6 réceptionnistes | Code établissement, nom et PIN                                |
| [Administration](http://localhost:3104) | 4 rôles                             | Courriel, mot de passe et code temporaire                     |

**[Ouvrir les mots de passe et les PIN locaux](./.env.demo-comptes.json)** dans l’éditeur. Chercher le courriel ou le nom du collaborateur. Ce fichier et `.env.demo-totp.json` restent sur la machine et sont exclus de Git. Ne pas les partager.

## Préparer une session

Si l’application et les comptes sont déjà prêts, passer directement aux scénarios. Sinon, depuis la racine du projet configuré, lancer `pnpm run dev` et laisser ce terminal ouvert. Une fois la base locale migrée et l’API prête, utiliser un deuxième terminal pour charger les données manquantes.

```bash
pnpm run seed:demo
pnpm run seed:demo --kit-only
pnpm run demo:accounts
```

La dernière commande réutilise les identifiants locaux existants. Pour changer de rôle, fermer la session précédente ou utiliser des profils de navigateur distincts. Les onglets d’un même profil partagent les cookies de localhost.

### Parcours conseillé en équipe

1. Le voyageur repère une activité à Marrakech pour deux personnes demain.
2. Le réceptionniste la réserve au comptoir **une seule fois**. Il note la référence, l’activité, l’horaire et le montant.
3. Le responsable retrouve le départ dans son tableau de bord. Le support recherche la référence exacte.
4. Le prestataire vérifie la fiche de l’activité. Les opérations contrôlent l’établissement et l’administrateur consulte le journal d’audit.

Pour une visite sans modification de la base, s’arrêter avant **Réserver** et utiliser une référence de test existante pour le support. Les résultats ci-dessous sont les critères à vérifier pendant la démonstration.

## Voyageur

**Lien** : <http://localhost:3100>

**Accès direct** : [Expériences](http://localhost:3100/fr/experiences) · [Destinations](http://localhost:3100/fr/destinations) · [Panier](http://localhost:3100/fr/panier) · [Retrouver une réservation](http://localhost:3100/fr/retrouver)

### V1 — Trouver une activité et vérifier son prix

1. Sur [l’accueil](http://localhost:3100), choisir **Marrakech**, demain et **2 personnes**, puis **Rechercher**.
2. Ouvrir une activité disponible. Comparer les photos, le titre, la durée et les horaires entre la carte et la fiche.
3. Choisir un départ, ajouter l’activité au panier et continuer jusqu’au formulaire de réservation.

**Résultat attendu** — Le panier reprend le bon départ et le nombre de voyageurs. Le total correspond au tarif du groupe et le formulaire est accessible sans créer de compte.

### V2 — Changer de ville et vider le panier

1. Revenir à l’accueil, rechercher **Fès**, puis **Essaouira** pour demain.
2. Vérifier la ville de chaque résultat. Si une recherche est vide, utiliser **Réinitialiser** puis relancer la recherche avec deux personnes.
3. Retourner au panier, retirer l’activité de V1 et actualiser la page.

**Résultat attendu** — La liste suit la ville choisie et le panier reste vide après actualisation.

## Conciergerie

**Lien** : <http://localhost:3103>

**Accès direct** : [Comptoir](http://localhost:3103/) · [Tableau de bord](http://localhost:3103/dashboard) · [Sélection maison](http://localhost:3103/selection) · [Widget](http://localhost:3103/widget) · [Avant l’arrivée](http://localhost:3103/prearrival)

Dans [la conciergerie](http://localhost:3103), saisir le code de l’établissement, choisir son nom et entrer le PIN à six chiffres du fichier local.

| Établissement       | Code             | Responsable   | Réception 1   | Réception 2  |
| ------------------- | ---------------- | ------------- | ------------- | ------------ |
| Riad Atlas Démo     | `demo-marrakech` | Leïla Atlas   | Yanis Atlas   | Salma Atlas  |
| Hôtel Médina Démo   | `demo-fes`       | Karim Médina  | Inès Médina   | Omar Médina  |
| Maison Mogador Démo | `demo-essaouira` | Nadia Mogador | Samir Mogador | Lina Mogador |

Les deux rôles utilisent la même interface. Les scénarios répartissent les tâches entre les collaborateurs.

### C1 — Réception 1 · Réserver au comptoir

1. Avec **Yanis Atlas**, ouvrir **Comptoir**, choisir **Demain** et **2 personnes**. Repérer un départ à Marrakech avec deux places libres. Noter le nombre de places.
2. Choisir un total inférieur à 1 500 MAD pour le parcours simple en espèces. Saisir **Camille Démo**, `+12025550123`, `camille@demo.invalid` et la chambre **204**.
3. Choisir **Espèces sur place** et cliquer une seule fois sur **Réserver**. Sur l’écran **Réservé**, copier la référence et noter la commission affichée.

**Résultat attendu** — Une référence unique apparaît. Vérifier ensuite la réception du bon dans [Mailpit](http://localhost:8026). La réservation consomme des places dans la base locale.

### C2 — Réception 2 · Contrôler les disponibilités

1. Avec **Salma Atlas**, reprendre le même départ après C1. Comparer les places avec le relevé de Yanis.
2. Passer de deux à une personne, puis alterner entre **Aujourd’hui** et **Demain**.

**Résultat attendu** — Deux places ont été prises si aucune autre réservation n’est intervenue. Un départ complet disparaît des résultats. Les tarifs et disponibilités suivent les critères choisis.

### C3 — Responsable · Vérifier les ventes et la sélection

1. Avec **Leïla Atlas**, ouvrir le [tableau de bord](http://localhost:3103/dashboard). Chercher le départ de C1 dans **Départs à venir**.
2. Ouvrir [Sélection maison](http://localhost:3103/selection) et relever les activités choisies pour le riad.
3. Fermer la session et refaire le contrôle avec **Karim Médina**, puis **Nadia Mogador**.

**Résultat attendu** — Chaque hôtel retrouve sa propre sélection. La réservation du riad ne figure pas dans les ventes des deux autres établissements. Le comptoir peut aussi proposer des départs plus éloignés.

### C4 — Réceptions de Fès et d’Essaouira · Comparer deux comptoirs

Avec **Inès Médina** puis **Samir Mogador**, rechercher deux places pour demain et relever la ville et la distance du premier résultat. Avec **Omar Médina** puis **Lina Mogador**, ouvrir un départ local et comparer **Porté sur la note** et **Espèces sur place** sans valider.

**Résultat attendu** — Les activités proches de chaque hôtel apparaissent en tête lorsqu’elles sont disponibles. Le mode de règlement sélectionné change sans créer de réservation.

## Administration

**Lien** : <http://localhost:3104>

Les sections s’ouvrent depuis le menu, sans adresse propre.

Dans [l’administration](http://localhost:3104), utiliser le courriel ci-dessous et le mot de passe du fichier local. À la demande du second facteur, exécuter la commande du rôle à la racine du projet et saisir les six chiffres affichés. Si le code expire, relancer la commande.

| Rôle           | Courriel               | Commande                     |
| -------------- | ---------------------- | ---------------------------- |
| Administrateur | `admin@demo.invalid`   | `pnpm run demo:code ADMIN`   |
| Opérations     | `ops@demo.invalid`     | `pnpm run demo:code OPS`     |
| Contenu        | `content@demo.invalid` | `pnpm run demo:code CONTENT` |
| Support        | `support@demo.invalid` | `pnpm run demo:code SUPPORT` |

Le menu peut afficher des sections réservées à d’autres rôles. Si la vue initiale refuse l’accès, ouvrir directement la section indiquée pour le profil.

### A1 — ADMIN · Examiner le journal d’audit

Ouvrir **Audit** et copier l’identifiant d’entité (UUID) affiché sur une entrée. Le coller dans **Filtrer par identifiant d’entité**, cliquer sur **Filtrer**, puis retirer le filtre. Si le journal est vide, vérifier que l’écran affiche **Aucune entrée**.

**Résultat attendu** — Le filtre limite les événements à l’entité choisie. Sa suppression rétablit la liste.

### A2 — OPS · Contrôler le réseau hôtelier

Ouvrir **Établissements**, retrouver les trois noms de la table de conciergerie et comparer les villes et les modèles de facturation. Ouvrir ensuite **Réconciliation** et vérifier le chargement de la journée.

**Résultat attendu** — Fès fonctionne par abonnement. Marrakech et Essaouira fonctionnent à la commission. Une journée sans mouvement peut être vide.

### A3 — CONTENT · Examiner une fiche avant publication

Ouvrir **Revue catalogue**. Si une fiche attend une décision, examiner son contenu et ses visuels sans l’approuver ni la refuser. Si la file est vide, ouvrir le compte Pro de Dar Zellij et vérifier le statut de son activité.

**Résultat attendu** — La file se charge. Un catalogue composé uniquement de fiches déjà actives peut laisser cette file vide. Aucune publication ne change pendant ce contrôle.

### A4 — SUPPORT · Retrouver la réservation d’un client

Ouvrir **Réservations**, rechercher la référence de C1 et ouvrir le dossier. Comparer le client, le départ et le montant avec les notes du comptoir. Refaire la recherche avec `Camille Démo`.

**Résultat attendu** — La référence identifie le bon dossier. La recherche par nom peut retourner plusieurs séjours. Ne déclencher ni annulation ni remboursement pendant ce contrôle.

## Prestataires

**Lien** : <http://localhost:3102>

**Accès direct** : [Feuille de route](http://localhost:3102/roadsheet) · [Expériences](http://localhost:3102/experiences) · [Tableau de bord](http://localhost:3102/dashboard) · [Codes de connexion dans Mailpit](http://localhost:8026)

Dans [l’espace Pro](http://localhost:3102), saisir le courriel choisi. Ouvrir [Mailpit](http://localhost:8026), sélectionner le message le plus récent destiné à cette adresse et recopier son code dans l’espace Pro.

| Prestataire        | Ville       | Courriel                       |
| ------------------ | ----------- | ------------------------------ |
| Atlas Medina       | Marrakech   | `atlas-medina@demo.invalid`    |
| Dar Zellij         | Marrakech   | `dar-zellij@demo.invalid`      |
| Erg Chebbi Nomades | Merzouga    | `erg-chebbi@demo.invalid`      |
| Rif Bleu           | Chefchaouen | `rif-bleu@demo.invalid`        |
| Fès Artisans       | Fès         | `fes-artisans@demo.invalid`    |
| Mogador Surf       | Essaouira   | `mogador-surf@demo.invalid`    |
| Souss Nature       | Agadir      | `souss-nature@demo.invalid`    |
| Ouarzazate Ciné    | Ouarzazate  | `ouarzazate-cine@demo.invalid` |
| Oudayas Découverte | Rabat       | `oudayas@demo.invalid`         |
| Détroit Excursions | Tanger      | `detroit@demo.invalid`         |

### P1 — Vérifier une fiche et la séparation des comptes

Avec **Atlas Medina**, ouvrir [les expériences](http://localhost:3102/experiences) et retrouver _La médina de Marrakech au lever du jour_. Comparer son titre avec la fiche publique. Se déconnecter puis ouvrir la même rubrique avec **Dar Zellij**.

**Résultat attendu** — Dar Zellij retrouve _Atelier tajine dans une maison de famille_. Il ne peut pas modifier la fiche d’Atlas Medina, même si les deux prestataires sont à Marrakech.

### P1 bis — Modifier une fiche et la faire valider à nouveau

1. Avec **Atlas Medina**, ouvrir _La médina de Marrakech au lever du jour_. Cliquer sur **Mettre en pause**, puis sur **Modifier la fiche**.
2. Changer la durée, cliquer sur **Enregistrer**, puis sur **Soumettre pour vérification**.
3. Dans l’administration, avec le profil **Contenu**, ouvrir **Revue catalogue**, examiner la fiche et l’approuver. Si des clients ont déjà réservé, leurs départs apparaissent sous **Réservations à venir**.

**Résultat attendu** — Les champs sont grisés tant que la fiche est en ligne ou en pause. L’activité disparaît du site voyageur dès la pause et n’y revient qu’après l’approbation. Ce scénario modifie la base locale : aller jusqu’à l’approbation pour remettre l’activité en vente.

### P2 — Préparer un départ

Avec **Mogador Surf**, ouvrir la [feuille de route](http://localhost:3102/roadsheet). Si des départs sont affichés, ouvrir l’aperçu d’impression et exporter le CSV. Comparer les horaires et les effectifs avec l’écran.

**Résultat attendu** — L’export reprend les lignes affichées. Sans départ, l’export est désactivé. Refaire ce test le jour du départ de C1 avec le prestataire correspondant.

### P3 — Vérifier le catalogue dans chaque ville

Pour chacun des autres prestataires, ouvrir ses expériences, noter le titre d’une fiche active et rechercher la ville correspondante sur le site voyageur pour une date disponible.

**Résultat attendu** — La fiche publique correspond à la bonne ville et présente ses photos. En l’absence de résultat, vérifier d’abord la date, les places disponibles et le statut de la fiche.

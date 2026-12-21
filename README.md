# Aslivo

Plateforme marocaine de réservation d'expériences et d'activités touristiques.

Quatre produits sur un socle commun : le site voyageur, l'espace opérateur, le module de
conciergerie hôtelière et le back-office.

> **Statut : les vingt phases sont livrées, rien n'est en production.** Les quatre interfaces
> existent et sont servies. L'état vérifié des douze critères d'acceptation figure dans
> [`docs/traceability/acceptance-v1.md`](docs/traceability/acceptance-v1.md) — **dix sont prouvés**,
> et le document dit sans détour pourquoi les deux autres ne le sont pas : ils demandent une mesure
> avec de vraies personnes et un vrai téléphone, pas du code supplémentaire.

## Démarrage

Prérequis : **Node ≥ 22**, **pnpm 9** et **Docker**.

```bash
corepack enable     # inutile si pnpm est déjà installé — voir ci-dessous
pnpm run setup      # installe les dépendances et génère un .env local avec des secrets aléatoires
pnpm run dev        # construit et démarre la pile Docker
pnpm run db:setup   # applique les migrations — obligatoire au premier démarrage
```

Sous Windows, `corepack enable` échoue souvent en
`EPERM: operation not permitted, open 'C:\Program Files\nodejs\yarn'` : corepack écrit ses raccourcis
dans le répertoire d'installation de Node, protégé en écriture. **Si `pnpm --version` répond déjà
9.x, sautez cette ligne** — elle ne sert qu'à installer pnpm. Sinon : `npm i -g pnpm@9.15.4`, ou un
terminal ouvert en administrateur.

**Les quatre étapes sont nécessaires, dans cet ordre.** `pnpm run dev` démarre les conteneurs mais
ne crée pas le schéma : sans `db:setup`, l'API répond à ses sondes de santé et échoue sur la
première requête métier, ce qui ressemble à un bug applicatif alors que la base est simplement
vide. `db:setup` doit venir après `dev` puisqu'il lui faut un PostgreSQL joignable.

`dev` reste au premier plan et affiche les journaux — **lancer `db:setup` dans un second terminal**.
Le premier démarrage compile cinq images et prend plusieurs minutes.

Vérifier que la pile est prête :

```bash
curl http://localhost:3101/health/ready   # {"ready":true}
curl http://localhost:3100/fr/            # page d'accueil rendue côté serveur
```

Une fois la pile démarrée :

| Service          | URL                              | Rôle                                               |
| ---------------- | -------------------------------- | -------------------------------------------------- |
| Site voyageur    | http://localhost:3100            | Next.js 15, rendu serveur                          |
| Espace opérateur | http://localhost:3102            | SPA React, relaie `/api` sur sa propre origine     |
| Conciergerie     | http://localhost:3103            | Comptoir hôtelier — origine séparée                |
| Back-office      | http://localhost:3104            | Administration — origine séparée                   |
| API              | http://localhost:3101            | NestJS + Fastify, routes sous `/api/v1`            |
| Santé de l'API   | `/health/live` · `/health/ready` | Hors du préfixe versionné, pour les orchestrateurs |
| Mailpit          | http://localhost:8026            | Capture des courriels locaux — rien ne sort        |
| Console MinIO    | http://localhost:9003            | Stockage objet (identifiants dans `.env`)          |
| PostgreSQL       | `localhost:5433`                 | Base + PostGIS                                     |
| Redis            | `localhost:6380`                 | Cache, verrous de jauge, files BullMQ              |

Les ports publiés sur l'hôte sont volontairement décalés des ports standards afin de cohabiter avec
d'autres piles Docker. À l'intérieur du réseau Docker, les ports restent standards. Ils sont
configurables via les variables `*_HOST_PORT` du fichier `.env`.

### Voir le site rempli

Une base fraîche ne contient que les dix catégories de la taxonomie : le catalogue est vide et le
site affiche « aucune expérience » sans que rien ne soit cassé.

```bash
pnpm run db:seed      # les dix catégories — d'abord
pnpm run seed:demo    # douze expériences, neuf villes, photographies réelles
pnpm run seed:demo --kit-only  # six activités supplémentaires avec les visuels locaux du prototype
```

`seed:demo` écrit dix opérateurs vérifiés, douze expériences rédigées **en trois langues**, six
semaines de départs, et va chercher les photographies sur Wikimedia Commons — de vraies images du
Maroc, sous licence libre, dont l'auteur est affiché sous la galerie.

L’option `--kit-only` fonctionne aussi après la création des catégories, sans accès à Wikimedia.
Elle ajoute des départs quotidiens pendant 42 jours et préserve les créneaux existants.
À Safi, l’atelier dispose de deux places pour tester la recherche avec deux puis trois voyageurs.
Pour compléter les galeries vides du jeu initial sans modifier les départs, utilisez
`pnpm run seed:demo --photos-only`. En cas de panne du moteur de recherche Wikimedia, le script
consulte la catégorie de la destination.
Sur une base créée avant l’ajout du bouton « Modifier la fiche », `pnpm run seed:demo --complete`
ajoute les agréments de guide et les photos qui manquent pour soumettre à nouveau une fiche.

Trois choses à en savoir :

- **Aucun avis n'est fabriqué.** Un avis appartient à une réservation scannée (RG-250) ; en inventer
  un demanderait d'inventer une réservation, et une réservation sans écriture comptable laisse la
  journée en écart du montant exact. Le catalogue affiche « pas encore d'avis », ce qui est la
  vérité d'une place de marché neuve.
- **Rien ne désigne une entreprise réelle**, et le pied de page le dit sur chaque page.
- **Commons limite le débit.** Le script est donc lent, poli, et **reprenable** : relancez-le et il
  ne retéléchargera que ce qui manque. Un `--no-photos` donne la structure seule en deux secondes.

Les recettes, elles, écrivent leurs données par les **vraies routes** et servent à prouver, pas à
peupler :

```bash
export DATABASE_MIGRATION_URL="postgresql://aslivo_migration:<mdp>@localhost:5433/aslivo"
pnpm run test:publish     # critère 1 — du brouillon vide à l'annonce publiée
pnpm run test:funnel      # critère 2 — panier deux opérateurs, payé, avec bons
pnpm run test:acceptance  # critère 12 — 50 réservations sur trois modes de règlement
```

Le mot de passe se lit dans `DATABASE_MIGRATION_URL` du fichier `.env` ; le port hôte y est 5433 et
non 5432, car ces scripts tournent **hors** du réseau Docker.

### Comptes de démonstration en développement local

Consultez [le guide de démonstration](./demo.md) pour les accès et les scénarios de test par profil.

Après les migrations et le chargement du catalogue de démonstration, lancez
`pnpm run demo:accounts`. La commande réutilise les comptes à chaque exécution.
Les mots de passe et PIN sont dans `.env.demo-comptes.json` et les secrets du
second facteur dans `.env.demo-totp.json`. Gardez ces deux fichiers privés sur
votre machine. Ils sont exclus de Git. Déconnectez-vous entre deux profils
ou utilisez des profils de navigateur distincts pour isoler les sessions.

| Interface        | Accès                                                                         |
| ---------------- | ----------------------------------------------------------------------------- |
| Site voyageur    | aucune connexion — le catalogue est public                                    |
| Espace opérateur | code à usage unique par courriel, à lire dans Mailpit (http://localhost:8026) |
| Conciergerie     | `demo-marrakech`, `demo-fes` ou `demo-essaouira`, puis nom et PIN personnel   |
| Back-office      | Courriel et mot de passe du fichier local, puis `pnpm run demo:code ADMIN`    |

Remplacez `ADMIN` par `OPS`, `CONTENT` ou `SUPPORT` selon le compte choisi.
Chaque comptoir dispose d'un responsable et de deux réceptionnistes.
Pour l'espace opérateur, essayez `atlas-medina@demo.invalid` après le chargement du catalogue.

### Mise à niveau locale

Pour un `.env` existant, ajouter `TOTP_ENCRYPTION_KEY` avec 32 octets aléatoires en hexadécimal
(`openssl rand -hex 32`) si elle manque. Conserver la même clé à chaque démarrage.
Après sauvegarde, compiler les dépendances avec `pnpm exec turbo run build --filter=@aslivo/integrations`,
appliquer les migrations avec `pnpm run db:setup` sur la pile locale, puis exécuter
`node scripts/encrypt-totp.mjs` avant toute connexion administrateur. Recréer les conteneurs
pour charger les variables. La création de compte, les comptes démo et les recettes de publication
et de comptoir utilisent aussi le module compilé de chiffrement.
Pour la production, suivre le [guide de déploiement](docs/runbooks/production-deployment.md).

### Création manuelle d'un administrateur

`admin:create` lit ses paramètres dans l'environnement, jamais en argument — un argument atterrit
dans l'historique du shell et dans la liste des processus :

```bash
ADMIN_EMAIL=vous@example.com ADMIN_PASSWORD='au moins douze caractères' \
ADMIN_ROLE=ADMIN pnpm run admin:create
```

Le script affiche une URI `otpauth://` **une seule fois** : à coller dans une application
d'authentification immédiatement. Le secret n'est pas relisible ensuite, et le compte ne peut pas se
connecter sans son second facteur.

L'espace opérateur relaie `/api` vers l'API **sur sa propre origine**, et ce n'est pas un confort :
le cookie de rafraîchissement est `SameSite=Strict` et ne serait jamais transmis depuis une autre
origine. Servir le bundle et l'API sur deux domaines ferait expirer chaque session au bout de
quinze minutes.

### En cas de problème

| Symptôme                                     | Cause probable                                                |
| -------------------------------------------- | ------------------------------------------------------------- |
| L'API démarre puis échoue sur chaque requête | `pnpm run db:setup` n'a pas été lancé                         |
| Un conteneur redémarre en boucle             | Variable manquante dans `.env` — `pnpm run docker:logs`       |
| Un port est déjà pris                        | Ajuster le `*_HOST_PORT` correspondant dans `.env`            |
| Repartir de zéro                             | `pnpm run down`, puis `docker volume rm aslivo_postgres-data` |

## Commandes

L'interface canonique est `pnpm run <tâche>`, identique sur les trois systèmes. Un `Makefile` est
fourni comme simple alias pour les utilisateurs Unix.

| Commande                                 | Effet                                                     |
| ---------------------------------------- | --------------------------------------------------------- |
| `pnpm run setup`                         | Installe les dépendances et crée `.env`                   |
| `pnpm run dev`                           | Démarre la pile Docker                                    |
| `pnpm run db:setup`                      | Applique les migrations — **requis au premier démarrage** |
| `pnpm run db:seed`                       | Les dix catégories de la taxonomie                        |
| `pnpm run seed:demo`                     | Catalogue de démonstration — 12 expériences, photos       |
| `pnpm run down`                          | Arrête la pile                                            |
| `pnpm run build`                         | Compile tous les paquets                                  |
| `pnpm run test`                          | Tests unitaires                                           |
| `pnpm run test:integration`              | Tests d'intégration contre un vrai PostgreSQL             |
| `pnpm run test:load`                     | ENF-04 — sort en code non nul si le p95 dépasse 350 ms    |
| `pnpm run test:publish`                  | Critère 1 — du brouillon vide à l'annonce publiée         |
| `pnpm run test:funnel`                   | Critère 2 — recherche, panier, paiement, bon, annulation  |
| `pnpm run test:acceptance`               | Critère 12 — 50 réservations de bout en bout              |
| `pnpm run admin:create`                  | Crée un compte interne — jamais une route HTTP            |
| `pnpm run media:variants`                | Encode les photos sans variantes (`--dry-run` disponible) |
| `pnpm run backup` · `restore`            | Sauvegarde, et vérification de la restauration (ENF-11)   |
| `pnpm run lint` · `typecheck` · `format` | Qualité                                                   |
| `pnpm run docker:logs` · `docker:ps`     | Exploitation de la pile                                   |

`test:acceptance` crée des écritures et refuse la production. `backup` chiffre la base et les objets avec `BACKUP_ENCRYPTION_KEY`. Conserver ensemble le fichier de base et son répertoire `.objects`.

## Structure

```
apps/
  api/            API NestJS + Fastify, et l'entrypoint du worker BullMQ
  web/            Site voyageur (Next.js 15, rendu serveur)
  pro/            Espace opérateur (Vite + React, servi par nginx)
  conc/           Comptoir de conciergerie hôtelière — origine séparée
  adm/            Back-office — origine séparée
packages/
  contracts/      Schémas Zod — définition unique partagée par l'API et les clients
  domain/         Règles métier pures : tarification, jauge, registre, avis, litiges
  database/       Schéma Drizzle, migrations SQL, dépôts
  integrations/   Adaptateurs externes (messagerie, paiement)
  seo/            Données structurées, hreflang, plans de site
  config/         Chargement et validation de l'environnement
  observability/  Journalisation structurée, masquage, corrélation
infra/docker/     Compose (développement, test, production), init PostgreSQL
scripts/          Recette, charge, sauvegarde, initialisation
docs/             Périmètre, architecture, traçabilité, feuille de route, runbooks
```

Les trois espaces privés sont des bundles séparés sur des origines séparées, et ce n'est pas de
l'organisation : une session capable de rembourser un paiement ne doit être atteignable depuis
aucune page qu'un voyageur peut ouvrir.

Les règles qui décident de l'argent vivent dans `packages/domain`, sans dépendance à la base ni au
réseau — c'est ce qui permet de les tester à leurs bornes exactes plutôt qu'aux alentours. Celles
qu'un opérateur aurait intérêt à contourner vivent dans la base, en contraintes et en `REVOKE`,
parce qu'une règle applicative s'oublie.

Le worker partage l'image et la base de code de l'API — il a besoin des mêmes services de domaine,
et les dupliquer garantirait une divergence. Seuls l'entrypoint et la commande diffèrent.

## Documentation

| Document                                                     | Contenu                                                             |
| ------------------------------------------------------------ | ------------------------------------------------------------------- |
| [Périmètre](docs/product/scope.md)                           | Ce qui est engagé : V1, V1.5 et trois extensions V2                 |
| [Exclusions](docs/product/exclusions.md)                     | Ce qui ne doit pas être implémenté, et son signal de déclenchement  |
| [Architecture](docs/architecture/overview.md)                | Monolithe modulaire, décisions structurantes                        |
| [Traçabilité](docs/traceability/requirements.md)             | Chaque exigence vers son module, sa phase, sa vérification          |
| [Feuille de route](docs/implementation/roadmap.md)           | 21 phases, chacune explicitement autorisée                          |
| [Questions ouvertes](docs/decisions/open-questions.md)       | Contradictions relevées et résolutions retenues                     |
| [Décisions d'architecture](docs/decisions/adr/)              | ADR                                                                 |
| [Critères d'acceptation](docs/traceability/acceptance-v1.md) | Ce qui est prouvé, ce qui ne l'est pas, et pourquoi                 |
| [Audit de sécurité](docs/security/audit-v1.md)               | Constats, corrections vérifiées, écarts restants                    |
| [Runbooks](docs/runbooks/)                                   | Développement local, mise en production, sauvegarde et restauration |

## Sécurité

Voir [SECURITY.md](SECURITY.md) pour les protections et leurs limites. Avant toute ouverture commerciale, brancher et tester les prestataires réels de paiement et de messagerie.

## Licence

Propriétaire. Tous droits réservés.

# Runbook — mise en production

> Ce que déployer exige, dans l'ordre, et les réglages dont une erreur ne se voit pas.

## Installation depuis un serveur Linux vierge

Installer Git, Docker avec Compose v2 prenant en charge `!override`, Node 22 et pnpm 9.15.4.
Depuis la racine du dépôt, exécuter `pnpm install --frozen-lockfile`. Préparer les DNS, certificats
et un proxy TLS raccordé au réseau Docker `aslivo_aslivo`. Les services applicatifs n'exposent
aucun port sur l'hôte. Utiliser un serveur et des secrets distincts de la recette.

Créer `.env.production` hors suivi Git avec les noms de `.env.example`, en limiter la lecture
au compte de déploiement (mode 600). Utiliser des valeurs littérales, sans substitutions shell.
Renseigner au minimum les paramètres suivants.

- `NODE_ENV=production`, `POSTGRES_USER=aslivo_migration`, `POSTGRES_DB=aslivo` et deux mots
  de passe différents. Construire `DATABASE_MIGRATION_URL` avec `aslivo_migration` et
  `POSTGRES_PASSWORD`, et `DATABASE_URL` avec `aslivo_app` et `POSTGRES_APP_PASSWORD`.
  La destination interne des deux URL est `postgres:5432/aslivo`. Encoder les caractères spéciaux.
- Générer séparément `JWT_SECRET`, `PAYMENT_WEBHOOK_SECRET`, `VOUCHER_SIGNING_SECRET`,
  `INTERNAL_API_TOKEN` et `TOTP_ENCRYPTION_KEY` avec `openssl rand -hex 32`.
  Garder une copie sécurisée de la clé TOTP pour chaque sauvegarde correspondante.
- Configurer Redis, les identifiants S3, le bucket et l'endpoint interne. Fixer `BRAND_DOMAIN`,
  les origines CORS explicites et les adresses HTTPS `PUBLIC_WEB_URL`, `NEXT_PUBLIC_SITE_URL`,
  `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_PRO_URL` et `S3_PUBLIC_URL`. Reconstruire les images si
  ces domaines changent. Configurer les contacts et le destinataire des alertes `ALERT_WEBHOOK_URL`.
- Configurer un vrai relais avec `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_FROM`,
  `SMTP_USER` et `SMTP_PASSWORD`. Vérifier un envoi API et un envoi du worker. Mailpit et
  l'initialisation automatique de MinIO sont désactivés.
- Renseigner `API_TRUSTED_PROXIES` selon le routage décrit ci-dessous.

## Adresse du visiteur et du personnel

Le frontal TLS remplace les en-têtes fournis par Internet sur **toutes** les origines, site inclus.
Exemple nginx pour une connexion directe du client au frontal, dans chaque bloc de relais.

```nginx
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For $remote_addr;
proxy_set_header X-Internal-Token "";
proxy_set_header X-Visitor-IP "";
proxy_set_header X-Forwarded-Proto https;
proxy_set_header Host $host;
```

Si le frontal reçoit déjà le trafic d'un répartiteur, déterminer au préalable l'adresse réelle en
limitant la confiance aux adresses de ce répartiteur. Interdire l'accès direct aux conteneurs.
Le site transmet l'IP de ses appels serveur avec son jeton interne. Les nginx de `pro`, `adm`
et `conc` relaient aussi les appels de leur origine vers l'API. Inscrire dans
`API_TRUSTED_PROXIES` **le frontal et chacun de ces relais**, adresses stables ou plages réservées
à ces proxies séparées par des virgules. Inclure toutes leurs répliques. Un relais oublié fusionne
les compteurs du personnel. Éviter les sous-réseaux partagés avec des clients et les nombres de sauts.
Contrôler depuis deux adresses distinctes, sur les trois outils et le site, que les compteurs
restent distincts et qu'un en-tête envoyé par le navigateur ne les modifie pas.

### `ALLOW_INDEXING`

Explicite, jamais déduit de `NODE_ENV` : une préproduction tourne aussi en build de production et ne
doit jamais être indexée. `false` partout sauf sur le domaine public.

### Secrets

`JWT_SECRET` et `VOUCHER_SIGNING_SECRET` : 32 caractères minimum, l'API refuse de démarrer en
dessous. Générés par l'environnement de déploiement, jamais repris d'un autre environnement — un
secret de signature de bons partagé avec la préproduction rend valides en production les bons émis
en test.

## Initialisation et mises à niveau

Depuis la racine du dépôt, sous Bash, préparer les images et le réseau.

```bash
export ASLIVO_ENV_FILE=.env.production
dc() { docker compose --env-file "$ASLIVO_ENV_FILE" -f infra/docker/compose.yaml -f infra/docker/compose.production.yaml "$@"; }
dc config --quiet
dc build
docker build -f apps/api/Dockerfile --target maintenance -t aslivo-maintenance .
dc up -d --wait postgres redis minio
```

Créer le bucket et vérifier sa politique avant d'activer les services. Pour une mise à niveau,
sauvegarder la base et les objets selon [la procédure de restauration](backup-restore.md) avant
tout changement, puis suspendre les écritures. Injecter dans le shell de maintenance depuis le
coffre les mêmes valeurs de `DATABASE_MIGRATION_URL`, `POSTGRES_APP_PASSWORD` et
`TOTP_ENCRYPTION_KEY`. Les deux premières ne doivent jamais être transmises aux processus
permanents de l'application.

```bash
: "${DATABASE_MIGRATION_URL:?}" "${POSTGRES_APP_PASSWORD:?}" "${TOTP_ENCRYPTION_KEY:?}"
dc run --rm -T --no-deps -e DATABASE_MIGRATION_URL -e POSTGRES_APP_PASSWORD api node /app/packages/database/dist/scripts/migrate.js
maintenance() { docker run --rm --network aslivo_aslivo -e DATABASE_MIGRATION_URL -e TOTP_ENCRYPTION_KEY -e ADMIN_EMAIL -e ADMIN_ROLE -e ADMIN_PASSWORD aslivo-maintenance node "$@"; }
maintenance scripts/encrypt-totp.mjs
```

Le script TOTP chiffre les anciens secrets et vérifie ceux déjà chiffrés. En cas d'échec,
contrôler la clé avant toute connexion administrateur. À la première installation uniquement,
en session privée sans journal de terminal, définir et exporter `ADMIN_EMAIL`, puis exécuter

```bash
export ADMIN_ROLE=ADMIN
read -rs -p "Mot de passe administrateur (12 caractères au minimum) " ADMIN_PASSWORD
export ADMIN_PASSWORD
maintenance scripts/create-admin.mjs
unset ADMIN_PASSWORD ADMIN_EMAIL ADMIN_ROLE
```

Enrôler immédiatement l'URI affichée dans l'application d'authentification.
Contrôler les avertissements de la migration 0027 avec les opérateurs et rapprocher les
règlements historiques reconstruits en 0028 avec les relevés. Vérifier les brouillons antérieurs
avant de les recréer. Faire valider la convention TTC et les avoirs par la comptabilité.

```bash
unset DATABASE_MIGRATION_URL POSTGRES_APP_PASSWORD TOTP_ENCRYPTION_KEY
dc up -d --wait
curl -fsS https://<api>/health/live    # {"status":"ok"}
curl -fsS https://<api>/health/ready   # {"ready":true}
curl -fsSI https://<web>/fr/ | grep -i content-security-policy
```

Les sondes de santé sont hors du préfixe versionné : `/health/live`, pas `/api/v1/health/live`. Un
orchestrateur ne doit pas casser au changement de version d'API.

## Surfaces exposées

| Service  | Rôle                   | Exposition                           |
| -------- | ---------------------- | ------------------------------------ |
| `web`    | Site voyageur          | Publique, indexable                  |
| `pro`    | Espace opérateur       | Publique, jamais indexée (`noindex`) |
| `api`    | API                    | Publique sous `/api/v1`              |
| `worker` | Files BullMQ           | Aucune — pas de port                 |
| autres   | Postgres, Redis, MinIO | Réseau interne uniquement            |

`pro` relaie `/api` vers l'API **sur sa propre origine**. Ce n'est pas un confort : le cookie de
rafraîchissement est `SameSite=Strict` et ne serait jamais transmis depuis une autre origine. Servir
le bundle et l'API sur deux domaines ferait expirer chaque session au bout de quinze minutes.

## Stockage objet — à configurer à la main

`minio-init` est désactivé en production (`profiles: ['never']`) : le bucket est créé sur le magasin
objet réellement retenu, donc **sa politique d'accès n'est configurée par personne** si cette étape
est oubliée.

Deux règles, et elles sont opposées :

| Préfixe        | Accès                     | Pourquoi                                               |
| -------------- | ------------------------- | ------------------------------------------------------ |
| `experiences/` | **lecture anonyme**       | servi à chaque visiteur et à chaque robot d'indexation |
| `vouchers/`    | **privé, sans exception** | nom, point de rendez-vous et effectif d'un client      |

```bash
mc anonymous set download <alias>/<bucket>/experiences
mc anonymous get  <alias>/<bucket>/vouchers   # doit répondre : private
```

**Ne jamais ouvrir le bucket entier.** Une politique appliquée à la racine expose aussi
`vouchers/`, et une référence de bon vient d'une **séquence** : quiconque en détient une peut
compter jusqu'à la suivante.

Le symptôme d'un préfixe `experiences/` resté privé est trompeur : chaque `<img>` du catalogue
répond 403, et **rien n'apparaît dans les journaux de l'API** — l'échec est entièrement dans le
navigateur. Vérification après déploiement :

```bash
curl -fsSI "$(curl -fsS https://<api>/api/v1/catalog/experiences?lang=fr | \
  sed -n 's/.*"imageUrl":"\([^"]*\)".*/\1/p' | head -1)" | head -1   # attendu : 200
```

## Après déploiement en recette uniquement

```bash
pnpm run test:load          # ENF-04, p95 < 350 ms — sort en code non nul si dépassé
pnpm run test:acceptance    # critère 12 — écrit des données de recette, jamais en production
```

`test:acceptance` refuse de s'exécuter avec `NODE_ENV=production` : il crée des opérateurs et des
écritures de registre, et le registre est append-only — elles ne pourraient plus être retirées.

## Vérifications avant l'ouverture commerciale

- En production aucun simulateur de paiement ou de messagerie ne traite les ventes.
  Brancher et tester les adaptateurs de paiement réels avant d'ouvrir la vente en ligne.
  Les commandes payantes sont bloquées avant la prise de places si le registre est vide.
  WhatsApp reste indisponible tant que son adaptateur réel n'est pas configuré. Le courriel
  fonctionne indépendamment.
- Tester la connexion du premier administrateur et le renouvellement des sessions.
  Vérifier les critères terrain 3 et 4 de la [recette](../traceability/acceptance-v1.md).
- Vérifier que les pièces sous `documents/` et les bons restent privés. Les téléversements
  signés doivent conserver l'hôte et le type de contenu. N'exposer aucune console MinIO.

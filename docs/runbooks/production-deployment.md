# Runbook — mise en production

> Ce que déployer exige, dans l'ordre, et les réglages dont une erreur ne se voit pas.

## Piles et fichiers

```bash
docker compose -f infra/docker/compose.yaml \
               -f infra/docker/compose.production.yaml \
               --env-file .env.production up -d
```

Le fichier de production ne remplace pas le fichier de base, il le surcharge : ports de base de
données retirés, redémarrage systématique, limites mémoire, rotation des journaux, capture de
courriel locale désactivée.

## Variables dont une erreur est silencieuse

### `API_TRUSTED_PROXIES` — **obligatoire**

Les adresses des proxys inverses réellement placés devant l'API : IP, plages CIDR ou préréglages
`loopback`, `linklocal`, `uniquelocal`, séparés par des virgules. `compose.production.yaml` refuse de
démarrer si la variable est absente ; une valeur vide est permise quand rien n'est devant l'API.

Ce réglage décide quelle entrée de `X-Forwarded-For` est lue comme l'adresse du client, donc ce que
comptent toutes les limitations par IP. **Une liste trop large fait confiance à un en-tête que
l'appelant écrit lui-même** : chaque budget se réinitialise à volonté, et la limite qui protège le
budget SMS ne protège plus rien.

- Un nginx sur le réseau Docker : le sous-réseau de ce réseau (`docker network inspect`), par exemple
  `172.18.0.0/16`.
- Un nginx sur l'hôte qui joint le port publié : l'adresse de la passerelle Docker vue du conteneur.
- Un répartiteur de charge géré : ses plages d'adresses publiées par le fournisseur.
- Rien devant l'API : vide.

Lister des adresses, pas un nombre de sauts. Fastify 5.12 ne prend plus en compte un nombre
(GHSA-p68q-wchp-6fh7) : il ne distingue pas notre proxy d'un client qui joint l'API directement et
écrit autant de sauts. L'ancienne variable `API_TRUSTED_PROXY_HOPS` est refusée au démarrage si elle
vaut plus que 0 — sans ce refus, l'API démarrerait en croyant que tous les clients sont le proxy.

Trop étroit fait partager un compteur à tout le monde et se remarque dans l'heure ; trop large ne se
remarque pas.

### `NEXT_PUBLIC_API_URL` — argument de **construction**

Next.js compile les en-têtes de réponse dans son manifeste de routes au moment du build. L'origine
de l'API figure dans `connect-src` de la CSP. Fournie seulement à l'exécution, l'image embarque
l'origine par défaut et la politique bloque les appels réels du déploiement.

Elle est passée en `args` du service `web` dans le compose. Reconstruire l'image après un changement
de domaine, pas seulement redémarrer.

### `ALLOW_INDEXING`

Explicite, jamais déduit de `NODE_ENV` : une préproduction tourne aussi en build de production et ne
doit jamais être indexée. `false` partout sauf sur le domaine public.

### Secrets

`JWT_SECRET` et `VOUCHER_SIGNING_SECRET` : 32 caractères minimum, l'API refuse de démarrer en
dessous. Générés par l'environnement de déploiement, jamais repris d'un autre environnement — un
secret de signature de bons partagé avec la préproduction rend valides en production les bons émis
en test.

## Ordre de déploiement

1. **Sauvegarder**, et vérifier la sauvegarde — voir [`backup-restore.md`](backup-restore.md). Une
   migration qui se passe mal est le moment où l'on découvre qu'une sauvegarde n'a jamais été
   restaurée.
2. **Migrer.** `node packages/database/dist/scripts/migrate.js` avec `DATABASE_MIGRATION_URL`, le
   rôle privilégié. L'API tourne avec `aslivo_app`, qui n'a ni `UPDATE` ni `DELETE` sur les tables
   append-only ; ne jamais lui donner l'URL de migration.
3. **Déployer les images.** API et worker partagent la même image, commandes différentes.
4. **Vérifier.**

```bash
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

## Après déploiement

```bash
pnpm run test:load          # ENF-04, p95 < 350 ms — sort en code non nul si dépassé
pnpm run test:acceptance    # critère 12 — écrit des données de recette, jamais en production
```

`test:acceptance` refuse de s'exécuter avec `NODE_ENV=production` : il crée des opérateurs et des
écritures de registre, et le registre est append-only — elles ne pourraient plus être retirées.

## Ce qui manque avant l'ouverture commerciale

Les trois manques consignés ici — création de compte interne, tunnel voyageur, `vouchers.pdf_url`
non alimenté — sont livrés. Le compte interne se crée par `pnpm run admin:create`, jamais par une
route : un point d'entrée qui fabrique des administrateurs est un point d'entrée d'élévation de
privilèges, quelle que soit sa protection.

Reste, et ce ne sont pas des lots de code :

- **Deux critères d'acceptation sur douze ne sont pas prouvés** (3 et 4). Ils demandent une mesure
  avec de vraies personnes et un vrai téléphone. Voir
  [`../traceability/acceptance-v1.md`](../traceability/acceptance-v1.md).
- **La politique du magasin objet ci-dessus.** C'est la seule étape de ce runbook dont l'oubli ne
  produit aucune erreur côté serveur.

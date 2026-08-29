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

### `API_TRUSTED_PROXY_HOPS` — **obligatoire**

Le nombre de proxys inverses réellement placés devant l'API. `compose.production.yaml` refuse de
démarrer sans valeur.

Ce réglage décide quelle entrée de `X-Forwarded-For` est lue comme l'adresse du client, donc ce que
comptent toutes les limitations par IP. **Une valeur trop élevée fait confiance à un en-tête que
l'appelant écrit lui-même** : chaque budget se réinitialise à volonté, et la limite qui protège le
budget SMS ne protège plus rien.

- Un seul nginx ou un seul répartiteur de charge : `1`.
- Un CDN devant un répartiteur : `2`.
- Rien devant l'API : `0`.

Compter les sauts, ne pas estimer. Trop bas fait partager un compteur à tout le monde et se remarque
dans l'heure ; trop haut ne se remarque pas.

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

## Après déploiement

```bash
pnpm run test:load          # ENF-04, p95 < 350 ms — sort en code non nul si dépassé
pnpm run test:acceptance    # critère 12 — écrit des données de recette, jamais en production
```

`test:acceptance` refuse de s'exécuter avec `NODE_ENV=production` : il crée des opérateurs et des
écritures de registre, et le registre est append-only — elles ne pourraient plus être retirées.

## Ce qui manque avant l'ouverture commerciale

- Aucune route ne crée un compte interne. Le back-office exige un principal `ADMIN` avec TOTP, et
  rien ne permet d'en créer un. La réconciliation n'est donc pas appelable par HTTP.
- Aucun tunnel de réservation voyageur. Voir
  [`../traceability/acceptance-v1.md`](../traceability/acceptance-v1.md).
- `vouchers.pdf_url` n'est pas alimenté : le PDF part en pièce jointe, il n'est pas stocké.

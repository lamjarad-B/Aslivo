# Runbook — développement local

## Démarrage

```bash
corepack enable
pnpm run setup     # dépendances + génération d'un .env à secrets aléatoires
pnpm run dev       # construit et démarre les sept services
```

Vérifier que tout est sain :

```bash
pnpm run docker:ps
curl http://localhost:3101/health/ready   # {"ready":true,"dependencies":{"redis":"up"}}
curl http://localhost:3100/api/health     # {"status":"ok"}
```

## Ports

Les ports publiés sur l'hôte sont **décalés** des ports standards afin de cohabiter avec d'autres
piles Docker déjà en cours d'exécution sur la machine. À l'intérieur du réseau Docker, les ports
restent standards — c'est pourquoi `DATABASE_URL` pointe vers `postgres:5432` et non vers le port
hôte.

| Service       | Port hôte | Port interne | Variable                  |
| ------------- | --------- | ------------ | ------------------------- |
| Site voyageur | 3100      | 3000         | `WEB_HOST_PORT`           |
| API           | 3101      | 3001         | `API_HOST_PORT`           |
| PostgreSQL    | 5433      | 5432         | `POSTGRES_HOST_PORT`      |
| Redis         | 6380      | 6379         | `REDIS_HOST_PORT`         |
| MinIO         | 9002      | 9000         | `MINIO_HOST_PORT`         |
| Console MinIO | 9003      | 9001         | `MINIO_CONSOLE_HOST_PORT` |
| Mailpit SMTP  | 1026      | 1025         | `MAILPIT_SMTP_HOST_PORT`  |
| Mailpit UI    | 8026      | 8025         | `MAILPIT_UI_HOST_PORT`    |

En cas de conflit résiduel, modifier la variable correspondante dans `.env` puis relancer.

## Incidents courants

### Un service reste en « Restarting »

```bash
docker compose -f infra/docker/compose.yaml --env-file .env logs <service> --tail=30
```

Causes déjà rencontrées :

- **`Cannot find module`** — avec pnpm, les dépendances propres à une application sont liées dans
  `apps/<app>/node_modules`. L'image doit copier ce répertoire **et** `/app/node_modules`, aux mêmes
  chemins relatifs, sinon les liens symboliques pointent dans le vide.
- **`unable to determine transport target for "pino-pretty"`** — `LOG_PRETTY` est à `1` dans un
  conteneur. Les conteneurs émettent du JSON structuré ; voir ADR-0004.
- **Variable d'environnement manquante** — l'API valide son environnement au démarrage et s'arrête
  immédiatement plutôt que d'échouer plus tard de façon confuse. Le message nomme la variable
  fautive, sans jamais afficher sa valeur.

### « port is already allocated »

Un autre conteneur occupe le port hôte. L'identifier sans y toucher :

```bash
docker ps --format "table {{.Names}}\t{{.Ports}}"
```

Puis ajuster la variable `*_HOST_PORT` concernée dans `.env`.

### Repartir d'une base vierge

```bash
docker compose -f infra/docker/compose.yaml --env-file .env down -v
pnpm run dev
```

`-v` supprime les volumes : PostgreSQL sera réinitialisé et les extensions recréées. **Toutes les
données locales sont perdues.**

## Vérifier les extensions PostgreSQL

```bash
docker compose -f infra/docker/compose.yaml --env-file .env exec postgres \
  psql -U aslivo_migration -d aslivo -c "SELECT extname, extversion FROM pg_extension ORDER BY extname;"
```

Attendu : `btree_gist`, `pg_trgm`, `pgcrypto`, `plpgsql`, `postgis`, `unaccent`.

`btree_gist` conditionne les contraintes d'exclusion sur les périodes tarifaires (Phase 17) ;
`postgis` la recherche par distance du module conciergerie.

## Courriels

Aucun courriel ne quitte la machine en local : Mailpit intercepte tout.
Interface : http://localhost:8026

## Lancer un service hors Docker

Utile pour attacher un débogueur. La pile de dépendances doit tourner :

```bash
docker compose -f infra/docker/compose.yaml --env-file .env up -d postgres redis minio mailpit
```

Puis, en pointant vers les **ports hôte** et avec la sortie lisible activée :

```bash
DATABASE_URL=postgresql://aslivo_app:<mdp>@localhost:5433/aslivo \
REDIS_URL=redis://localhost:6380 \
LOG_PRETTY=1 \
pnpm --filter @aslivo/api dev
```

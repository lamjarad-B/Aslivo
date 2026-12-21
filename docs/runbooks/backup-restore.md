# Runbook — sauvegarde et restauration

> ENF-11. Une sauvegarde que personne n'a restaurée est un espoir, pas une sauvegarde.

## Sauvegarder

À la racine du dépôt après installation des dépendances, exporter `ASLIVO_ENV_FILE=.env.production`
(en local le défaut est `.env`), la variable `BACKUP_ENCRYPTION_KEY` depuis le coffre et
`S3_ENDPOINT` avec une adresse joignable depuis le poste de sauvegarde. Avec MinIO interne,
utiliser un tunnel privé vers le port 9000. Le compte doit pouvoir lister et lire le bucket.
Conserver ensemble le fichier `.dump.enc` et **son répertoire voisin `.dump.enc.objects`**.
Celui-ci contient chaque fichier du bucket et un manifeste, chiffrés avec la même clé.
Une erreur S3 invalide la sauvegarde. Suspendre les écritures durant une copie cohérente des
deux magasins. Prévoir de la mémoire pour le dump complet (limite actuelle de 512 Mio) et
le plus gros objet. Ne transférer que les sauvegardes terminées avec succès.

```bash
pnpm run backup                 # écrit dans backups/
pnpm run backup -- --out /srv/backups
```

`pg_dump` est exécuté **dans le conteneur PostgreSQL**, pas sur l'hôte. Un `pg_dump` d'une version
antérieure au serveur refuse de s'exécuter, un plus récent produit des archives que le serveur ne
sait pas toujours relire ; la version qui a écrit l'archive est celle qui la relira.

Format `custom` : compressé, restaurable sélectivement, et inspectable par `pg_restore` sans être
appliqué. Le script refuse une archive de moins de 1 Kio — c'est le mode d'échec qui passe inaperçu
des mois durant, la commande ayant réussi et le fichier existant.

## Le chiffrement

`BACKUP_ENCRYPTION_KEY` est **requis**. L'archive est chiffrée en mémoire et écrite une seule fois,
en AES-256-GCM, avec l'extension `.dump.enc`.

Un dump est l'artefact le plus sensible produit ici : nom, téléphone et courriel de chaque client,
RIB de chaque opérateur, le registre entier. Il quitte la machine par définition — stockage objet,
portable d'un collègue, disque finalement mis au rebut — et à chacun de ces endroits, c'est un
fichier ordinaire.

Le chiffrement **authentifié** compte autant que la confidentialité. Un envoi tronqué, un bit
retourné sur un disque qui lâche, un fichier modifié : tous échouent au contrôle d'intégrité et sont
refusés, plutôt que restaurés en données silencieusement corrompues qui ressemblent en tout point à
un exercice réussi.

`--plaintext` existe pour un dump de travail local, et n'est jamais accepté quand
`NODE_ENV=production`.

La clé se conserve **ailleurs que sur la machine qui produit les sauvegardes**. Une clé rangée à côté
du fichier qu'elle protège ne protège rien. Vingt caractères au minimum, refusés en dessous : une
phrase courte se retrouve par force brute sur un fichier que l'attaquant emporte et attaque hors
ligne, sans limite de temps.

Vérifier la chaîne, sans base de données :

```bash
pnpm run test:backup-crypto
```

Elle contrôle l'aller-retour, la fraîcheur du sel et du nonce à chaque archive, et surtout les
refus : mauvaise clé, bit retourné, archive tronquée, fichier sans en-tête, phrase secrète trop
courte.

Une archive antérieure au chiffrement se restaure telle quelle : `restore.mjs` reconnaît l'en-tête
et le dit quand il est absent — pour que personne ne conclue d'un exercice réussi que le chemin
chiffré fonctionne.

`backups/` est ignoré par git : ces archives contiennent des données personnelles réelles, et
désormais chiffrées, ce qui ne les rend pas moins sensibles à laisser traîner.

## Restaurer — l'exercice de vérification

```bash
pnpm run restore -- --file "$ARCHIVE" --into aslivo_restore_check
```

Définir `ARCHIVE` avec le chemin du fichier complet. Choisir à chaque essai un nom de base
**inexistant**. Le script ne supprime aucune base. Il vérifie les empreintes des fichiers,
réapplique `packages/database/permissions.sql` et contrôle les droits du rôle applicatif.
Pour recopier aussi les objets, ajouter `--restore-bucket nom-du-bucket-vide` avec un bucket
déjà créé, vide, privé et distinct de la source. Une archive historique sans objets ne peut
être vérifiée qu'en dehors de la production. Si les données vivantes ont changé depuis le
dump, contrôler manuellement les écarts d'effectifs.

La restauration se fait dans une base **de vérification, à côté** de la base vivante, jamais
par-dessus. Un exercice qui écrase la base de travail est un exercice que personne ne lance — et la
sauvegarde reste alors non vérifiée, ce qui est précisément la situation à éviter. Le script refuse
si le nom de la base cible est celui de la source.

Il compare les effectifs table par table et rend un verdict :

```
table                     source    restauré
--------------------------------------------
operators                     21          21
experiences                   23          23
availability_slots           239         239
orders                       151         151
bookings                     151         151
ledger_entries               946         946
entity_balances               28          28
hotels                         4           4
customers                    151         151

ENF-11 (sauvegarde et restauration) : RESTAURATION VÉRIFIÉE
```

`ledger_entries` est contrôlé à part. C'est la seule table qu'aucune autre ne permet de
reconstruire : une restauration qui la perd a perdu le registre financier définitivement.

Le script crée les extensions PostGIS et de recherche textuelle avant de restaurer — `pg_restore` ne
les crée pas, et le schéma en dépend.

Supprimer la base de vérification quand l'inspection est finie :

```bash
docker compose -f infra/docker/compose.yaml --env-file .env \
  exec -T postgres psql -U aslivo_migration -d postgres \
  -c 'DROP DATABASE aslivo_restore_check'
```

## Restaurer pour de vrai

En incident, la vérification ci-dessus a déjà prouvé que l'archive est lisible. Restaurer sur la
base vivante :

1. Arrêter `api` et `worker`. Une restauration sous écriture concurrente produit un état que
   personne ne pourra expliquer ensuite.
2. Renommer la base existante plutôt que la supprimer — elle est la seule copie de ce qui a été
   écrit depuis la dernière sauvegarde.
3. Restaurer dans une base neuve, portant le nom attendu.
4. Restaurer les objets, vérifier la politique et les URL publiques, puis réappliquer les
   migrations selon le [guide de déploiement](production-deployment.md) avec le mot de passe
   applicatif et la clé TOTP d'origine. Le migrateur rejoue les droits même sans nouvelle migration.
5. Redémarrer, puis vérifier `/health/ready` et la réconciliation de la veille.

## Fréquence

Quotidienne au minimum, conservée hors de la machine qui héberge la base. La vérification de
restauration doit être lancée à chaque changement de version majeure de PostgreSQL et après toute
migration qui modifie une table financière — ce sont les deux moments où une archive cesse
silencieusement d'être restaurable.

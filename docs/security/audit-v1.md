# Audit de sécurité — V1

> Phase 14. Revue de la surface exposée avant mise en production, corrections appliquées et
> vérifiées, écarts restants nommés.

Chaque constat ci-dessous a été reproduit avant correction et vérifié après. Les constats non
corrigés sont listés à la fin, sans être présentés comme résolus.

---

## 1. Le jeton de rafraîchissement était exposé au JavaScript — **corrigé**

**Gravité : élevée.**

`packages/contracts/src/auth.ts` documentait depuis la phase 3 que le jeton de rafraîchissement est
« posé en cookie httpOnly et jamais exposé au JavaScript ». L'implémentation faisait l'inverse : les
deux routes de connexion (opérateur, conciergerie) le renvoyaient dans le corps JSON, et
`apps/pro/src/lib/api.ts` le stockait en `localStorage`.

Un jeton de rafraîchissement vaut trente jours et frappe des comptes qui déplacent de l'argent. En
`localStorage`, n'importe quel script exécuté sur la page peut le lire — une dépendance compromise,
une extension de navigateur, une faille XSS. Un cookie `httpOnly` est le seul stockage qu'un script
ne peut réellement pas lire.

**Correction.** `@fastify/cookie` était déjà déclaré en dépendance mais jamais enregistré ; il l'est
désormais. Le jeton part en cookie `httpOnly`, `SameSite=Strict`, `Secure` en production, limité au
chemin `/api/v1/auth` — il n'accompagne donc pas chaque appel et ne figure pas dans les journaux
d'accès. Les réponses de connexion ne renvoient plus que le jeton d'accès.

**Vérification.** `apps/api/src/auth/refresh-cookie.spec.ts`, dix tests, dont un qui échoue si le
jeton de rafraîchissement réapparaît dans un corps de réponse. Le script de recette le vérifie aussi
sur la réponse réelle de la conciergerie.

## 2. Les routes `refresh` et `logout` n'existaient pas — **corrigé**

**Gravité : élevée** (fonctionnelle et de sécurité).

`apps/pro` appelait `POST /api/auth/refresh`. Deux défauts cumulés : la route n'existait sur aucun
contrôleur, et le préfixe réel est `/api/v1`, pas `/api`. **Aucun appel de l'espace opérateur
n'atteignait l'API.** `TokenService.rotate()` et `revoke()` existaient, testés, sans qu'aucune route
ne les expose.

Conséquence de sécurité : sans `logout` côté serveur, se déconnecter ne faisait qu'oublier le jeton
localement. Le jeton de rafraîchissement restait valide trente jours — sur un téléphone partagé ou
perdu, c'est le cas où la déconnexion compte le plus.

**Correction.** `POST /api/v1/auth/refresh` et `POST /api/v1/auth/logout`, publiques par nécessité
(le jeton d'accès est expiré, c'est la raison de l'appel), autorisées par le cookie. La rotation
remplace le cookie dans la même réponse. `logout` révoque côté serveur avant d'effacer le cookie, et
répond identiquement qu'une session ait existé ou non.

## 3. `trustProxy: true` rendait toute limitation par IP inopérante — **corrigé**

**Gravité : élevée**, en combinaison avec le constat 4.

Fastify était configuré avec `trustProxy: true`, ce qui fait confiance à toute la chaîne
`X-Forwarded-For` — y compris la partie écrite par l'appelant. `request.ip` devenait donc la valeur
que le client déclare.

**Correction.** `API_TRUSTED_PROXY_HOPS`, un nombre de sauts, jamais `true`. Remplacé depuis par
`API_TRUSTED_PROXIES`, la liste des proxys par adresse : Fastify 5.12 ignore un nombre de sauts, qui
ne distingue pas notre proxy d'un client joignant l'API directement. Défaut vide : ne rien
croire. Le mauvais réglage dans ce sens est bruyant — tout le monde partage un compteur et
quelqu'un s'en aperçoit dans l'heure ; dans l'autre sens il est silencieux jusqu'à la facture SMS.
`compose.production.yaml` refuse de démarrer sans valeur explicite.

## 4. Aucune limitation par adresse sur l'envoi de codes — **corrigé**

**Gravité : élevée.**

`RATE_LIMITS.otpPerIp` était déclaré et commenté (« un point d'entrée non limité est un moyen de
harceler un opérateur à nos frais ») mais **jamais consommé**. Toutes les limites portaient sur
`body.phone`, c'est-à-dire sur une valeur choisie par l'appelant. En changeant de numéro à chaque
requête, aucun compteur ne monte jamais.

La route répond `202` que le numéro existe ou non, par anti-énumération. Un appelant pouvait donc
faire envoyer un SMS à n'importe quel numéro, en boucle, à nos frais — c'est le schéma de fraude
connu sous le nom de _SMS pumping_, où l'attaquant possède les numéros surtaxés destinataires.

Défaut adjacent : les contrôleurs réécrivaient les budgets en littéraux au lieu d'utiliser
`RATE_LIMITS`, et les deux avaient divergé — la constante testée disait une fenêtre d'une heure, le
contrôleur en appliquait une de quinze minutes.

**Correction.** `RATE_LIMITS` est la source unique et couvre chaque route publique. Les points
d'entrée publics sont budgétés deux fois : sur l'identifiant annoncé, et sur l'adresse. Le budget
d'adresse est consommé en premier, pour qu'un appelant qui fait défiler les numéros n'épuise pas au
passage le budget d'opérateurs réels.

**Vérification.** `apps/api/src/operator/operator-auth.spec.ts` : vingt-cinq requêtes depuis une
adresse avec vingt-cinq numéros différents produisent exactement vingt envois et cinq refus. Sans la
correction, vingt-cinq envois.

## 5. Deux routes publiques sans budget — **corrigé**

`GET /concierge/auth/desk/:slug` renvoie les noms du personnel et est publique par nécessité (le
terminal n'a pas encore de session). Sans budget, l'espace des slugs se parcourt et fournit la liste
du personnel de chaque établissement — c'est-à-dire la liste de cibles pour le PIN à quatre
chiffres, lui-même budgété seulement par utilisateur.

`POST /operator/registration` est ouverte, écrit une ligne, et dit franchement qu'un numéro est déjà
pris. Chacun de ces choix est correct isolément ; ensemble et sans budget, c'est un moyen de
remplir la table et de tester une liste de numéros.

**Correction.** Budgets par adresse sur les deux, plus un budget d'adresse sur la connexion par PIN.

## 6. Aucun en-tête de sécurité sur le site voyageur — **corrigé**

**Gravité : moyenne.**

`apps/api/src/main.ts` justifiait la désactivation de la CSP côté API par « une CSP restrictive est
définie sur l'application web ». Elle ne l'était pas : aucun en-tête de sécurité n'était émis. La
page de bon d'échange affiche le nom du client, le point de rendez-vous et le nombre de
participants — sans `frame-ancestors`, elle est encadrable.

Deux défauts d'infrastructure trouvés en vérifiant :

- `apps/web` contenait **deux** fichiers de configuration, `next.config.mjs` et `next.config.ts`.
  Next.js charge le premier ; la configuration ajoutée dans le second n'a jamais été lue. Un en-tête
  ajouté et jamais servi est pire qu'aucun, parce qu'on croit la protection en place.
- La CSP est compilée dans le manifeste de routes **à la construction**. L'origine de l'API doit
  donc être passée en argument de build, pas en variable d'exécution, sinon l'image embarque
  l'origine par défaut et la politique bloque les appels réels.

**Correction.** CSP, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`,
`Permissions-Policy` et `Cross-Origin-Opener-Policy` sur tout le site ; HSTS en production
seulement. Sur la page de bon : `Referrer-Policy: no-referrer` et `Cache-Control: private, no-store`
— la référence du bon **est** le secret, elle ne doit ni partir en en-tête `Referer` ni être mise en
cache par un intermédiaire.

`script-src` conserve `'unsafe-inline'`, et c'est un arbitrage assumé : l'App Router sérialise sa
charge utile dans des balises `<script>` en ligne, une politique stricte impose un nonce par
requête, et un nonce force le rendu dynamique de chaque page — ce qui sacrifie la génération
statique dont dépendent le critère 4 (Core Web Vitals) et tout le plan de référencement. Le reste de
la politique n'est pas affaibli par cet assouplissement.

**Vérification.** En-têtes contrôlés dans la CI sur `/fr/` et sur la page de bon.

## 7. Les en-têtes de l'espace opérateur disparaissaient silencieusement — **corrigé**

Trouvé en vérifiant le constat 6 sur le conteneur `pro`. nginx n'hérite des `add_header` d'un bloc
parent **que si le bloc courant n'en déclare aucun**. Un seul `add_header Cache-Control` dans
`location = /index.html` supprimait donc tous les en-têtes de sécurité définis au niveau `server`.
La page d'accueil de l'espace opérateur n'en portait aucun.

**Correction.** Les en-têtes vivent dans `apps/pro/security-headers.conf`, inclus dans chaque bloc
qui déclare un `add_header`. C'est la seule façon dont nginx les laisse coexister.

## 8. Taille de corps de requête implicite — **corrigé**

Fastify plafonne par défaut à 1 Mio. Le plafond est désormais explicite
(`API_BODY_LIMIT_BYTES`, 512 Kio) parce que c'est un contrôle de sécurité et non un réglage de
performance : toutes les écritures sont de petits documents JSON.

## 9. Le bucket refusait toute lecture anonyme sur les photographies — **corrigé**

Trouvé le 30 août 2026, en construisant le pipeline de variantes d'images.

`ObjectStorage` documente deux régimes opposés : les photographies d'expérience sont **publiques**,
servies à chaque visiteur et à chaque robot ; les bons d'échange sont **privés**, lus par lien
signé. Le bucket, lui, était créé par `mc mb` sans politique — donc privé. Chaque `<img>` du
catalogue répondait **403**.

Deux raisons pour lesquelles c'est resté invisible :

- Les recettes vérifient du JSON d'API. Aucune ne charge une page dans un navigateur, et l'API
  renvoyait des URL parfaitement bien formées.
- L'échec est entièrement côté client. Rien n'apparaît dans les journaux de l'API ni du worker.

Corrigé dans `minio-init`, **sur le seul préfixe `experiences/`** :

```
mc anonymous set download local/$S3_BUCKET/experiences
```

Jamais sur le bucket entier. Une politique posée à la racine exposerait aussi `vouchers/`, où
chaque objet porte le nom d'un client, son point de rendez-vous et son effectif — sous une
référence issue d'une **séquence**, donc devinable de proche en proche. Vérifié après correction :
photographies 200, `vouchers/` toujours 403.

La production désactive `minio-init` (`profiles: ['never']`) : la règle y devient une étape de
déploiement manuelle, désormais écrite dans le runbook de mise en production avec sa commande de
vérification.

---

## Constats non corrigés

### La rétrocession hôtelière n'a pas de plafond

`hotels.rebate_rate_bps` est contraint entre 0 et 10000 points de base, soit jusqu'à 100 % du
montant brut, alors que la commission conciergerie n'est que de 2200. Un back-office saisissant 3000
ferait perdre de l'argent à la plateforme sur chaque réservation, silencieusement : aucune règle
n'exige que la rétrocession reste inférieure à la commission.

Non déclenché en l'état — le défaut est de 800 — et corriger demande de décider _où_ poser la règle
(contrainte en base, validation back-office, ou assertion de domaine). Consigné plutôt que traité à
la volée. Le script de recette vérifie déjà l'invariant `rétrocession ≤ commission` sur chaque
réservation produite.

### Commentaire de schéma erroné — corrigé, mais la règle mérite un arbitrage

`hotels.rebate_rate_bps` était documenté comme « part de la commission » alors que le code calcule
une part **du montant brut**. Les deux lectures diffèrent d'un facteur dix : 8 % du brut contre
1,76 % du brut. Le commentaire a été corrigé pour refléter le code, qui est cohérent avec le plan
marketing (« 22 % / 10 points »). À confirmer contractuellement.

### Aucun compte interne ne peut être créé

Les routes back-office exigent un principal `ADMIN` avec TOTP, et aucune route ne crée un tel
compte. La réconciliation ne peut donc pas être appelée par HTTP aujourd'hui — elle a été vérifiée
en exécutant la même requête directement en base. À traiter avant l'ouverture commerciale.

---

## Dépendances — audit du 29 août 2026

### `image-size` : deux failles hautes, sans correctif — supprimée

`GHSA-w3rx-r6r6-pgpr` et `GHSA-5p2g-fcmc-qvqq`. Les analyseurs ICNS, JXL et HEIF bouclent
indéfiniment sur une entrée malformée, et **aucune version corrigée n'est publiée**.

Atteignable, et c'est ce qui compte : la bibliothèque était appelée sur les octets d'un
téléversement, donc c'est l'expéditeur qui choisissait quel analyseur s'exécutait. Déclarer
`image/png` sur l'URL présignée et placer une signature ICNS dans le corps suffisait à atteindre un
format que la charte n'accepte pas. Une boucle infinie sur le chemin de requête n'arrête pas une
requête, elle arrête la boucle d'événements.

Remplacée par un lecteur d'en-têtes limité aux **quatre formats que la charte accepte** — JPEG, PNG,
WebP, AVIF — et qui refuse tout le reste sans même l'examiner. Chaque boucle est bornée par la
longueur du tampon. 14 tests, dont l'entrée hostile qui faisait boucler l'original.

Le gain n'est pas seulement la suppression d'une faille : un analyseur qui ne comprend que ce que
l'on accepte ne peut pas être détourné vers ce que l'on refuse.

### `esbuild` via `drizzle-kit` : modéré, non atteignable

`GHSA-67mh-4wv8-2f99`. `esbuild@0.18.20` arrive par `@esbuild-kit/esm-loader`, dépendance dépréciée
de `drizzle-kit`. La faille concerne le **serveur de développement** d'esbuild, que rien ici ne
lance.

`drizzle-kit` est une dépendance de développement, utilisée uniquement par `pnpm run db:generate` sur
la machine d'un développeur. Vérifié dans l'image de production :

```
/app/node_modules/drizzle-kit          : No such file or directory
/app/node_modules/.bin/ (esbuild)      : aucun binaire
/app/node_modules/.pnpm/esbuild@0.18.20 : présent
```

Les fichiers subsistent dans le magasin virtuel après `pnpm prune --prod`, sans lien symbolique ni
binaire : rien ne peut les résoudre ni les exécuter. **C'est de l'hygiène d'image, pas une
exposition** — du poids et une trouvaille de scanner, non un chemin d'attaque.

Ce qui reste à faire, et qui n'est pas fait : les orphelins devraient disparaître de l'image. La
correction propre est `pnpm deploy` plutôt que `pnpm prune --prod`, et c'est une modification du
Dockerfile qui mérite d'être vérifiée sur sa propre itération plutôt que glissée en fin de lot.

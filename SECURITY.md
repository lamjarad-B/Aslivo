# Sécurité

## Signaler une vulnérabilité

Écrire à l'adresse de contact de l'équipe technique, sans ouvrir d'issue publique. Une réponse est
apportée sous 72 heures ouvrées.

## Principes appliqués

Le projet manipule des paiements, des données personnelles de voyageurs européens et des pièces
justificatives d'opérateurs. Les mesures ci-dessous ne sont pas optionnelles.

### Secrets

- Aucun secret n'est commité. `.env` est ignoré par git et généré localement par
  `pnpm run env:init`, qui produit des valeurs aléatoires — jamais des valeurs par défaut partagées.
- `.env.example` ne contient que des marqueurs, jamais de valeur réelle.
- Aucun secret n'est intégré à une image Docker : ils sont fournis par l'environnement d'exécution.
- La CI échoue si `.env` devient suivi par git, et un scan de secrets parcourt tout l'historique.

### Journalisation

Le logger masque les champs structurés configurés. Le filtre HTTP retire les paramètres SQL et les URL brutes des erreurs. Le texte libre doit être vérifié avant journalisation. Les secrets TOTP sont chiffrés avec une clé dédiée. Les comptes existants nécessitent `node scripts/encrypt-totp.mjs`.

Les identifiants de corrélation entrants sont validés avant d'être journalisés : un en-tête non
contrôlé permettrait d'injecter du contenu arbitraire dans les journaux.

### Conteneurs

- L’API et le worker utilisent l’utilisateur `node`. Vérifier chaque image tierce séparément.
- Les images de production sont construites en plusieurs étapes. L’image API contient aussi les paquets partagés et les migrations.
- `dumb-init` transmet `SIGTERM`, ce qui permet de terminer les requêtes et les tâches en cours
  plutôt que de les interrompre au milieu d'une transaction.
- En production, aucun port de base de données n'est publié vers l'extérieur.

### Données

- Les montants sont des entiers en centimes ; jamais de flottant sur de l'argent.
- Les journaux financiers et d'audit sont append-only, appliqué **au niveau de la base**
  (rôle applicatif privé d'`UPDATE` et de `DELETE`, plus un trigger), et non par simple discipline
  applicative — une seule erreur corromprait silencieusement la piste d'audit. Mise en œuvre en
  Phase 2.
- Aucune donnée de carte ne transite ni n'est stockée : la tokenisation est intégralement déléguée
  au prestataire de paiement.

### Chaîne d'approvisionnement

- Installations reproductibles via `pnpm install --frozen-lockfile`.
- Audit des dépendances en CI, échec sur les vulnérabilités hautes et critiques.
- Les images utilisent des versions ou des empreintes. Vérifier également les outils récupérés pendant la construction.

**Overrides actifs.** Lorsqu'une dépendance transitive porte une vulnérabilité, la correction
consiste à forcer une version corrigée — jamais à abaisser le seuil d'audit, qui ne ferait que
masquer le problème.

| Paquet    | Contrainte | Raison                                                                                                                                        |
| --------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `postcss` | `>=8.5.18` | Next.js épingle 8.4.31, affecté par deux avis de sévérité haute : lecture de fichier arbitraire et traversée de chemin via les _source maps_. |

## Conformité

Loi 09-08 et déclaration CNDP, RGPD applicable — la majorité des clients étant européens. Les
détails figurent dans [`docs/decisions/open-questions.md`](docs/decisions/open-questions.md) et
seront développés dans `docs/security/` aux phases concernées.

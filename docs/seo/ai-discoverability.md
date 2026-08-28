# Visibilité dans les moteurs de recherche et les systèmes à base d'IA

> Ce document sépare explicitement ce qui est **vérifiable**, ce qui relève des
> **bonnes pratiques de contenu**, ce qui est **expérimental**, et ce qui est
> **volontairement exclu**. Cette séparation est le propos du document : confondre les
> quatre conduit à investir dans des techniques spéculatives au détriment de ce qui
> fonctionne réellement.

## Le principe

Un système à base d'IA cite une source parce qu'elle est **extractible, fiable et
attribuable** — pas parce qu'elle contient un fichier magique. Tout ce qui améliore la
citation par un moteur IA améliore aussi le référencement classique, et l'inverse est
faux. La priorité va donc à ce qui sert les deux.

Le contenu original est la seule barrière durable. Aslivo dispose d'une donnée qui
n'existe nulle part ailleurs : ce que les visiteurs réservent réellement au Maroc, par
territoire et par saison. C'est cela qui rend une page citable, pas son balisage.

---

## 1. Vérifiable — mesurable, testé en CI

Ces éléments ont un effet documenté et sont couverts par des tests.

| Élément                                             | Mise en œuvre                                                               | Vérification                                    |
| --------------------------------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------- |
| Rendu serveur, HTML utile sans JavaScript           | Composants serveur Next.js, aucun composant client sur les pages indexables | `curl` sans JS retourne le `<h1>` et le contenu |
| URL stables et canoniques absolues                  | `packages/seo` — `buildCanonical`                                           | 26 tests ; la canonique ne redirige jamais      |
| `hreflang` réciproques + `x-default`                | `buildAlternates`                                                           | Testé ; réciprocité vérifiée                    |
| Données structurées cohérentes avec la page visible | JSON-LD `Organization`, `WebSite`, `BreadcrumbList`, `Product`, `Offer`     | Tests des générateurs                           |
| Sitemap ne listant que des pages réelles            | `app/sitemap.ts`                                                            | Cluster de langues inclus                       |
| `robots.txt` bloquant hors production               | `ALLOW_INDEXING`, rendu dynamique                                           | Vérifié sur la pile                             |
| Performance mobile                                  | Budget de 250 Ko de JS initial                                              | Lighthouse, Phase 14                            |

**Règle absolue** : les données structurées ne décrivent **que ce que la page affiche**.
Un balisage qui contredit la page visible est un risque d'action manuelle, et il ment au
lecteur qui a fait confiance au résultat enrichi.

---

## 2. Bonnes pratiques de contenu — effet réel, non automatisable

Ces éléments dépendent de la rédaction, pas du code. Ils sont ce qui décide réellement
qu'une page est citée.

- **Répondre directement à la question posée**, dès le premier paragraphe. Un système
  qui doit lire six paragraphes pour trouver le prix d'une excursion citera la source qui
  l'annonce en premier.
- **Des paragraphes autonomes et citables** : un extrait doit rester exact hors de son
  contexte.
- **Les informations essentielles en texte**, jamais uniquement dans une image. Un prix
  incrusté dans un visuel est invisible.
- **Structure `H1`/`H2`/`H3` fidèle au contenu**, pas décorative.
- **Dates de publication et de mise à jour visibles** sur les contenus éditoriaux ; un
  guide « quelle tenue pour le désert » sans date n'est pas citable avec confiance.
- **Sources externes liées** lorsqu'un contenu s'appuie sur une information tierce.
- **Pages d'entité stables** : chaque destination, catégorie, opérateur et expérience a
  une URL durable qui la décrit — c'est ce qui permet à un système de relier les
  mentions entre elles.
- **Pages de confiance** : à propos, contact, fonctionnement, vérification des
  opérateurs, sécurité, paiement, annulation, conformité. Elles répondent aux questions
  qu'un système pose avant de recommander un service transactionnel.

**Interdits explicites** : texte caché, bourrage de mots-clés, pages quasi identiques
générées en masse, faux avis, fausse disponibilité, données structurées trompeuses.
Aucun de ces procédés n'est un raccourci — ce sont des risques de sanction, et la
plateforme existe précisément pour supprimer ce type de pratique du marché.

---

## 3. Expérimental — sans garantie

### `llms.txt`

Proposition de convention visant à décrire un site aux systèmes à base d'IA. **Aucun
moteur majeur n'en a confirmé l'usage.**

Position retenue : le fichier peut être publié, son coût étant nul, mais il est traité
comme un **complément**, jamais comme un substitut. Il ne remplace ni `robots.txt`, ni
`sitemap.xml`, ni le HTML sémantique, ni les données structurées — et aucune décision
d'architecture ne repose sur lui.

Si le fichier est publié, il doit rester cohérent avec le site réel : décrire des pages
qui n'existent pas serait au mieux inutile, au pire trompeur.

### Optimisation pour un moteur IA nommé

Écrite pour un système en particulier, elle devient obsolète à chaque changement de ce
système, et n'a jamais bénéficié aux autres. Non retenue.

---

## 4. Volontairement exclu

| Exclusion                                       | Raison                                                                                                                                                                                                                |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AggregateRating` avant la Phase 15             | Aucun avis réel n'existe. En émettre un serait inventer une note — exactement ce que la plateforme existe pour empêcher les opérateurs de faire. Une assertion fait échouer le build si un balisage de note apparaît. |
| Traduction automatique des pages indexées       | Dégrade le positionnement et décrédibilise auprès d'un lecteur natif (RG-320). Les fiches sont traduites par des humains.                                                                                             |
| Redirection automatique selon `Accept-Language` | Donne deux adresses à une même page, masque l'autre langue aux robots, et piège le visiteur dont la langue du navigateur n'est pas celle qu'il veut lire. Un sélecteur visible, avec de vrais liens.                  |
| Indexation des pages de résultats internes      | Minces et quasi dupliquées ; les indexer dilue les pages qui méritent de se positionner.                                                                                                                              |
| Génération massive de pages de destination      | Une page par combinaison ville × catégorie sans contenu propre est du remplissage, et le signal envoyé est celui d'un site gonflé.                                                                                    |

---

## 5. Ce qui reste à faire

Ces éléments arrivent avec les phases qui créent le contenu qu'ils décrivent :

- Pages destination, thématiques et fiches expérience avec leur `Product`/`Offer` réel — Phase 11 pour le catalogue.
- `FAQPage` sur les questions réellement posées, dans le contenu visible.
- `Article` sur les guides éditoriaux, avec auteur et dates.
- Fil d'Ariane rendu et balisé sur toutes les pages profondes.
- `AggregateRating` — **Phase 15 uniquement**, sur des avis adossés à une prestation exécutée et scannée.
- Baromètre sectoriel — Phase V3. C'est la donnée la plus citable du projet : elle n'existe nulle part ailleurs au Maroc.

## Référence

- [`strategy.md`](strategy.md) — stratégie de référencement d'ensemble
- [`../product/exclusions.md`](../product/exclusions.md) — ce qui ne doit pas être implémenté
- `packages/seo` — les générateurs et leurs tests

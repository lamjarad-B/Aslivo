# Phase 20 — espagnol, accessibilité et finitions

> État au 29 août 2026. Ce document dit ce qui est livré, ce qui est vérifié, et ce qui ne l'est pas.

## Synthèse

| Exigence | Objet                                 | État                                    |
| -------- | ------------------------------------- | --------------------------------------- |
| EF-323   | Espagnol voyageur                     | ✅ livré et vérifié                     |
| EF-145   | Recommandations liées                 | ✅ livré et vérifié                     |
| EF-146   | Carte interactive                     | ✅ livré côté données                   |
| EF-164   | Portefeuilles électroniques marocains | ✅ chemin livré, simulateur             |
| EF-211b  | Réconciliation espèces automatisée    | ✅ livré et éprouvé sur données réelles |
| ENF-07   | Accessibilité WCAG 2.1 AA             | 🔶 partiel — voir plus bas              |

---

## EF-323 — l'espagnol

Ce n'est pas un exercice de traduction. L'Espagne est le deuxième marché émetteur après la France,
elle arrive massivement par le nord — Tanger, Tétouan, Chefchaouen — et c'est le marché où une
annonce concurrente rédigée en espagnol se classe devant une meilleure expérience publiée seulement
en français.

Ajouté à `TRAVELLER_LOCALES`, d'où **tout** découle : les canoniques, les grappes hreflang, le plan
du site. Une locale ajoutée là est servie partout ; une locale ajoutée ailleurs ne l'est nulle part.

Vérifié en réel : `/es/` répond 200, porte `<html lang="es">`, et sa grappe hreflang déclare les
trois langues plus `x-default`.

**L'arabe reste dehors, et c'est délibéré.** Il est servi dans l'espace opérateur, où l'interface est
de droite à gauche de bout en bout. L'ajouter ici signifierait une mise en page RTL pour tout le
catalogue public — un périmètre à part entière, exclu.

**Le texte alternatif était binaire.** `experience_media` portait `alt_fr` et `alt_en` en dur. Un
lecteur d'écran énonce l'attribut `alt` dans la langue déclarée par la page : une chaîne française
sous `lang="es"` est lue avec la phonétique espagnole et devient inintelligible. C'est un échec du
critère WCAG 1.1.1, pas une lacune cosmétique. Colonne `alt_es` ajoutée en migration 0013, avec
repli sur le français — un repli reste un manque de contenu à combler, pas une conception.

---

## EF-145 et EF-146 — recommandations et carte

Les deux répondent à la même exigence tacite : **ne jamais proposer ce qui n'est pas réservable**.

Les recommandations classent par ce que le voyageur peut effectivement prendre : la même ville
d'abord, puis une catégorie partagée, puis la note. La ville en premier et volontairement — un
voyageur qui lit une fiche de hammam à Marrakech _est_ à Marrakech, et la plus belle randonnée
chamelière de Merzouga est à neuf heures de route : ce n'est pas une recommandation, c'est une
diversion.

La carte est bornée par son propre rectangle et résolue par PostGIS contre l'index GIST. L'autre
solution — charger une ville et filtrer dans le navigateur — envoie toutes les expériences de
Marrakech à un téléphone pour dessiner les onze épingles à l'écran.

**Ce qui n'est pas livré :** l'interface. Les deux exposent des données ; les composants qui les
affichent appartiennent aux pages catalogue, qui n'existent pas.

---

## EF-211b — la réconciliation des espèces

`cash_collections` existait depuis la phase 2 et **rien ne l'écrivait ni ne la lisait**.

L'écriture `CASH_OFFSET` du registre compense déjà la somme sur le règlement suivant — c'est ce qui
fait tenir le critère d'acceptation 11 — mais elle est écrite à la confirmation, c'est-à-dire qu'elle
enregistre une **attente**. Que l'argent ait changé de mains est un fait différent, établi plus tard
et par autre chose : le pointage au point de rendez-vous.

Le balayage nocturne confronte les deux. Sa valeur n'est pas de réconcilier — c'est que les
encaissements qui concordent se règlent **sans que personne les regarde**, de sorte que la file
qu'une personne ouvre ne contient que ceux qui ne concordent pas. Trois motifs distincts, parce que
chacun appelle un coup de téléphone différent :

| Motif             | Ce que cela veut dire                                                        |
| ----------------- | ---------------------------------------------------------------------------- |
| `NOT_EXECUTED`    | espèces déclarées pour un départ annulé, ou jamais pointé après deux jours   |
| `OFFSET_MISSING`  | l'opérateur détient de l'argent que personne ne lui a débité — le plus grave |
| `AMOUNT_MISMATCH` | la compensation ne correspond pas au montant déclaré                         |

Un délai de grâce de deux jours après le départ : un guide sans réseau pointe en rentrant au riad, et
lever l'alerte le soir même produit une file de fausses alertes — c'est-à-dire une file que personne
ne lit, ce qui coûte plus cher que le délai.

**Éprouvé sur données réelles**, pas en test unitaire seul. Neuf encaissements dans trois états
délibérés, balayage déclenché sur le vrai worker :

```
{"reconciled":2,"pending":5,"disputed":{"NOT_EXECUTED":1,"OFFSET_MISSING":1,"AMOUNT_MISMATCH":0}}
```

### Un défaut que ce passage a lui-même trouvé

Le premier balayage sur données réelles a signalé **toutes** les réservations réglées sur note de
chambre comme `OFFSET_MISSING`. Le motif : je déclarais un encaissement pour `HOTEL_FOLIO` comme pour
`CASH_ONSITE`, alors que seul le second produit une écriture `CASH_OFFSET`. C'est correct — sur une
note de chambre, l'établissement encaisse, l'opérateur n'a jamais touché l'argent et est réglé
normalement. Exiger une compensation marquait chaque réservation folio du système comme un écart.

Corrigé : une note de chambre se règle sur le seul pointage, et ce que l'établissement doit se solde
dans son propre relevé, contre sa rétrocession.

---

## EF-164 — les portefeuilles marocains

Une part importante du marché domestique ne détient aucune carte internationale. Un tunnel qui
n'accepte que la carte exclut les voyageurs résidents d'une plateforme dont le tarif résident existe
précisément pour eux.

Les trois modes se règlent à l'identique — une intention, une redirection, un rappel signé — donc le
portefeuille n'a besoin d'aucun chemin propre dans le registre. Seul le prestataire qui encaisse
diffère, et `PROVIDER_FOR` est désormais une table **totale** sur les modes acceptés : en ajouter un
sans décider qui l'encaisse ne compile pas.

**Limite énoncée :** aucun prestataire réel n'est intégré, ni pour le portefeuille ni pour la carte.
Le simulateur refuse de se construire en production.

---

## ENF-07 — accessibilité WCAG 2.1 AA : partiel, et pourquoi

Ce qui est livré et vérifiable sur les pages qui existent :

- **2.4.1** lien d'évitement, masqué par découpage et non par `display: none` — qui le sortirait de
  l'ordre de tabulation et le rendrait inatteignable, ce qui est le défaut de la plupart des liens
  d'évitement ;
- **2.4.7 / 2.4.11** anneau de focus visible, jamais `outline: none` — la régression d'accessibilité
  la plus courante du web, invisible pour qui la commet ;
- **2.4.8** `aria-current="page"` sur la langue en cours, sans quoi un lecteur d'écran annonce trois
  choix identiques ;
- **3.1.1** `lang` du document conforme à la langue servie ; **3.1.2** `lang` par lien de langue, avec
  chaque langue nommée dans sa propre langue — « Spanish » dans une liste française est inutile à
  celui qui le cherche ;
- **1.4.3** contrastes mesurés : 15,3:1 pour le texte, 5,9:1 pour les liens, au-delà des 4,5:1 exigés ;
- **1.4.12** interligne à 1,5 et aucune hauteur fixe sur un conteneur de texte ;
- **2.3.3** `prefers-reduced-motion` respecté, déclaré avant toute animation — la règle qu'on oublie
  est celle qu'on ajoute après l'animation qu'elle devait encadrer.

**Ce qui n'est pas vérifié, et ne peut pas l'être aujourd'hui.** La conformité AA se prononce sur un
site, pas sur trois pages. Le catalogue, la fiche expérience et le tunnel de réservation n'ont pas
d'interface : ce sont eux qui portent les formulaires, les messages d'erreur, la navigation au
clavier dans un calendrier et les états de chargement — c'est-à-dire l'essentiel des critères AA.

Déclarer la conformité maintenant serait faux. Ce qui est fait, ce sont les fondations et les règles
transverses, écrites avant les pages plutôt qu'auditées après.

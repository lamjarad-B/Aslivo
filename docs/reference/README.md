# Documents de référence

Ces quatre documents sont les documents contractuels/de référence du projet ASLIVO. Ils sont
versionnés ici pour que l'équipe de réalisation dispose toujours de la version exacte utilisée
pour cadrer le développement, indépendamment de leur emplacement d'origine.

| Fichier                                                                                       | Rôle                                                                                                                            | Référence interne |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| [ASLIVO-Cahier-des-charges-fonctionnel.pdf](source/ASLIVO-Cahier-des-charges-fonctionnel.pdf) | Exigences fonctionnelles (EF-xxx), règles de gestion (RG-xxx), critères d'acceptation V1 — **document contractuel prioritaire** | ASL-CDC-02        |
| [ASLIVO-Specifications-techniques-V1.pdf](source/ASLIVO-Specifications-techniques-V1.pdf)     | Architecture, pile technique, modèle de données, points techniques critiques, planning V1                                       | ASL-ST1-02        |
| [ASLIVO-Specifications-techniques-V2.pdf](source/ASLIVO-Specifications-techniques-V2.pdf)     | Trajectoire produit V1.5/V2/V3 — **à ne pas implémenter**, sert uniquement à calibrer les points d'extension de la V1           | ASL-ST2-02        |
| [ASLIVO-Business-Plan.pdf](source/ASLIVO-Business-Plan.pdf)                                   | Contexte métier, modèle économique, positionnement concurrentiel                                                                | ASL-BP-02         |
| [ASLIVO-Plan-marketing.md](source/ASLIVO-Plan-marketing.md)                                   | Acquisition de l'offre et de la demande, stratégie de contenu et de référencement, calendrier, indicateurs                      | —                 |

Tous en version 2.0, août 2026.

## Ordre de priorité en cas de contradiction

1. Exigences fonctionnelles et critères d'acceptation V1 du cahier des charges
2. Spécifications techniques V1
3. Règles de gestion transverses
4. Exigences non fonctionnelles
5. Business plan (contexte métier uniquement)
6. Spécifications V2 (périmètre V1.5 et trois extensions retenues)

Le plan marketing, ajouté après le cadrage initial, apporte des contraintes opérationnelles.
Lorsqu'il contredit un document plus ancien sur un point que la révision d'août 2026 du business
plan confirme — cas de la charte photographique — c'est la version la plus récente qui prime.

Les contradictions identifiées entre ces documents sont consignées dans
[`../decisions/open-questions.md`](../decisions/open-questions.md).

## Fichiers non importés

D'autres documents ont été localisés dans le dossier `Downloads` de l'utilisateur au moment du
cadrage (pitch investisseur, plan marketing détaillé aux formats `.md`/`.docx`) mais n'ont pas été
demandés explicitement comme documents de référence pour la réalisation technique. Ils ne sont
donc pas importés ici. Voir `../decisions/open-questions.md` (point 5) si leur intégration devient
nécessaire.

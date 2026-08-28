# ASLIVO — Exclusions du périmètre

> **Ce document est un garde-fou.** Le périmètre engagé est **V1 + V1.5 + trois extensions V2**
> (voir [`scope.md`](scope.md)). Tout ce qui figure ci-dessous est **hors périmètre** et ne doit pas
> être implémenté, même partiellement, même sous forme d'interface inactive.

## Principe de séquencement

> « Une fonctionnalité n'est développée que lorsque son signal de déclenchement est atteint.
> Développer en avance de phase consomme du temps qui manque au terrain. »
> — Spécifications techniques V2

Le scénario d'échec le plus probable du projet n'est pas un site médiocre : c'est un site excellent
lancé avec douze expériences au catalogue, parce que six mois ont été consacrés au code au lieu du
terrain.

---

## 1. Aslivo Connect — exclu intégralement

C'est l'exclusion principale. Aucune de ces briques ne doit apparaître dans le code ou le schéma.

| Élément                                                                                            | Signal de déclenchement                                           | Charge |
| -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ------ |
| Connect V0.5 — flux calendaires iCal                                                               | 100 opérateurs                                                    | 5 j    |
| Connect V1 — interfaces GetYourGuide / Viator                                                      | 300 opérateurs + 20 000 réservations + dossier partenaire accepté | 45 j   |
| Tables `channels`, `channel_listings`, `channel_bookings`, `channel_sync_log`, `channel_conflicts` | idem                                                              | —      |
| Interface `Channel`, synchronisation bidirectionnelle, webhooks de canaux                          | idem                                                              | —      |
| Marge de sécurité par expérience (places non exposées aux canaux externes)                         | idem                                                              | —      |
| Tarification différenciée par canal externe                                                        | idem                                                              | —      |

**Ce qui reste en périmètre et ne doit pas être confondu avec Connect** : la déclaration manuelle des
places vendues ailleurs (`external_blocks`, EF-126) est une **exigence V1 à part entière** — la
version manuelle qui apporte 80 % de la valeur pour 2 jours de développement.

## 2. Application mobile — exclue

| Élément                                                  | Version | Signal                                                           | Charge                                            |
| -------------------------------------------------------- | ------- | ---------------------------------------------------------------- | ------------------------------------------------- |
| Application mobile professionnelle (React Native + Expo) | V2      | 1 000 réservations mensuelles ou 150 opérateurs actifs           | 45 j                                              |
| Application grand public native                          | V2+     | 40 000 réservations + 20 % de réachat + 25 % de trafic récurrent | 60 j — **probablement jamais avant l'exercice 4** |

La PWA couvre les besoins hors ligne du voyageur ; la feuille de route opérateur est couverte par
l'export PDF.

## 3. Autres fonctionnalités V2 exclues

| Fonctionnalité                                           | Exigence | Signal                               | Charge                                         |
| -------------------------------------------------------- | -------- | ------------------------------------ | ---------------------------------------------- |
| Arabe voyageur avec mise en page RTL complète            | EF-324   | 20 % de réservations MRE ou internes | 12 j                                           |
| Bons cadeaux                                             | EF-170   | —                                    | 12 j                                           |
| Paiement échelonné                                       | EF-171   | —                                    | —                                              |
| Groupes et séminaires (MICE)                             | —        | 20 demandes par mois                 | 25 j                                           |
| Liste d'attente et notification de désistement           | EF-129   | —                                    | 8 j                                            |
| Récurrences calendaires complexes                        | EF-130   | —                                    | 12 j                                           |
| Zones de prise en charge avec supplément                 | EF-112   | —                                    | —                                              |
| Géolocalisation « disponible près de vous »              | EF-147   | —                                    | —                                              |
| Comparateur d'expériences                                | EF-148   | —                                    | —                                              |
| Recherche par photo                                      | EF-149   | —                                    | —                                              |
| Géolocalisation du scan conservée comme preuve           | EF-188   | —                                    | —                                              |
| Statistiques opérateur avancées                          | EF-213   | —                                    | —                                              |
| Gestion multi-utilisateurs opérateur                     | EF-215   | —                                    | 8 j                                            |
| Photographies dans les avis                              | EF-255   | —                                    | —                                              |
| Traduction automatique des avis                          | EF-256   | —                                    | —                                              |
| Import d'avis depuis d'autres plateformes                | EF-257   | —                                    | —                                              |
| Fil de discussion tripartite pendant un litige           | EF-276   | —                                    | —                                              |
| Export de données anonymisées / reporting institutionnel | EF-302   | —                                    | —                                              |
| Allemand et italien                                      | EF-325   | —                                    | —                                              |
| Migration de la recherche vers Typesense                 | —        | > 2 000 expériences                  | 10 j                                           |
| Capacité 300 000 visiteurs/mois                          | ENF-05   | —                                    | Ne jamais anticiper un palier d'infrastructure |

## 4. V3 — exclu intégralement

| Fonctionnalité                                        | Signal                                 | Charge |
| ----------------------------------------------------- | -------------------------------------- | ------ |
| Recommandation personnalisée                          | 50 000 réservations cumulées           | 25 j   |
| Tarification dynamique assistée (EF-214)              | 200 opérateurs, 2 saisons d'historique | 30 j   |
| Baromètre sectoriel                                   | 20 000 réservations annuelles          | 15 j   |
| Interface de programmation partenaires (API publique) | 2 000 expériences au catalogue         | 30 j   |

## 5. Mécanismes du plan marketing — différés

Ces trois mécanismes figurent dans le plan marketing mais dans aucun cahier des charges. Décision :
**hors périmètre pour l'instant**, à arbitrer une fois la V1 lancée et le coût d'acquisition réel
mesuré.

| Mécanisme                                    | Référence           | Implication technique                                                                          |
| -------------------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------- |
| Programme d'affiliation à 8 %                | Plan marketing §7.4 | Liens traçables, attribution, quatrième canal de rétribution à côté d'opérateur et hébergement |
| Parrainage client (50 MAD parrain + filleul) | Plan marketing §10  | Codes personnels, suivi de parrainage ; s'appuierait sur EF-168                                |
| Prime de parrainage opérateur (500 MAD)      | Plan marketing §4.2 | Peut rester un suivi manuel en back-office                                                     |

Voir [`../decisions/open-questions.md`](../decisions/open-questions.md).

## 6. Hors périmètre produit — jamais planifié

Cahier des charges §1.2 :

- Vente de vols, d'hébergement ou de forfaits touristiques (relèverait de la licence d'agence de voyages)
- Location de véhicule en libre-service
- Réservation de restaurants
- Messagerie libre voyageur ↔ opérateur avant réservation (vecteur de désintermédiation)
- Billetterie de spectacles et d'événements
- Réseau social ou fil d'actualité

---

## Règle d'implémentation

Pour tout élément listé ci-dessus, le code ne doit contenir :

- aucune interface utilisateur, même inactive ou grisée ;
- aucun bouton « bientôt disponible » ;
- aucune logique métier partiellement implémentée puis désactivée par feature flag ;
- aucune table de base de données créée « en avance ».

**Seule exception** : les valeurs d'énumération réservées dès la Phase 2 (`channel` = `API`, `KIOSK` ;
`source` = `EMAIL`, `QR_ONSITE` ; types de registre `CHARGEBACK`, `FEE`, `FX_DIFF`, `SUBSCRIPTION`).
Réserver une valeur d'énumération ne coûte rien et évite une migration ; implémenter la
fonctionnalité correspondante est interdit. Voir
[`../architecture/overview.md`](../architecture/overview.md).

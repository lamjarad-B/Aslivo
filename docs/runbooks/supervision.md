# Supervision et alertes (ENF-03)

> Objectif : **99,7 % de disponibilité en haute saison**.

99,7 % sur un mois de trente jours, c'est **2 h 10 d'indisponibilité** au total.
Sur juillet et août — les deux mois où la marketplace fait l'essentiel de son
chiffre — c'est la marge complète pour l'année civile de haute saison.

Ce chiffre n'est pas tenu en regardant un tableau de bord. L'écart entre deux
heures et deux jours d'arrêt tient entièrement à une question : **est-ce que
quelqu'un a été prévenu, sans avoir eu à regarder ?**

---

## Ce qui est en place

### Sondes

| Sonde     | Chemin              | Ce qu'elle affirme                                                                                                      |
| --------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Liveness  | `GET /health/live`  | Le processus répond. Ne touche **aucune** dépendance : une base lente ferait tuer un conteneur parfaitement sain.       |
| Readiness | `GET /health/ready` | Les dépendances répondent. `503` quand ce n'est pas le cas, ce qui est ce qu'un répartiteur de charge sait interpréter. |

Les quatre bundles statiques (`web`, `pro`, `conc`, `adm`, `widget`) exposent
`/healthz` depuis leur nginx et portent un `HEALTHCHECK` dans leur image.

### Alertes

`ALERT_WEBHOOK_URL` reçoit un POST JSON. N'importe quel destinataire acceptant
du JSON convient : webhook de messagerie, astreinte, script maison. Le choix
d'une interface plutôt que d'un SDK est délibéré — Sentry reste possible
derrière la même interface, mais exige un compte, une dépendance et une
décision sur les données qui quittent le pays, et aucune de ces trois choses ne
devrait conditionner la capacité de la plateforme à dire qu'elle est en panne.

Sont transmis :

| Événement                                                | Sévérité | Source                      |
| -------------------------------------------------------- | -------- | --------------------------- |
| Exception non capturée, rejet non traité (API et worker) | `FATAL`  | `main.ts`, `main.worker.ts` |
| Réponse 5xx                                              | `ERROR`  | `ApiExceptionFilter`        |
| Job définitivement abandonné, toutes tentatives épuisées | `ERROR`  | `main.worker.ts`            |

**Un job en première tentative ne déclenche rien.** Un échec transitoire — SMTP
qui expire, redélivrance d'un webhook — est ordinaire, et alerter dessus
enterrerait le cas qui compte : un job qui a épuisé ses tentatives et ne
tournera plus, c'est-à-dire un bon jamais envoyé ou un règlement jamais écrit,
silencieusement.

**Les alertes sont dédupliquées et plafonnées.** Une base qui cesse de répondre
produit une erreur par requête, soit des centaines par minute. Envoyées telles
quelles : mille messages identiques, un canal coupé, et une panne que personne
ne voit — le même résultat que pas d'alerte du tout, atteint plus cher. Le même
intitulé part une fois par fenêtre de cinq minutes, avec le décompte de ce qui a
été retenu attaché au message suivant ; dix intitulés distincts au maximum par
fenêtre, parce que dix pannes simultanées sont un incident et non dix.

`ALERT_WEBHOOK_URL` absent en production : l'API le signale au démarrage et
démarre quand même. Refuser de démarrer échangerait de la disponibilité contre
de la supervision, exactement dans le sens contraire de l'exigence.

---

## Ce qui reste à faire hors du dépôt

Ces points relèvent de l'exploitation et ne peuvent pas vivre dans le code.

1. **Une sonde externe** interrogeant `https://<domaine>/api/health/ready`
   depuis l'extérieur, toutes les minutes, depuis au moins deux régions. La
   supervision interne ne peut pas signaler que le réseau du fournisseur est
   tombé — c'est précisément la panne pendant laquelle elle est injoignable.
2. **Un destinataire d'astreinte** derrière `ALERT_WEBHOOK_URL`, avec un
   téléphone qui sonne la nuit. Un canal de messagerie consulté aux heures
   ouvrées transforme une panne de 3 h du matin en une panne de six heures.
3. **La rétention des journaux** : trente jours au minimum, hors de la machine
   qui les produit. Une panne dont la cause est dans un journal détruit avec le
   conteneur est une panne qui se reproduira.

---

## Seuils

| Signal                           | Seuil                            | Ce que cela veut dire                                                                                           |
| -------------------------------- | -------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `GET /health/ready` en 503       | 2 minutes consécutives           | Une dépendance est tombée. Le trafic est déjà retiré de l'instance ; si toutes le sont, le site est hors ligne. |
| Alertes `FATAL`                  | 1                                | Le processus est dans un état inconnu et va être remplacé. À regarder, toujours.                                |
| Alertes `ERROR` du même intitulé | 3 fenêtres consécutives (15 min) | Ce n'est pas un incident isolé : quelque chose est cassé et le reste.                                           |
| Jobs abandonnés                  | 1                                | Chacun est une promesse non tenue — un bon, un règlement, un rappel — et rien ne les rejouera.                  |
| p95 API (ENF-04)                 | > 350 ms sur 10 minutes          | Dégradation avant panne. C'est la fenêtre où l'on peut encore agir.                                             |

---

## Vérifier que la chaîne fonctionne

Une alerte que personne n'a jamais vue arriver est une hypothèse.

```bash
# Le webhook reçoit-il réellement quelque chose ?
node -e "
  import('@aslivo/integrations').then(async ({ WebhookAlertSink }) => {
    const sink = new WebhookAlertSink(process.env.ALERT_WEBHOOK_URL, 'test');
    await sink.report({ severity: 'FATAL', title: 'Test de la chaîne d alerte' });
  });
"
```

À refaire après tout changement de destinataire, et au début de chaque haute
saison. La déduplication est couverte par les tests unitaires du paquet
`integrations` ; ce qu'ils ne peuvent pas couvrir, c'est qu'un être humain
regarde l'endroit où le message arrive.

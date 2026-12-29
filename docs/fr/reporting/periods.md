---
title: Périodes et échéances
description: Savoir à quelle période appartient une vente, et jusqu’à quand la déclarer.
---

# Périodes et échéances

Les périodes dépendent de votre régime de TVA.

| Régime | Ventes | Paiements | Échéance |
|---|---|---|---|
| `monthly` (*réel normal*) | Tous les dix jours | Tous les mois | 10 jours après la fin de la période |
| `quarterly` (*réel normal*) | Tous les mois | Tous les mois | 10 jours après la fin de la période |
| `simplified` (*réel simplifié*) | Tous les mois | Tous les mois | Entre le 25 et le 30 du mois suivant |

```ts run
import { reportingPeriod } from '@alk-innovations/stripe-france/reporting';

console.log(
  reportingPeriod({ kind: 'transactions', vatRegime: 'monthly', date: '2027-09-14' }),
);
// {
//   start: '2027-09-11',
//   end: '2027-09-20',
//   dueFrom: '2027-09-21',
//   dueBy: '2027-09-30'
// }
```

Une vente appartient à la période de sa date, et un paiement à celle du jour où l’argent a été reçu. Une
vente de janvier payée en février est donc dans deux périodes.

## Qui envoie, et quand

| Qui | Fait quoi |
|---|---|
| Votre application | Remet chaque vente et chaque paiement à la plateforme, peu après |
| La plateforme | Les additionne, et les envoie à l’administration dans les délais |
| La bibliothèque | Rien d’elle-même : elle n’a pas de planificateur |

Vérifiez que votre plateforme fait bien ce qui est dit à la deuxième ligne. SUPER PDP l’annonce, pour le
régime de TVA indiqué dans votre compte.

`dueBy` est l’échéance de l’administration. La plateforme a besoin des données plus tôt : demandez-lui
combien de temps avant. Les textes officiels ne reportent pas l’échéance quand elle tombe un week-end.

## N’attendez pas la fin de la période

Déclarez depuis un [worker](../integrations/workers.md), à partir des événements Stripe. À la fin de
chaque période, faites un contrôle : chaque facture finalisée de la période doit être envoyée ou déclarée,
et chaque paiement aussi. Ce qui reste est gratuit, ou attend la décision de quelqu’un.

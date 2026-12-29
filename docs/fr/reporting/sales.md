---
title: Déclarer les ventes
description: Déclarer les ventes aux particuliers et aux clients étrangers, une par une ou en totaux par jour.
---

# Déclarer les ventes

Les ventes sans facture électronique sont déclarées à l’administration. `billing.invoices.submit` s’en
charge : la méthode suit l’[aiguillage](../invoicing/routing.md), et répond `reported` quand seuls des
montants ont été envoyés.

Cette page explique ce qui se passe, et comment le faire sans passer par le point d’entrée.

## Deux façons de déclarer

| Vente | Ce qui est déclaré |
|---|---|
| À une entreprise étrangère | La facture elle-même (`invoice_data`), par la plateforme. Le client ne la reçoit pas par ce canal. |
| À un particulier, ou à un organisme sans activité économique | Des montants par jour, par catégorie et par taux de TVA (`daily_totals`) |

Les totaux par jour ne contiennent **rien sur le client**.

| Catégorie | Ventes |
|---|---|
| `TPS1` | Prestations de services avec TVA française |
| `TNT1` | Prestations de services sans TVA française |

## Une par une, ou en totaux

L’administration veut des totaux par jour. Une plateforme peut les calculer elle-même : c’est le cas de
SUPER PDP. La bibliothèque lui remet donc chaque vente avec un identifiant stable, et une vente remise deux
fois ne compte qu’une fois.

```ts
import type { ElectronicInvoice } from '@alk-innovations/stripe-france/invoicing';
import { toReportedTransaction } from '@alk-innovations/stripe-france/reporting';

export async function report(invoice: ElectronicInvoice) {
  const transaction = toReportedTransaction(invoice, 'TPS1');
  await provider.reportTransactions([transaction]);
}
```

Pour une plateforme qui attend des totaux, ou pour comparer avec votre comptabilité :

```ts
import { totalTransactionsByDay } from '@alk-innovations/stripe-france/reporting';

export async function totals(from: string, to: string) {
  return totalTransactionsByDay(await transactions.between(from, to));
}
```

Conservez les transactions que vous déclarez : la bibliothèque ne le fait pas.

## Avoirs

Un avoir est déclaré à sa propre date, avec des montants négatifs.

## Corrections

Une vente déclarée par erreur s’annule par son inverse. Déclarez ensuite la bonne. Chaque enregistrement a
besoin de son propre identifiant.

```ts
import { type ReportedTransaction, reverseRecord } from '@alk-innovations/stripe-france/reporting';

export async function replace(wrong: ReportedTransaction, right: ReportedTransaction) {
  await provider.reportTransactions([
    reverseRecord(wrong, `${wrong.id}:cancelled`),
    { ...right, id: `${right.id}:corrected` },
  ]);
}
```

Si vous envoyez vous-même des totaux, une correction remplace toute la période : renvoyez toutes les ventes
de cette période.

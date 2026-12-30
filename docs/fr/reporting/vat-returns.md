---
title: Déclarations de TVA
description: Obtenez les montants de votre déclaration de TVA française et du guichet unique à partir de ce que Stripe a enregistré.
---

# Déclarations de TVA

`billing.vatReturn` lit dans Stripe les factures, les avoirs, les paiements et les remboursements d’une période,
et additionne la TVA à déclarer. La fonction ne modifie rien et ne dépose rien : c’est vous qui recopiez les
montants.

```ts
const vat = await billing.vatReturn({
  start: '2027-01-01',
  end: '2027-01-31',
  vatDueOn: 'receipt',
});

if (vat.issues.length > 0) console.warn('Not in the totals:', vat.issues);
console.table(vat.frenchReturn);
```

::: warning Regardez d’abord `issues`
Ce que la bibliothèque ne comprend pas est exclu des totaux et signalé dans `issues`. Les totaux ne sont complets
que si cette liste est vide, ou si vous avez ajouté ces documents vous-même. Lisez aussi `dueEarlier` : ces ventes
vont dans [une déclaration précédente](#sales-invoiced-late).
:::

Comparez vos premières déclarations avec votre comptabilité avant de les déposer. Conservez `vat.entries` avec
chaque déclaration : vous y trouvez chaque montant, avec la facture ou l’avoir dont il vient.

## Quand la TVA est due {#when-vat-is-due}

| `vatDueOn` | Votre situation | Ce qui compte |
|---|---|---|
| `receipt` | La règle pour les services | Les paiements reçus, moins les remboursements |
| `debit` | Vous avez opté pour le paiement de la TVA sur les débits | Les factures émises, moins les avoirs |

Vous pouvez l’omettre si l’option `invoicing` de `BillingFR` l’indique déjà. Sans l’un ni l’autre, l’appel est
refusé.

Une vente en autoliquidation compte le dernier jour du service, ou le jour où elle est entièrement payée s’il
arrive avant.

Un remboursement reprend la TVA des lignes de son avoir. Sans avoir, il reprend de la TVA à chaque taux, en
proportion.

### Ventes facturées en retard {#sales-invoiced-late}

Un service peut se terminer en mars et être facturé en avril. Si sa TVA est due en mars, la déclaration de mars la
contient dès que la facture existe. Celle d’avril la signale dans `dueEarlier`, sans la compter : si vous aviez déjà
déposé mars, corrigez-la.

Si cette facture est annulée en avril, la déclaration d’avril reprend sa TVA, et la signale toujours dans `dueEarlier`.
Si mars ne l’a jamais contenue, ne comptez ni l’une ni l’autre.

## La déclaration française {#the-french-return}

`frenchReturn` contient les lignes du formulaire 3310-CA3-SD qui concernent vos ventes, en euros entiers comme le
formulaire le demande.

| Ligne | Contenu |
|---|---|
| A1 | Ventes avec TVA française |
| 08, 09, 9B, 10, 11, T6 | Les mêmes ventes par taux, avec leur TVA |
| 18 | TVA de vos clients à Monaco, déjà comprise dans les lignes ci-dessus |
| E2 | Ventes sans TVA française : entreprises à l’étranger, clients hors de l’Union européenne, guichet unique |
| B5, F8 | Montants repris, avec et sans TVA française |
| 21 | TVA reprise |

Un taux français sans ligne sur le formulaire se trouve dans `withoutLine`. En général, c’est qu’un taux était faux.

Les lignes viennent du formulaire de 2026. Vérifiez-les quand le formulaire change.

## Le guichet unique {#the-one-stop-shop}

La déclaration au guichet unique (OSS) couvre un trimestre civil. Demandez un trimestre, et utilisez `oneStopShop` :

```ts
const quarter = await billing.vatReturn({
  start: '2027-01-01',
  end: '2027-03-31',
  vatDueOn: 'receipt',
});

console.table(quarter.oneStopShop.sales); // by country and rate
console.table(quarter.oneStopShop.corrections); // of earlier quarters, by country
```

- **Depuis le 1er janvier 2027, une facture impayée compte aussi.** La TVA est due à la fin du service, ou au
  paiement s’il arrive avant, quelle que soit la valeur de `vatDueOn` (directive 2006/112/CE, art. 66, modifié par la
  directive (UE) 2025/516). La bibliothèque applique cette règle aux services qui se terminent à partir de ce jour.
- Les montants sont en centimes. Déposez une déclaration même pour un trimestre sans vente.
- `euConsumerSales` doit être renseigné dans votre profil de vendeur. Voir [les particuliers dans l’Union
  européenne](../vat/european-union.md#consumers).

## Surveiller le seuil de 10 000 € {#watch-the-eur-10-000-threshold}

En dessous, vous facturez la TVA française aux particuliers des autres pays de l’Union. Au-dessus, vous facturez la TVA
de leur pays. Demandez l’année entière, sur les débits, pour savoir où vous en êtes :

```ts
import { euConsumerTurnover } from '@alk-innovations/billing-fr/reporting';
import { exceedsEuConsumerThreshold } from '@alk-innovations/billing-fr/tax';

export async function wouldExceedThreshold(year: number, sale: number) {
  const turnoverOf = async (of: number) => {
    const period = { start: `${of}-01-01`, end: `${of}-12-31` } as const;
    const { entries, issues } = await billing.vatReturn({ ...period, vatDueOn: 'debit' });
    if (issues.length > 0) throw new Error('Some invoices could not be counted');
    return euConsumerTurnover(entries, period);
  };
  const [previousYear, currentYear] = [await turnoverOf(year - 1), await turnoverOf(year)];
  return exceedsEuConsumerThreshold({ previousYear, currentYear, sale });
}
```

Ajoutez vos ventes à distance de biens, si vous en avez. La bibliothèque ne change jamais `euConsumerSales` toute
seule : quand cette fonction renvoie `true`, changez ce réglage avant de facturer cette vente.

## Ce qui est laissé de côté {#what-is-left-out}

| `code` | Pourquoi | Que faire |
|---|---|---|
| `CURRENCY` | Pas en euros | Convertissez avec un taux accepté par l’administration, et ajoutez le montant |
| `VAT_NOT_EXPLAINED` | Pas de TVA, et rien ne dit pourquoi. Aussi un avoir fait pour un montant et non pour des lignes : Stripe n’y enregistre aucune TVA, ou ne dit pas quel service est concerné | Regardez le client. La TVA a peut-être été oubliée. Un avoir peut revenir dans les déclarations suivantes, quand sa facture est payée ou remboursée |
| `FOREIGN_TAX` | Taxe d’un pays que vous ne déclarez pas ici, ou taux sans pays | Vérifiez `euConsumerSales` et le taux |
| `UNKNOWN_TERRITORY` | Pas de TVA, et l’adresse ne dit pas dans quel pays se trouve le client | Trouvez-le, et ajoutez la vente |
| `AMOUNTS_DIFFER` | La somme des lignes ne donne pas le total, par exemple à cause de frais de port | Ajoutez le document à la main |
| `PAYMENT_NOT_FOUND` | Marquée comme payée, sans paiement qui l’explique | Cherchez comment elle a été payée |
| `PAYMENT_WITHOUT_INVOICE` | Paiement ou remboursement sans facture, ou dont la facture est plus ancienne que `lookbackDays`. Aussi un prélèvement qui n’a pas encore abouti | Ajoutez sa TVA à la main, ou augmentez `lookbackDays` |
| `REFUND_WITHOUT_CREDIT_NOTE` | La TVA est due à la facturation ou à la fin du service : seul un avoir la reprend | Faites l’avoir |
| `REFUND_PENDING` | Le remboursement n’a pas encore réussi | Relancez cette déclaration plus tard, ou reprenez sa TVA dans la suivante |
| `REFUND_FAILED` | Un remboursement d’une période précédente a échoué dans celle-ci | Rajoutez la TVA que vous aviez reprise |

Certains montants ne sont **jamais vus, ni signalés** :

- vos achats : la TVA que vous déduisez, et celle que vous devez sur les services achetés à l’étranger ;
- les litiges, et les prélèvements repris par la banque ;
- la TVA d’une facture impayée que vous récupérez, si vous payez la TVA sur les débits ;
- la déclaration européenne de services, à faire chaque mois pour les ventes à des entreprises des autres pays de l’Union.

La bibliothèque additionne la TVA **facturée**. Elle ne vérifie pas que le taux était le bon.

## Gros volumes {#large-accounts}

Chaque appel lit les factures créées depuis 400 jours avant la période jusqu’à aujourd’hui. Gardez un `lookbackDays` plus
long que votre service le plus long, et que le délai de paiement le plus long de vos clients. Une valeur plus courte est
plus rapide : un paiement dont la facture est plus ancienne est alors signalé dans `issues`.

Peu de requêtes partent en même temps, pour laisser de la place à celles de votre application.

## Sans Stripe {#without-stripe}

Le calcul est une fonction pure. Donnez-lui vos propres ventes et paiements, en centimes :

```ts run
import { totalVatReturn, type VatSale, vatEntriesOf } from '@alk-innovations/billing-fr/reporting';

const sale: VatSale = {
  id: 'invoice-42',
  livemode: true,
  currency: 'EUR',
  issuedOn: '2027-01-28',
  parts: [
    {
      treatment: 'taxable',
      jurisdiction: 'GP',
      customerTerritory: 'GP',
      rate: '8.5',
      taxableAmount: 20_000,
      taxAmount: 1_700,
      suppliedOn: '2027-02-27',
    },
  ],
};
const payments = [{ date: '2027-02-03', amount: 21_700 }] as const;

const entries = vatEntriesOf(sale, payments, { vatDueOn: 'receipt' });
const february = totalVatReturn(entries, { start: '2027-02-01', end: '2027-02-28' });
for (const { line, taxableEuros, taxEuros } of february.frenchReturn) {
  console.log(line, taxableEuros, taxEuros);
}
// A1 200 null
// 10 200 17
```

---
title: VAT returns
description: Get the amounts of your French VAT return and of the One Stop Shop from what Stripe recorded.
---

# VAT returns

`billing.vatReturn` reads the invoices, credit notes, payments and refunds of a period in Stripe, and adds
up the VAT to declare. It changes nothing and files nothing: you copy the amounts.

```ts
const vat = await billing.vatReturn({
  start: '2027-01-01',
  end: '2027-01-31',
  vatDueOn: 'receipt',
});

if (vat.issues.length > 0) console.warn('Not in the totals:', vat.issues);
console.table(vat.frenchReturn);
```

::: warning Look at `issues` first
What the library does not understand is left out of the totals, and listed in `issues`. The totals are only
complete when this list is empty, or when you added these documents yourself. Read `dueEarlier` too: these sales
belong to [an earlier return](#sales-invoiced-late).
:::

Compare the first returns with your accounts before you file them. Keep `vat.entries` with each return: it
holds every amount, with the invoice or credit note it comes from.

## When VAT is due

| `vatDueOn` | Your situation | What counts |
|---|---|---|
| `receipt` | The rule for services | Payments received, minus refunds |
| `debit` | You opted to pay VAT on invoicing (*option pour les débits*) | Invoices issued, minus credit notes |

You can leave it out when the `invoicing` option of `BillingFR` already says it. Without either, the call
is refused.

A reverse charge is counted on the last day of the service, or when all of it is paid if that comes first.

A refund takes back the VAT of the lines of its credit note. Without a credit note, it takes back VAT at each rate, in
proportion.

### Sales invoiced late

A service can end in March and be invoiced in April. When its VAT is due in March, the return of March holds it as
soon as the invoice exists. The return of April lists it in `dueEarlier`, and does not count it: if you had already
filed March, correct it.

When this invoice is voided in April, the return of April takes its VAT back, and still lists it in `dueEarlier`. If
March never held it, leave both out.

## The French return

`frenchReturn` holds the lines of form 3310-CA3-SD about your sales, in whole euros as the form asks.

| Line | Holds |
|---|---|
| A1 | Sales with French VAT |
| 08, 09, 9B, 10, 11, T6 | The same sales by rate, with their VAT |
| 18 | VAT of your customers in Monaco, already in the lines above |
| E2 | Sales without French VAT: businesses abroad, customers outside the European Union, One Stop Shop |
| B5, F8 | Amounts taken back, with and without French VAT |
| 21 | VAT taken back |

A French rate that has no line on the form is in `withoutLine`. It usually means that a rate was wrong.

The lines come from the form of 2026. Check them when the form changes.

## The One Stop Shop

The One Stop Shop return covers a calendar quarter. Ask for one, and use `oneStopShop`:

```ts
const quarter = await billing.vatReturn({
  start: '2027-01-01',
  end: '2027-03-31',
  vatDueOn: 'receipt',
});

console.table(quarter.oneStopShop.sales); // by country and rate
console.table(quarter.oneStopShop.corrections); // of earlier quarters, by country
```

- **From 1 January 2027, an unpaid invoice counts too.** VAT is due at the end of the service, or on payment
  if that comes first, whatever `vatDueOn` says (directive 2006/112/EC, art. 66, amended by directive (EU)
  2025/516). The library applies it to services that end from that day.
- Amounts are in cents. File a return even for a quarter without sales.
- It needs `euConsumerSales` in your seller profile. See [consumers in the European
  Union](../vat/european-union.md#consumers).

## Watch the EUR 10,000 threshold

Below it, you charge French VAT to consumers of the other member states. Above it, you charge the VAT of their
country. Ask for the whole year, on invoicing, to know where you stand:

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

Add your distance sales of goods, if you have any. The library never changes `euConsumerSales` by itself:
when this returns `true`, change it before you invoice that sale.

## What is left out

| `code` | Why | What to do |
|---|---|---|
| `CURRENCY` | Not in euros | Convert it with the rate the administration accepts, and add it |
| `VAT_NOT_EXPLAINED` | No VAT, and nothing says why. Also a credit note made for an amount and not for lines: Stripe records no VAT on it, or does not say which service it is for | Look at the customer. The VAT may have been forgotten. A credit note can come back in later returns, when its invoice is paid or refunded |
| `FOREIGN_TAX` | Tax of a country you do not declare here, or a tax rate without a country | Check `euConsumerSales` and the tax rate |
| `UNKNOWN_TERRITORY` | No VAT, and the address does not say in which country the customer is | Find it, and add the sale |
| `AMOUNTS_DIFFER` | The lines do not add up to the total, for example because of shipping costs | Add it by hand |
| `PAYMENT_NOT_FOUND` | Marked as paid, without a payment that explains it | Find how it was paid |
| `PAYMENT_WITHOUT_INVOICE` | A payment or a refund without an invoice, or whose invoice is older than `lookbackDays`. Also a direct debit that has not succeeded yet | Add its VAT by hand, or raise `lookbackDays` |
| `REFUND_WITHOUT_CREDIT_NOTE` | VAT is due on invoicing or at the end of the service: only a credit note takes it back | Make the credit note |
| `REFUND_PENDING` | The refund has not succeeded yet | Run this return again later, or take it back in the next one |
| `REFUND_FAILED` | A refund of an earlier period failed in this one | Add back the VAT that you had taken back |

Some amounts are **never seen, and not listed**:

- your purchases: the VAT you deduct, and the VAT you owe on services bought abroad;
- disputes, and direct debits taken back by the bank;
- the VAT of an unpaid invoice that you recover, when you pay on invoicing;
- the European declaration of services (*déclaration européenne de services*), due each month for sales to
  businesses of other member states.

The library adds up the VAT that was **charged**. It does not check that the rate was right.

## Large accounts

Each call reads the invoices made from 400 days before the period until now. Keep `lookbackDays` longer than your
longest service, and than the longest time a customer takes to pay. A shorter value is faster: a payment whose invoice
is older is then listed in `issues`.

A few requests run at the same time, to leave room for those of your application.

## Without Stripe

The calculation is a pure function. Give it your own sales and payments, in cents:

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

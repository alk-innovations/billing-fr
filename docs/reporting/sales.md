---
title: Reporting sales
description: Report sales to consumers and customers abroad, one by one or in daily totals.
---

# Reporting sales

Sales without an electronic invoice are reported to the administration. `billing.invoices.submit` does
it: it follows the [route](../invoicing/routing.md), and answers `reported` when only amounts were sent.

This page explains what happens, and how to do it without the entry point.

## Two ways

| Sale | What is reported |
|---|---|
| To a business abroad | The invoice itself (`invoice_data`), through the platform. The customer does not get it from there. |
| To a consumer, or a body without economic activity | Amounts by day, category and VAT rate (`daily_totals`) |

Daily totals hold **nothing about the customer**.

| Category | Sales |
|---|---|
| `TPS1` | Services with French VAT |
| `TNT1` | Services without French VAT |

## One by one, or in totals

The administration wants totals by day. A platform can add them up itself: SUPER PDP does. So the library
hands over each sale with a stable identifier, and a sale handed over twice counts once.

```ts
import type { ElectronicInvoice } from '@alk-innovations/stripe-france/invoicing';
import { toReportedTransaction } from '@alk-innovations/stripe-france/reporting';

export async function report(invoice: ElectronicInvoice) {
  const transaction = toReportedTransaction(invoice, 'TPS1');
  await provider.reportTransactions([transaction]);
}
```

For a platform that expects totals, or to compare with your accounts:

```ts
import { totalTransactionsByDay } from '@alk-innovations/stripe-france/reporting';

export async function totals(from: string, to: string) {
  return totalTransactionsByDay(await transactions.between(from, to));
}
```

Store the transactions you report: the library does not.

## Credit notes

A credit note is reported on its own date, with negative amounts.

## Corrections

A sale reported by mistake is cancelled by its opposite. Then report the right one. Each record needs its
own identifier.

```ts
import { type ReportedTransaction, reverseRecord } from '@alk-innovations/stripe-france/reporting';

export async function replace(wrong: ReportedTransaction, right: ReportedTransaction) {
  await provider.reportTransactions([
    reverseRecord(wrong, `${wrong.id}:cancelled`),
    { ...right, id: `${right.id}:corrected` },
  ]);
}
```

If you send totals yourself, a correction replaces the whole period: send every sale of the period again.

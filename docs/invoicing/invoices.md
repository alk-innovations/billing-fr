---
title: Invoices and credit notes
description: Turn a Stripe document into an electronic invoice, and understand what is checked.
---

# Invoices and credit notes

The electronic invoice is made from the finalized Stripe document. Stripe stays the source: same number,
same dates, same totals to the cent.

## Prepare

`prepare` reads the document, looks the customer up in the directory, routes the sale and checks
everything. It writes nothing.

```ts
export async function look(stripeId: string) {
  const prepared = await billing.invoices.prepare(stripeId, {
    decision,
  });

  switch (prepared.status) {
    case 'ready':
      return prepared.invoice.number;
    case 'invalid':
      for (const { path, code, message, remediation } of prepared.issues) {
        console.warn(path, code, message, remediation);
      }
      return null;
    case 'undetermined':
      console.warn(prepared.route.message);
      return null;
  }
}
```

It accepts an invoice (`in_…`) or a credit note (`cn_…`).

The `decision` is the one you stored when the sale was made. If Stripe charged another VAT, the invoice
is refused with `VAT_DIFFERS_FROM_DECISION`.

## What Stripe does not know

Pass it in `buyer`. A field you leave out keeps the value found in Stripe.

```ts
export const withDetails = () =>
  billing.invoices.prepare('in_123', {
    decision,
    buyer: {
      siren: '200000008',
      electronicAddress: { scheme: '0225', value: '200000008_COMPTA' },
    },
    paymentMeans: { code: '48', label: 'Carte bancaire' },
    paymentTerms: 'Paiement à réception',
  });
```

The SIREN is read from the tax IDs of the customer: `fr_siren` first, then the French VAT number. In
Checkout and in the customer portal, `tax_id_collection` asks for them.

## What is required

| Subject | Requirement |
|---|---|
| Number | 35 characters at most: letters, digits, `-`, `+`, `_`, `/`. Check the prefix in your Stripe settings. |
| Seller | Name, address, SIREN, VAT number, electronic address |
| Buyer in France | Name, address, SIREN, electronic address |
| Business abroad or overseas | An identifier: VAT number in the Union, SIREN, RIDET or TAHITI number. Elsewhere it is made from the country and the name. |
| Sentences | Late payment penalties, early payment discount, recovery fee of EUR 40 |
| VAT | Category, rate, base and amount, with a reason when none is charged |
| Currency | Euro |

Every problem has a stable `code`, the `path` of the field, and what to do. See the
[full list](../reference/errors.md#invoice-issues).

## Credit notes

A Stripe credit note becomes an electronic credit note that refers to its invoice. Amounts are positive,
as the format requires.

- A credit note must be sent too, the same way as the invoice it corrects.
- A Stripe invoice with a **negative total** also becomes a credit note. Stripe does not know which
  invoice it corrects: pass it in `precedingInvoices`.
- A credit note issued before the payment of the invoice reduces what is due, not the invoice itself.

## Discounts, prorations and rounding

- A discount becomes an allowance on its line.
- A proration is a line like another. A negative one gives a negative quantity, since prices cannot be
  negative.
- Stripe rounds the VAT on the total. When lines do not add up to the cent, the difference is put on a
  line, with the warning `ROUNDING_ADJUSTED`. The totals are always those of Stripe.

## The format

The library writes CII (*Cross Industry Invoice*), with the EN 16931 profile. It is one of the three
formats every French platform must accept.

```ts
import { toCii } from '@alk-innovations/stripe-france/invoicing';

export const xml = toCii(invoice);
```

The samples of the test suite pass the CII schema, the EN 16931 rules and the French rules
(BR-FR) of the FNFE-MPE.

::: warning A valid file is not a sent invoice
An electronic invoice only exists for the administration once an approved platform has taken it.
:::

## Without the entry point

`loadStripeInvoice`, `mapStripeDocument`, `validateInvoice` and `toCii` can be used alone, for example
with another platform or to test your data:

```ts
import { loadStripeInvoice, mapStripeDocument } from '@alk-innovations/stripe-france/invoicing';

export async function check(invoiceId: string) {
  const document = await loadStripeInvoice(stripe, invoiceId);
  return mapStripeDocument(document, { seller, scope: 'B2B', taxDecision: decision }).issues;
}
```

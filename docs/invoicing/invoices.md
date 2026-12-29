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
import type { DeterminedTaxDecision } from '@alk-innovations/billing-fr/tax';

export async function look(stripeId: string, decision: DeterminedTaxDecision) {
  const prepared = await billing.invoices.prepare(stripeId, { decision });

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
is refused with `VAT_DIFFERS_FROM_DECISION`, also when it charged none.

### Invoices older than your decisions

For an invoice made before you stored decisions, decide from what is printed on it. The customer of today
may have moved since.

```ts
import { toTaxCustomer } from '@alk-innovations/billing-fr/stripe';

export async function decideForPastInvoice(invoiceId: string, customerId: string) {
  const invoice = await stripe.invoices.retrieve(invoiceId);
  const taxIds = invoice.customer_tax_ids ?? [];
  const printed = {
    id: customerId,
    address: invoice.customer_address,
    tax_ids: { data: taxIds.flatMap(({ type, value }) => (value ? { type, value } : [])) },
  };
  return billing.tax.resolve({
    customer: toTaxCustomer(printed, await facts.of(customerId)),
    serviceType: 'saas',
    transactionDate: new Date((invoice.status_transitions.finalized_at ?? 0) * 1000),
  });
}
```

## What Stripe does not know

Pass it in `buyer`. A field you leave out keeps the value found in Stripe.

```ts
import type { DeterminedTaxDecision } from '@alk-innovations/billing-fr/tax';

export const withDetails = (decision: DeterminedTaxDecision) =>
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
import { toCii } from '@alk-innovations/billing-fr/invoicing';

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
import { loadStripeInvoice, mapStripeDocument, toCii } from '@alk-innovations/billing-fr/invoicing';
import { routeSale } from '@alk-innovations/billing-fr/reporting';
import type { DeterminedTaxDecision } from '@alk-innovations/billing-fr/tax';

export async function convert(invoiceId: string, decision: DeterminedTaxDecision) {
  const document = await loadStripeInvoice(stripe, invoiceId);
  const route = routeSale({
    decision,
    seller: { companySize: 'small', vatDueOn: 'receipt' },
    directory: 'reachable',
  });
  if (route.status !== 'determined') return null;

  const options = { seller, scope: route.scope, taxDecision: decision };
  const siren = mapStripeDocument(document, options).invoice?.buyer.siren;
  const mapping = mapStripeDocument(document, {
    ...options,
    buyer: { electronicAddress: siren ? { scheme: '0225', value: siren } : null },
  });
  return mapping.status === 'valid' ? toCii(mapping.invoice) : mapping.issues;
}
```

- `scope` comes from the [route](./routing.md) of the sale. A wrong one is not detected.
- The electronic address comes from the directory of your platform. `mapStripeDocument` makes no request, so
  it cannot find it. The example takes the SIREN, which is the address of many businesses, not of all.
- The first pass reads the SIREN: `invoice` is there even when something is missing.

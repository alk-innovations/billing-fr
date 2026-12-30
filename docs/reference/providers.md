---
title: Providers and extension points
description: Add a platform, a VAT number service, a database or a tax engine.
---

# Providers and extension points

Everything that talks to the outside is an interface. Pass your own object: there is nothing to
register.

| Interface | Role | Included |
|---|---|---|
| `ElectronicInvoicingProvider` | Sends invoices through a platform | `SuperPdpProvider` |
| `ReportingProvider` | Reports sales and payments | `SuperPdpProvider` |
| `VatNumberValidator` | Checks VAT numbers | `ViesVatNumberValidator` |
| `WebhookInbox` | Stores events | `InMemoryWebhookInbox`, `PostgresWebhookInbox` |
| `SubmissionStore` | Remembers what was sent | `InMemorySubmissionStore`, `PostgresSubmissionStore` |
| `TaxDecider` | Decides the VAT | `TaxResolver` |

The in-memory stores lose everything when the process stops. Use them in tests only.

## Add a platform

Implement `ElectronicInvoicingProvider`, and `ReportingProvider` if the platform reports sales.

```ts
import {
  type ElectronicInvoice,
  type ElectronicInvoicingProvider,
  toCii,
} from '@alk-innovations/billing-fr/invoicing';

export abstract class MyPlatform implements ElectronicInvoicingProvider {
  readonly name = 'my-platform';
  readonly environment = 'sandbox';

  async submitInvoice(
    invoice: ElectronicInvoice,
    options: { externalId: string; beforeSending?: () => Promise<void> },
  ) {
    // Right before each request that can deliver the invoice.
    await options.beforeSending?.();
    const { id } = await this.post('/invoices', toCii(invoice), options.externalId);
    return { providerReference: id };
  }

  protected abstract post(path: string, xml: string, externalId: string): Promise<{ id: string }>;
  abstract findInvoice: ElectronicInvoicingProvider['findInvoice'];
  abstract reportInvoicePayment: ElectronicInvoicingProvider['reportInvoicePayment'];
  abstract findInvoicePayment: ElectronicInvoicingProvider['findInvoicePayment'];
  abstract getInvoiceEvents: ElectronicInvoicingProvider['getInvoiceEvents'];
  abstract listInvoiceEvents: ElectronicInvoicingProvider['listInvoiceEvents'];
  abstract lookupCompany: ElectronicInvoicingProvider['lookupCompany'];
}
```

Three rules matter more than the others:

1. **Say when you do not know.** If the connection breaks after the request left, throw
   `SUBMISSION_OUTCOME_UNKNOWN`. Any other error means that the platform certainly did not take the
   invoice: the next call to `submit` may send it.
2. **`findInvoice` must find it.** It is what prevents a duplicate after such a failure. It must skip
   invoices found invalid and never transmitted.
3. **`beforeSending` comes right before the request.** It checks that this worker still owns the
   invoice. If it throws, send nothing.

An invoice with the scope `B2BINT`, for a business abroad, must only be declared to the administration. If your
platform keeps declarations apart, `findInvoice` receives the scope too.

To propose a platform for the library, open a
[provider request](https://github.com/alk-innovations/billing-fr/issues/new/choose).

## Use another tax engine

```ts
import { BillingFR, type TaxDecider } from '@alk-innovations/billing-fr';

const decider: TaxDecider = {
  async resolve(input) {
    return myTaxEngine.decide(input);
  },
};

export const billing = new BillingFR({
  stripe,
  seller: { country: 'FR', vatStatus: 'taxable' },
  tax: { managedBy: 'external', decider },
});
```

It must return a complete `TaxDecision`, `customerType` and `customerTerritory` included: tax rates and
e-invoicing depend on them.

# Electronic invoices and e-reporting

The library is not an approved platform. The seller needs a contract with one. SUPER PDP is the only
adapter, and it is **experimental**: it follows the published API and was never tried with an account.

## Ask first

- Is the seller registered with the platform, with sandbox credentials?
- Company size, for the date the reform applies: `large`, `mid_size`, `small` (up to
  250 people) or `micro`.
- VAT due when payments are received (`receipt`, usual for services) or on invoices (`debit`)?
- The legal sentences of their invoices: legal form, capital, RCS, late payment, early payment.

## Configure

```ts
import { BillingFR } from '@alk-innovations/billing-fr';
import type { InvoiceSeller } from '@alk-innovations/billing-fr/invoicing';
import { PostgresSubmissionStore } from '@alk-innovations/billing-fr/postgres';
import { SuperPdpProvider } from '@alk-innovations/billing-fr/superpdp';

export function createBilling(seller: InvoiceSeller) {
  return new BillingFR({
    stripe,
    seller: { country: 'FR', vatStatus: 'taxable' },
    tax: { managedBy: 'library' }, // 'stripe_tax' if Stripe Tax calculates the VAT
    invoicing: {
      seller,
      companySize: 'small',
      provider: new SuperPdpProvider({ clientId, clientSecret, environment: 'sandbox' }),
      store: new PostgresSubmissionStore({ client: pool }),
    },
  });
}
```

## Send an invoice or a credit note

Only once it is finalized, from a worker. The decision is the one stored when the invoice was made. A
credit note takes the decision of the invoice it corrects.

```ts
import type { DeterminedTaxDecision } from '@alk-innovations/billing-fr/tax';

export async function send(stripeId: string, decision: DeterminedTaxDecision) {
  const prepared = await billing.invoices.prepare(stripeId, { decision });
  if (prepared.status === 'undetermined') {
    return { needsReview: prepared.route.message }; // a person decides
  }
  if (prepared.status === 'invalid') {
    // Fix the data: each issue has a path and a remediation.
    return { needsReview: prepared.issues.map((issue) => `${issue.path}: ${issue.remediation}`) };
  }

  const result = await billing.invoices.submit(prepared);
  switch (result.status) {
    case 'submitted':
      await invoices.save(stripeId, { prepared, providerReference: result.providerReference });
      return { done: true };
    case 'reported': // only the amounts were due
      await invoices.save(stripeId, { prepared });
      return { done: true };
    case 'in_progress': // another worker is sending it: let the webhook run again
      throw new Error('Submission in progress.');
    default: // 'conflict': it was sent with other content
      return { needsReview: result.status };
  }
}
```

- `SUBMISSION_OUTCOME_UNKNOWN`: the network failed after the request left. Call `submit` again with the
  same document. It asks the platform first. Never call the provider directly, never change the number.
- Sent is not accepted. Read the life cycle later, and handle a rejection: correct with a credit note
  and a new invoice, never by changing the invoice in Stripe.
- Not every sale becomes an electronic invoice. `prepared.route.channel` says what is due.

## Report

Consumers and customers abroad are reported to the administration. Payments are reported when VAT is due
on receipts: pass `reportPayment` the `prepared` stored above, never a new one. The application keeps the
records and calls the library on time: periods, deadlines and
corrections are in <https://alk-innovations.github.io/billing-fr/reporting/periods.md>.

Complete application, with its database and its tests:
<https://github.com/alk-innovations/billing-fr/tree/main/examples/app>.

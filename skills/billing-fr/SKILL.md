---
name: billing-fr
description: Integrate @alk-innovations/billing-fr into an application that bills with Stripe. Use when a French SaaS seller needs the right VAT for customers in France, Monaco, Guadeloupe, Martinique, Réunion, French Guiana, Mayotte, New Caledonia, the EU or elsewhere, when replacing or completing Stripe Tax, or when sending Stripe invoices as French electronic invoices (facturation électronique, e-reporting, SUPER PDP).
license: MIT
compatibility: Node.js 22 or later, server side only, with the Stripe SDK 18 to 23.
---

# Integrate Billing FR

The library decides VAT, writes Stripe tax rates and prepares electronic invoices. A mistake here
charges people wrongly, so work in this order and stop where a person must answer.

Full documentation: <https://alk-innovations.github.io/billing-fr/llms.txt>. The types in the
package are the reference: if a name is not exported, it does not exist. Do not invent it.

## Rules that always apply

- A decision has a rate only when `status` is `'determined'`. For `missing_information`,
  `manual_review` and `unsupported`, stop the sale or ask. Never use 0% or 20% instead.
- A missing VAT number does not make a customer a consumer. An association is not always outside VAT.
  Pass what is known, and let the library ask.
- Never use production keys, live customers or live invoices while you integrate. `sk_live_` in the
  environment means stop.
- Never apply a change to existing subscriptions yourself. Produce the plans, and let a person read them.
- One tax system per subscription: `automatic_tax` or tax rates, never both.
- Never log an invoice, a customer or a webhook body.

## 1. Inspect the application

Find and write down, before changing anything:

- Where the Stripe client is created, and the SDK version. Below 18, upgrade first.
- Every place that creates a subscription, a Checkout session, an invoice, a price or a tax rate.
  Search for `subscriptions.create`, `checkout.sessions.create`, `invoiceItems.create`,
  `automatic_tax`, `default_tax_rates`, `tax_behavior`.
- The webhook endpoint, and whether it reads the raw body.
- Where customers are stored: address, legal form, VAT number.
- The database, its migrations, and what runs in the background (queue, cron, worker).

Then choose with the person:

| Goal | Read |
|---|---|
| Right VAT on new and existing subscriptions, or replacing Stripe Tax | Steps 2 to 6 |
| Electronic invoices or e-reporting, with or without Stripe Tax | Steps 2 to 4, then [references/invoicing.md](references/invoicing.md) |

## 2. Ask what only the seller knows

- Established in European France, and charging VAT? Otherwise the library does not apply: stop.
- What is sold: an automated service (`saas`), or work done by people (`professional_service`)? The library
  covers nothing else.
- Consumers in other member states? Then `seller.euConsumerSales` must say where they are taxed.
- Businesses in other member states? Then ask what to do without a valid VAT number
  (`seller.euBusinessWithoutVatNumber`), and during an outage of VIES (`seller.euVatNumberCheckUnavailable`). Both
  stop the sale by default. Accepting a number without a check puts the VAT at the seller's risk: say so.
- Do the prices contain the VAT (`inclusive`) or not (`exclusive`)? Use the answer for new tax rates. Do not pass
  `taxBehavior` to a plan unless it asks for it.

Never guess these answers from the code.

## 3. Install and configure

Use the package manager of the project: `npm install @alk-innovations/billing-fr`. `stripe` must be
installed too. Create one shared instance, next to the Stripe client:

```ts
import { BillingFR } from '@alk-innovations/billing-fr';
import { ViesVatNumberValidator } from '@alk-innovations/billing-fr/tax';

export const billing = new BillingFR({
  stripe,
  seller: { country: 'FR', vatStatus: 'taxable' },
  tax: { managedBy: 'library', vatNumberValidator: new ViesVatNumberValidator() },
});
```

`managedBy` is `'stripe_tax'` when Stripe Tax stays in charge, and `'external'` for another engine.
The library never reads the environment: pass secrets from the configuration of the application.

## 4. Map the customers

`billing.customer` reads the address and the tax IDs of a Stripe customer. The application adds what Stripe does
not know: the type, and the VAT status when it is known. `toTaxCustomer` does the same without a request, for a
customer already retrieved with `expand: ['tax_ids']`.

```ts
import type { CustomerTaxFacts } from '@alk-innovations/billing-fr/stripe';

export async function decideVat(customerId: string, facts: CustomerTaxFacts, date: Date) {
  return billing.tax.resolve({
    customer: await billing.customer(customerId, facts),
    serviceType: 'saas',
    transactionDate: date,
  });
}
```

If the application does not know `facts.type`, add a question to the sign-up or billing form and a column in
the database, with these values. Do not derive it from the name of the customer.

```ts
import type { CustomerType, CustomerVatStatus } from '@alk-innovations/billing-fr/tax';

export const customerTypes: Record<CustomerType, string> = {
  company: 'Company',
  sole_trader: 'Sole trader',
  association: 'Association or other non-profit',
  public_body: 'Public body',
  individual: 'Consumer',
};
export const vatStatuses: Record<CustomerVatStatus, string> = {
  taxable: 'Subject to VAT',
  small_business_exemption: 'Small business exempt from VAT (franchise en base)',
  exempt_activity: 'Economic activity exempt from VAT',
  non_taxable: 'No economic activity',
};
```

When `status` is `missing_information`, `missing` names the fields to ask, such as
`customer.address.postalCode` or `customer.vatStatus`. Show that question to the customer.

Store the decision with the invoice. It explains the VAT later, and a credit note must reuse it.

## 5. New subscriptions

```ts
import { assertOneTaxSystem } from '@alk-innovations/billing-fr/stripe';
import type { DeterminedTaxDecision } from '@alk-innovations/billing-fr/tax';

export async function subscribe(
  customerId: string,
  priceId: string,
  decision: DeterminedTaxDecision,
) {
  const taxRate = await billing.taxRates.ensure(decision, 'exclusive');
  return stripe.subscriptions.create(
    assertOneTaxSystem({
      customer: customerId,
      items: [{ price: priceId }],
      default_tax_rates: [taxRate.id],
    }),
  );
}
```

For Checkout, the rate goes in `subscription_data.default_tax_rates`, and the address must be known
before the session is created: add a form for the country, the postal code and the VAT number if there is none.
Only a session with `ui_mode: 'elements'` can change its rate later. Payment Links accept no tax rate: replace
them with a page that creates a session. `ensure` reuses a rate that exists: never call `taxRates.create`.

An invoice created without a subscription has no rate either: pass `default_tax_rates` to it as well.

## 6. Existing subscriptions

Nothing is migrated: the subscriptions stay, only their tax rate changes. Write a script that prints
plans and changes nothing:

```ts
for await (const plan of billing.subscriptions.planAll(decide)) {
  if (plan.status === 'up_to_date') continue;
  const rate = plan.decision.status === 'determined' ? plan.decision.rate : null;
  console.log(plan.subscriptionId, plan.status, plan.current.percentages, '->', rate);
  for (const { code, remediation } of plan.issues) console.log(' ', code, remediation);
}
```

To leave Stripe Tax, pass `{ replaceStripeTax: true }` as second argument. Give the output to a person.
Only after their agreement, a second script calls `billing.subscriptions.apply(plan)`, first in test
mode. Existing invoices never change.

An address change must not change a subscription silently: on `customer.updated`, plan and notify.

Move a subscription away from Stripe Tax right after a renewal: until the next one, the credit of a downgrade would
get the new rate, even if no VAT was charged.

Stripe Tax calculates again at each renewal. To keep that, handle `invoice.created`: Stripe leaves the renewal
as a draft for about an hour. Ask the seller before turning it on.

```ts
import type { TaxDecision } from '@alk-innovations/billing-fr/tax';

export async function reviewRenewal(invoiceId: string, decision: TaxDecision) {
  const { status, billing_reason: reason } = await stripe.invoices.retrieve(invoiceId);
  // Other drafts belong to whoever made them.
  if (status !== 'draft' || reason !== 'subscription_cycle') return;
  const plan = await billing.draftInvoices.plan(invoiceId, decision);
  // Not moved to Billing FR yet.
  if (plan.current.managedBy === 'stripe_tax') return;
  if (plan.status === 'change') await billing.draftInvoices.apply(plan);
  // Keeps Stripe from issuing an invoice with the wrong VAT. Tell someone.
  if (plan.status === 'blocked') await stripe.invoices.update(invoiceId, { auto_advance: false });
}
```

## 7. Webhooks

Use `billing.webhooks.receive` in the endpoint, with the **raw** body, and `billing.webhooks.process` in
a worker. Never call Stripe or a platform from the endpoint. Setup, PostgreSQL tables and handlers are
in [references/webhooks.md](references/webhooks.md).

## 8. VAT returns

`billing.vatReturn({ start, end, vatDueOn })` adds up the VAT to declare from Stripe. It only reads, and files
nothing. Ask the seller whether they pay VAT on receipt (`'receipt'`, the rule for services) or on invoicing
(`'debit'`). Always show `issues`: these documents are not in the totals. For consumers in other member states, the
same page shows how to watch the EUR 10,000 threshold:
<https://alk-innovations.github.io/billing-fr/reporting/vat-returns.md>.

## 9. Test

Write these tests with invented data, then run the test suite and the typecheck of the project. Ready
examples are in [references/testing.md](references/testing.md).

- A company in Guadeloupe whose address says `FR`: 8.5%.
- A company in Monaco: 20%, no reverse charge.
- An association in another member state without a VAT status: `missing_information`.
- A business in another member state without a valid VAT number: no reverse charge.
- The same webhook delivered twice: processed once.
- A decision that is not determined: no subscription is created.

## 10. Before you finish

- [ ] Typecheck and tests pass.
- [ ] No fallback rate anywhere: search for `?? 0`, `|| 0`, `?? 20` near `rate`.
- [ ] No in-memory store outside of tests.
- [ ] No new secret in the code or in the logs.
- [ ] Only test keys were used, and no subscription was changed without agreement.

Report what you changed, the questions the seller still has to answer, the plans to approve, and that
the configuration must be confirmed by an accountant. SUPER PDP was only tried in its sandbox: say so if you
used it.

---
layout: page
sidebar: false
title: French VAT, electronic invoicing and e-reporting
titleTemplate: Billing FR
description: Open-source TypeScript toolkit that decides French, Monaco, overseas and European VAT, and turns Stripe invoices into the electronic invoices France requires.
---

<div class="landing vp-doc"><div>

<LandingHero />

## The right VAT, wherever the customer is

A customer writes `FR` and the postal code of Pointe-à-Pitre: the rate is 8.5%, not 20%. The library
knows the twelve overseas territories, Monaco, the other member states, and the consumers who pay the
VAT of their own country.

<TerritoryTable />

Answers of the library for a subscription sold on 1 September 2027 by a small company.
[See every case](./guide/supported-scenarios.md).

## Works alone, or with Stripe

The VAT engine needs no account and no Stripe client:

```ts
import { resolveVat } from '@alk-innovations/billing-fr/tax';

export const decision = resolveVat({
  seller: { country: 'FR', vatStatus: 'taxable' },
  customer: { type: 'company', address: { country: 'FR', postalCode: '97110' } },
  serviceType: 'saas',
  transactionDate: new Date(),
});
// status: 'determined', rate: 8.5, ruleId: 'overseas-business', legalReferences: […]
```

With Stripe Billing, subscriptions, payments, invoices and credit notes stay in Stripe. The same decision
corrects a subscription, after you have seen what would change:

```ts
const plan = await billing.subscriptions.plan('sub_123', decision);
if (plan.status === 'change') await billing.subscriptions.apply(plan);
```

And it turns a Stripe invoice into an electronic invoice, sent once through SUPER PDP, even if the
connection breaks:

```ts
if (decision.status === 'determined') {
  const prepared = await billing.invoices.prepare('in_123', { decision });
  if (prepared.status === 'ready') await billing.invoices.submit(prepared);
}
```

[Start with the quickstart](./guide/quickstart.md), or
[give the documentation to your coding agent](./ai-integration/index.md).

## What to know before you choose it

- **Version 0.x.** The VAT rules are tested against official texts. The connection to the SUPER PDP
  platform follows its published API, and was never tried with an account.
- **For sellers in mainland France or Corsica** who charge VAT and sell software or services. Others get an
  explicit refusal.
- **Not an approved platform.** You need a contract with one to send electronic invoices.
- **Not tax advice.** Every decision cites its source, so that your accountant can check it.

[Read all the limitations](./guide/limitations.md).

</div></div>

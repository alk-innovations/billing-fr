<div align="center">
  <img src="docs/public/logo.svg" alt="" width="72" height="72">
  <h1>Billing FR</h1>
  <p><strong>Open-source TypeScript toolkit for French VAT, electronic invoicing and e-reporting.</strong></p>
  <p>
    <a href="https://github.com/alk-innovations/billing-fr/actions/workflows/ci.yml"><img src="https://github.com/alk-innovations/billing-fr/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
    <a href="https://www.npmjs.com/package/@alk-innovations/billing-fr"><img src="https://img.shields.io/npm/v/@alk-innovations/billing-fr?color=0f5c4a" alt="Version on npm"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-0f5c4a" alt="MIT license"></a>
  </p>
  <p>
    <a href="https://alk-innovations.github.io/billing-fr/">Documentation</a> ·
    <a href="https://alk-innovations.github.io/billing-fr/guide/quickstart">Quickstart</a> ·
    <a href="https://alk-innovations.github.io/billing-fr/ai-integration/">AI agents</a> ·
    <a href="README.fr.md">Français</a>
  </p>
</div>

Billing FR adds French rules to the billing you already have. It:

- **decides the VAT** of a sale in France, Monaco, the overseas territories, the European Union and beyond,
  and cites the official source;
- **turns Stripe invoices into French electronic invoices**, checks them, and sends each one once;
- **says what to report** to the tax administration, and when.

It [replaces Stripe Tax](https://alk-innovations.github.io/billing-fr/stripe/migration) for sales in France and in
the European Union. Stripe Tax charges no VAT to customers in Monaco or in the French overseas territories, even
where it is due, and Stripe does not send the electronic invoices that France requires. Your Stripe
subscriptions stay as they are. The VAT engine also works without Stripe.

> [!NOTE]
> Independent project, maintained by the community. Not affiliated with, endorsed by, or maintained by
> Stripe or the French tax administration.

## Install

```sh
npm install @alk-innovations/billing-fr
```

## Decide the VAT of a sale

Without Stripe, an account or a database:

```ts run
import { resolveVat } from '@alk-innovations/billing-fr/tax';

const decision = resolveVat({
  seller: { country: 'FR', vatStatus: 'taxable' },
  customer: { type: 'company', address: { country: 'FR', postalCode: '97110' } }, // Pointe-à-Pitre
  serviceType: 'saas',
  transactionDate: '2026-12-29',
});

if (decision.status === 'determined') {
  console.log(decision.rate, decision.ruleId);
  // 8.5 overseas-business
}
```

`resolveVat` is a pure function: it makes no request. When a fact is missing, it says which one. It never
falls back to 0% or 20%.

## With Stripe

`npm install stripe`, then correct the VAT of a subscription you already have:

```ts
import { StripeAdapter } from '@alk-innovations/billing-fr/stripe';
import { resolveVat } from '@alk-innovations/billing-fr/tax';

const adapter = new StripeAdapter({ stripe });

const decision = resolveVat({
  seller: { country: 'FR', vatStatus: 'taxable' },
  customer: await adapter.customer('cus_123', { type: 'company' }), // reads the address and VAT number
  serviceType: 'saas',
  transactionDate: new Date(),
});

const plan = await adapter.subscriptions.plan('sub_123', decision); // reads, changes nothing
if (plan.status === 'change') await adapter.subscriptions.apply(plan);
```

## With SUPER PDP

The same decision turns a Stripe invoice into an electronic invoice, sent through an approved platform:

```ts
import { BillingFR } from '@alk-innovations/billing-fr';
import { SuperPdpProvider } from '@alk-innovations/billing-fr/superpdp';

const billing = new BillingFR({
  stripe,
  seller: { country: 'FR', vatStatus: 'taxable' },
  tax: { managedBy: 'library' },
  invoicing: {
    seller, // what your invoices say about you
    companySize: 'small',
    provider: new SuperPdpProvider({ clientId, clientSecret, environment: 'sandbox' }),
    store, // remembers what was sent, for example in PostgreSQL
  },
});

if (decision.status === 'determined') {
  const prepared = await billing.invoices.prepare('in_123', { decision }); // maps and checks
  if (prepared.status === 'ready') await billing.invoices.submit(prepared); // sends it once
}
```

[Configure each part](https://alk-innovations.github.io/billing-fr/stripe/configuration), or use only the one
you need.

## What it does

| Part | Import | Does |
|---|---|---|
| VAT | `/tax` | Decides the treatment, the rate and the invoice wording, with official sources |
| Stripe | `/stripe` | Reuses tax rates, reviews subscriptions before changing them |
| Invoices | `/invoicing` | Turns Stripe invoices and credit notes into checked CII files, and sends each one once |
| Reporting | `/reporting` | Says what must be sent to the tax administration, and when. Adds up your VAT returns |
| Webhooks | `/webhooks` | Checks, stores and processes events, in order or not, once |
| Stores | `/postgres` | Keeps webhooks and submissions in PostgreSQL |
| Platform | `/superpdp` | Connects to SUPER PDP. Tried in its sandbox, not in production yet |

```mermaid
flowchart LR
  Stripe -- signed webhooks --> Inbox
  subgraph app [Your application]
    Inbox[Webhook inbox] --> Worker[Your worker]
    Worker --> VAT[VAT decision]
    Worker --> Invoice[Checked invoice]
  end
  VAT -- tax rates --> Stripe
  Invoice -- once each --> Platform[Approved platform]
  Platform --> Customer
  Platform --> Administration[Tax administration]
```

## Coverage

| Customer in | Business | Consumer |
|---|---|---|
| European France, Monaco | 20% | 20% |
| Guadeloupe, Martinique, Réunion | 8.5% | 8.5% |
| French Guiana, Mayotte | No VAT | No VAT |
| Saint-Barthélemy, Saint-Martin, Saint-Pierre-et-Miquelon, French Polynesia, Wallis and Futuna, New Caledonia, Southern Lands | No French VAT | No French VAT |
| Another EU member state | Reverse charge | VAT of France or of their country |
| Outside the EU | No French VAT | No French VAT |

Customers can be companies, sole traders, associations and other non-profits, public bodies, consumers,
and businesses that do not charge VAT. An association is never assumed to be a consumer.
[See every case](https://alk-innovations.github.io/billing-fr/guide/supported-scenarios).

### When it asks for a person

Some answers are not a rate, and `status` says so:

| `status` | When |
|---|---|
| `missing_information` | The address is incomplete, a VAT number was not checked, or nobody said if an association charges VAT |
| `manual_review` | The VAT number comes from another country than the address, evidence of location disagrees, or a regional rate of the Union may apply |
| `unsupported` | Another kind of seller, goods, or a sale with a reduced rate |

Three kinds of sales also need a person before they are reported, because no official text settles them:
businesses in Monaco, public bodies, and consumers taxed in another member state.

## Requirements

| | Supported |
|---|---|
| Node.js | 22, 24, 26 |
| Stripe SDK | 18 to 23, only for the Stripe part |
| Modules | ESM and CommonJS |
| TypeScript | Types included, no `any` in the public API |
| Frameworks | Any. [Examples](examples/webhooks) for Node.js, Express, Fastify, NestJS and Next.js |
| Runtime dependencies | None. `stripe` is an optional peer dependency |

## Limits

- **Sellers in European France** (the Hexagon and Corsica) who charge VAT, for software and services. Others get an explicit
  refusal.
- **Version 0.x**: the API may change between minor versions.
- **Not an approved platform** (*plateforme agréée*). You need a contract with one to send invoices.
- **Nothing was sent in production yet.** VAT, invoices and SUPER PDP are tested in the real sandboxes of Stripe
  and SUPER PDP, with invented customers.
- **VAT returns are added up, not filed**, and only for your sales.
- Electronic invoices in euros only.

[Read all the limitations](https://alk-innovations.github.io/billing-fr/guide/limitations).

This library is not tax advice. Every decision cites its source: have your accountant confirm your
configuration.

## Contributing

[Report a wrong tax decision](https://github.com/alk-innovations/billing-fr/issues/new?template=tax-rule.yml),
with an official source, or read the [contribution guide](CONTRIBUTING.md). Report vulnerabilities
[privately](SECURITY.md).

Maintained by [ALK Innovations](https://github.com/alk-innovations). [MIT license](LICENSE).

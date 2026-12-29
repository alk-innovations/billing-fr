<div align="center">
  <img src="docs/public/logo.svg" alt="" width="72" height="72">
  <h1>stripe-france</h1>
  <p><strong>French VAT and electronic invoicing for Stripe Billing.</strong></p>
  <p>
    <a href="https://github.com/alk-innovations/stripe-france/actions/workflows/ci.yml"><img src="https://github.com/alk-innovations/stripe-france/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-0f5c4a" alt="MIT license"></a>
  </p>
  <p>
    <a href="https://alk-innovations.github.io/stripe-france/">Documentation</a> ·
    <a href="https://alk-innovations.github.io/stripe-france/guide/quickstart">Quickstart</a> ·
    <a href="https://alk-innovations.github.io/stripe-france/ai-integration/">AI agents</a> ·
    <a href="README.fr.md">Français</a>
  </p>
</div>

Stripe Tax does not calculate VAT for customers in Monaco or in the French overseas territories, and
Stripe does not send the electronic invoices that France requires. This TypeScript library does both,
next to the Stripe subscriptions you already have.

> [!NOTE]
> Independent project, maintained by the community. Not affiliated with, endorsed by, or maintained by
> Stripe or the French tax administration.

## Install

```sh
npm install @alk-innovations/stripe-france stripe
```

The first version is being prepared and is **not on npm yet**.

## Decide the VAT of a sale

```ts run
import { resolveTax } from '@alk-innovations/stripe-france/tax';

const decision = resolveTax({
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

`resolveTax` is a pure function: no account, no request. When a fact is missing, it says which one.
It never falls back to 0% or 20%.

With Stripe, the same decision corrects a subscription, then becomes an electronic invoice:

```ts
const plan = await billing.subscriptions.plan('sub_123', decision); // reads, changes nothing
if (plan.status === 'change') await billing.subscriptions.apply(plan);

const prepared = await billing.invoices.prepare('in_123', { decision }); // maps and checks
if (prepared.status === 'ready') await billing.invoices.submit(prepared); // sends it once
```

`billing` is [configured once](https://alk-innovations.github.io/stripe-france/stripe/configuration).
You can also use each part alone.

## What it does

| Part | Import | Does |
|---|---|---|
| VAT | `/tax` | Decides the treatment, the rate and the invoice wording, with official sources |
| Stripe | `/stripe` | Reuses tax rates, reviews subscriptions before changing them |
| Invoices | `/invoicing` | Turns Stripe invoices and credit notes into checked CII files, and sends each one once |
| Reporting | `/reporting` | Says what must be sent to the tax administration, and when |
| Webhooks | `/webhooks` | Checks, stores and processes events, in order or not, once |
| Stores | `/postgres` | Keeps webhooks and submissions in PostgreSQL |
| Platform | `/superpdp` | Connects to SUPER PDP. **Experimental**: never tried with an account |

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
| Metropolitan France, Corsica, Monaco | 20% | 20% |
| Guadeloupe, Martinique, Réunion | 8.5% | 8.5% |
| French Guiana, Mayotte | No VAT | No VAT |
| Saint-Barthélemy, Saint-Martin, Saint-Pierre-et-Miquelon, French Polynesia, Wallis and Futuna, New Caledonia, Southern Lands | No French VAT | No French VAT |
| Another EU member state | Reverse charge | VAT of France or of their country |
| Outside the EU | No French VAT | No French VAT |

Customers can be companies, sole traders, associations and other non-profits, public bodies, consumers,
and businesses that do not charge VAT. An association is never assumed to be a consumer.
[See every case](https://alk-innovations.github.io/stripe-france/guide/supported-scenarios).

## Requirements

| | Supported |
|---|---|
| Node.js | 22, 24, 26 |
| Stripe SDK | 18 to 23 |
| Modules | ESM and CommonJS |
| TypeScript | Types included, no `any` in the public API |
| Frameworks | Any. [Examples](examples/webhooks) for Node.js, Express, Fastify, NestJS and Next.js |
| Runtime dependencies | None. `stripe` is a peer dependency |

## Limits

- **Sellers in metropolitan France** who charge VAT, for software and services. Others get an explicit
  refusal.
- **Version 0.x**: the API may change between minor versions.
- **Not an approved platform** (*plateforme agréée*). You need a contract with one to send invoices.
- **Never tried with a real account**, neither Stripe nor SUPER PDP. Requests are tested against their
  published specifications.
- Electronic invoices in euros only.

[Read all the limitations](https://alk-innovations.github.io/stripe-france/guide/limitations).

This library is not tax advice. Every decision cites its source: have your accountant confirm your
configuration.

## Contributing

[Report a wrong tax decision](https://github.com/alk-innovations/stripe-france/issues/new?template=tax-rule.yml),
with an official source, or read the [contribution guide](CONTRIBUTING.md). Report vulnerabilities
[privately](SECURITY.md).

Maintained by [ALK Innovations](https://github.com/alk-innovations). [MIT license](LICENSE).

# AGENTS.md

For agents that change this repository. To integrate the library in an application, read
[`docs/ai-integration/index.md`](docs/ai-integration/index.md) instead.

Billing FR adds French VAT, electronic invoicing and e-reporting to existing billing, first of all Stripe
Billing. One npm package, several entry points, no runtime dependency. A wrong answer costs users money and
tax penalties: being right comes before being complete.

Priorities: first the VAT engine and its Stripe adapters, then electronic invoicing with SUPER PDP. Out of
scope: managing subscriptions or payments in place of Stripe, other platforms, connectors to other billing
or banking services, a hosted service, a second package.

## Map

| Path | Holds |
|---|---|
| `src/core` | Errors, amounts, dates, hashing. Internal, imports nothing else |
| `src/tax` | VAT decisions. Pure. Rules are data in `src/tax/rules` |
| `src/stripe` | Tax rates, subscriptions, customers |
| `src/invoicing` | Stripe document → invoice → checks → CII → submission |
| `src/reporting` | Routing, periods, totals. Pure |
| `src/webhooks`, `src/postgres` | Webhook inbox, durable stores |
| `src/providers/superpdp` | Adapter of one platform |
| `src/billing-fr.ts` | `BillingFR`, which connects the parts |
| `examples` | Tested, and included in the documentation |
| `docs` | Site, in English and in `docs/fr` |
| `skills/billing-fr` | Skill for the agents of our users, shipped in the package |
| `decisions` | Why things are the way they are. Read the one that covers what you change |

## Commands

Node.js 24, pnpm.

```sh
pnpm install
pnpm test               # unit, integration, contracts, examples. No network
pnpm vitest run tests/unit/tax   # only what you change
pnpm typecheck && pnpm lint      # pnpm format fixes most findings
pnpm build && pnpm test:package  # installs the packed package with npm and pnpm
pnpm build && pnpm test:docs     # compiles and runs the examples of the documentation
pnpm docs:build                  # builds the site and checks its links
DATABASE_URL=… pnpm test:postgres        # disposable database
STRIPE_MOCK_URL=… pnpm test:stripe-mock  # local stripe-mock
STRIPE_SECRET_KEY=… pnpm test:sandbox    # bills invented customers in a Stripe sandbox. Test key only
SUPERPDP_CLIENT_ID=… SUPERPDP_CLIENT_SECRET=… SUPERPDP_BUYER_ADDRESS=… pnpm test:sandbox  # same for SUPER PDP
```

## Rules

- `src/tax` works without Stripe and imports only `src/core`. `src/reporting` never imports `src/stripe`.
  Both never read the clock, and make no request except in the VIES adapter. `tests/unit/architecture.test.ts`
  checks the imports.
- Nothing reads the environment, logs, or does work when imported.
- Amounts are integers in the smallest unit of the currency. Use `src/core/money.ts`, never floats.
- An unknown is a value (`missing_information`, `manual_review`, `unsupported`), not a default rate.
- Errors are `BillingFRError` with a stable code and a remediation. No customer data, no secret and
  no payload in a message. A new code also goes in `docs/scripts/content.ts`.
- Stripe types are structural (`StripeInvoiceLike`), so that several SDK versions work.
- Sending twice is worse than not sending: never retry a submission whose outcome is unknown.
- Writes to Stripe or to a platform are explicit calls, with a read-only step before.
- Public API: named exports, no `any`, TSDoc with an example, a type test in `tests/types`.
- Test data is invented. No real SIREN, customer, invoice or key.
- Everything is in English, except `docs/fr`, `README.fr.md` and the sentences printed on invoices.
- Say "European France" and "France européenne", in names too. Older words put the overseas
  territories second, and a test refuses them.

## Change a tax rule

Follow [the procedure](docs/project/tax-rules.md#change-a-rule). In short: official source that you have
read, end the old rule and add a new one, tests on both sides of the date, new `TAX_RULES_VERSION`.
Never change what the library answers for a past date without saying so. If you cannot read the source,
stop and say so.

## Documentation

- Change the page in `docs` and its translation in `docs/fr` together. Code blocks must be identical,
  and `pnpm test:docs` checks it.
- A block marked `ts run` is executed, and its comments must be what it prints.
- Tables of rules, errors and rates are generated from the code by `docs/scripts/generate.ts`.
- Never describe something that does not exist, unless it is marked as planned.

## Pull requests and releases

- One topic per pull request. Its title follows Conventional Commits and becomes the commit message:
  `feat(tax): …`, `fix(stripe): …`, `docs: …`.
- Release Please keeps the version and `CHANGELOG.md`: never edit them in another pull request. Merging a
  release pull request publishes to npm: only a maintainer does it. See [RELEASING.md](RELEASING.md).

## Done means

1. Behavior tested, with a regression test for a bug, and the test seen failing first.
2. `pnpm test`, `pnpm typecheck` and `pnpm lint` pass. Also `test:package` for a change of exports, and
   `test:docs` for a change of API or documentation.
3. Documentation in both languages, and the skill if the integration changes.
4. Limits written down in `docs/guide/limitations.md`, not hidden.

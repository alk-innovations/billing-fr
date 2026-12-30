---
title: SUPER PDP
description: Connect SUPER PDP, try the sandbox, and know what is sent.
---

# SUPER PDP

[SUPER PDP](https://www.superpdp.tech/) is an approved French platform with a public API. The project
has no link with it.

::: warning Tried in the sandbox, not in production
Every operation was tried with invented invoices in the sandbox of SUPER PDP. No real invoice was ever sent, and
the API is a beta (version 1.45.0.beta). See [what was checked](#what-is-covered), and try your own cases first.
:::

## Connect

1. Create an account on SUPER PDP. It comes with two made-up **sandbox** companies.
2. Set the **VAT regime** of the company that sells. Without it, SUPER PDP refuses sales and payments to report,
   with `PROVIDER_REQUEST_REJECTED`.
3. Create an application for that company. You get a client identifier and a secret.
4. Pass them to the provider.

::: tip Do you already receive your invoices through another platform?
An account and an application change nothing to that. Do not add a directory line to your real company in SUPER
PDP, unless you want to receive your invoices there.
:::

```ts
import { SuperPdpProvider } from '@alk-innovations/billing-fr/superpdp';

export const superPdp = new SuperPdpProvider({
  clientId: process.env.SUPERPDP_CLIENT_ID ?? '',
  clientSecret: process.env.SUPERPDP_CLIENT_SECRET ?? '',
  environment: 'sandbox',
  onRequest: ({ method, path, status, durationMs }) => {
    console.info(method, path, status, durationMs);
  },
});
```

The sandbox and production have the same address, and only the credentials differ. So the first request
checks that they belong to `environment`, and nothing is sent when they do not. Test invoices of Stripe
are refused in production, and live invoices in the sandbox.

The API only answers from the European Union: choose the region of your servers accordingly.

## Try the sandbox

1. Set `environment: 'sandbox'` and use a Stripe test key.
2. Give your seller the identifiers of the sandbox company your application belongs to: SIREN `000000002`, VAT
   number `FR18000000002`, electronic address `000000002`.
3. Send to the other one. Its electronic address looks like `315143296_XXX`: copy it from SUPER PDP. The platform
   takes its first part for the SIREN of the customer.
4. Finalize an invoice in Stripe, then `prepare` it and `submit` it.
5. Read its events until `issued`. It takes a few seconds.
6. Do the same with a credit note, a business abroad, a consumer and a payment.

```ts
import type { DeterminedTaxDecision } from '@alk-innovations/billing-fr/tax';

export function prepareForSandbox(stripeId: string, decision: DeterminedTaxDecision) {
  return billing.invoices.prepare(stripeId, {
    decision,
    directory: 'reachable', // made-up companies are not in the directory
    buyer: {
      siren: '315143296',
      vatNumber: 'FR15000000001',
      electronicAddress: { scheme: '0225', value: '315143296_XXX' }, // the address of your company
    },
  });
}
```

The numbers of made-up companies have a wrong check digit. In test mode, it is only a warning: `TEST_IDENTIFIER`.

Please [tell us](https://github.com/alk-innovations/billing-fr/issues) what you find, without any
real data.

## What is covered

| Operation | Checked with |
|---|---|
| Invoices and credit notes, at one or several VAT rates | The sandbox, until `issued` |
| Payments of invoices | The sandbox |
| Directory | The sandbox |
| Sales to businesses abroad | The sandbox, until the report was sent. Its content follows the official schema. |
| Sales and payments of consumers | The sandbox accepted them |
| What a customer answers, rejections, answers of the administration | The published API description |

`SUPER_PDP_CAPABILITIES` holds the same information for your code.

## Sales to businesses abroad

The law asks you to **declare** these sales, not to deliver them. So `submit` sends the data of the invoice to
SUPER PDP, for the administration only. Your customer needs no electronic address, and gets the PDF as before.

- The reference starts with `b2bint:`.
- SUPER PDP sends the report at the end of each period. Until then, `getInvoiceEvents` returns nothing.
- `listInvoiceEvents` never returns these sales. Ask for the events of each one, once its period is over.
- `invalid` means that the administration rejected the report. [Correct the sale and send it
  again](./submission.md#correct-an-invalid-invoice): the library deletes the rejected one first.

## Failures

| Failure | What happens |
|---|---|
| Expired token | A new one is requested, once |
| Wrong credentials | `PROVIDER_AUTHENTICATION_FAILED` |
| Too many requests | The wait time given by the platform is respected, then `PROVIDER_RATE_LIMITED` |
| Temporary failure of a read | Tried again, 3 times by default, with a growing random delay |
| Temporary failure while sending an invoice | **Not repeated**: `SUBMISSION_OUTCOME_UNKNOWN` |
| Refused by the API | `PROVIDER_REQUEST_REJECTED` |

Error messages never quote the invoice. To see the explanations of SUPER PDP, set
`includeProviderMessages: true`: they are added as the `cause` of the error, and may hold customer data.

## Data sent

| Operation | What is sent |
|---|---|
| `submitInvoice` | The whole invoice: names, addresses, identifiers, lines and amounts |
| `submitInvoice`, to a business abroad | Same, without the name and the address of the customer: its country, and its VAT number, or a code made from its country and its name |
| `lookupCompany` | A SIREN |
| `reportInvoicePayment` | Reference of the invoice, date, amounts by VAT rate, and the reason of a refund |
| `reportTransactions`, `reportPayments` | Stripe identifier, date and amounts by VAT rate. Nothing about the customer. |

The library does not log any of it.

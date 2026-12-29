---
title: SUPER PDP
description: Connect SUPER PDP, try the sandbox, and know what is sent.
---

# SUPER PDP

[SUPER PDP](https://www.superpdp.tech/) is an approved French platform with a public API. The project
has no link with it.

::: warning Experimental
The adapter follows the published API description (version 1.45.0.beta). It was **never used with an
account**, not even in the sandbox. The only thing checked with SUPER PDP itself is the format of the
invoices, with its public validator. Try your own cases before production.
:::

## Connect

1. Create an account on SUPER PDP, and a **sandbox** company.
2. Create an application for that company. You get a client identifier and a secret.
3. Pass them to the provider.

```ts
import { SuperPdpProvider } from '@alk-innovations/stripe-france/superpdp';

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
2. Give your seller and your customers identifiers of sandbox companies. Their SIREN may have a wrong
   check digit: in test mode it is only a warning, `TEST_IDENTIFIER`.
3. Finalize an invoice in Stripe, then `prepare` it and `submit` it.
4. Read its events until `deposited`.
5. Do the same with a credit note, a business abroad, a consumer and a payment.

Please [tell us](https://github.com/alk-innovations/stripe-france/issues) what you find, without any
real data.

## What is covered

| Operation | Checked with |
|---|---|
| Format of invoices and credit notes | The public validator of SUPER PDP |
| Submission, events, directory | The published API description |
| Payments, daily sales and payments | The published API description |

`SUPER_PDP_CAPABILITIES` holds the same information for your code.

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
| `lookupCompany` | A SIREN |
| `reportInvoicePayment` | Reference of the invoice, date, amounts by VAT rate, and the reason of a refund |
| `reportTransactions`, `reportPayments` | Stripe identifier, date and amounts by VAT rate. Nothing about the customer. |

The library does not log any of it.

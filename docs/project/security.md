---
title: Security and privacy
description: Where your data goes, what the library never does, and how to report a vulnerability.
---

# Security and privacy

## Report a vulnerability

Do not open a public issue. Use
[private vulnerability reporting](https://github.com/alk-innovations/stripe-france/security/advisories/new)
on GitHub.

## What the library does

- It never logs. Hooks such as `onFailure` and `onRequest` let you do it, without customer data.
- Its error messages hold no customer data and no secret. Codes and identifiers only.
- It has no telemetry, and makes no request you did not ask for.
- It never reads the environment. Your code passes the secrets.
- Every request has a time limit.
- Test and live data are kept apart: a test invoice cannot reach the production platform, and the
  opposite is refused too.

## What you must do

- Keep the secrets of Stripe and of the platform out of the code, and use a different webhook secret for
  each environment.
- Do not log `cause`, nor the invoice, nor `message` of an event: they may hold customer data.
- Escape `message` of an invoice event before you show it: the customer may have written it.
- Restrict the access to the tables. They hold Stripe identifiers.

## Personal data

| Data | Where it goes | Kept by the library |
|---|---|---|
| Name, address and identifiers of business customers | The platform, in the invoice | No |
| VAT number | VIES | No. The decision you store only says "valid" or "invalid" |
| Territory and status of the customer | The decision you store | No |
| Data of consumers | Nowhere: only amounts are reported | No |

An invoice to a sole trader holds personal data. Name the platform in your register of processing
activities, and check your contract with it. These measures alone do not make you compliant with the
GDPR.

## Supply chain

- The package has no runtime dependency.
- Releases are built and published by GitHub Actions, without a stored token, with a provenance
  statement. Check it with `npm audit signatures`.

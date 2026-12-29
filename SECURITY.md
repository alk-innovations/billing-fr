# Security policy

## Report a vulnerability

Use [private vulnerability reporting](https://github.com/alk-innovations/stripe-france/security/advisories/new).
Do not open a public issue.

Tell us which version is affected, how to reproduce the problem and what an attacker could do. Use
made-up data: never send a real invoice, customer or credential.

This project is maintained by a small team, without a guaranteed response time. We aim to answer
within a week, and to publish a fix and an advisory before the details are public.

## Supported versions

Before 1.0, only the latest version gets security fixes.

## In scope

- Accepting a forged webhook, or a test event in production.
- Leaking credentials, invoices or customer data through an error, a log or a request.
- Sending a document twice, or to the wrong environment.
- Injecting content in generated XML or SQL.

A wrong tax decision is not a vulnerability: open a
[tax rule correction](https://github.com/alk-innovations/stripe-france/issues/new?template=tax-rule.yml).

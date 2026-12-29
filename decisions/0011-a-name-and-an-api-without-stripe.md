# 0011. A name and an API that do not depend on Stripe

Date: 2026-12-29. Status: accepted.

## Context

The project started as `stripe-france`. The VAT engine and the reporting rules never needed Stripe, and
[Stripe's terms on its marks](https://stripe.com/legal/marks) limit the use of "Stripe" in the names of
other products. Nothing was published under the first name.

## Decision

- The project is **Billing FR**, the repository `billing-fr`, the package `@alk-innovations/billing-fr`.
- Names that belong to no provider carry none: `BillingFR`, `BillingFRError`, `resolveVat`. Names that belong
  to one say so: `StripeAdapter`, `StripeTaxRates`, `loadStripeInvoice`, `SuperPdpProvider`.
- `StripeAdapter`, in `/stripe`, is the Stripe side of the VAT for those who do not want the facade. The
  facade uses it.
- `stripe` is an optional peer dependency. A test installs the package without it and uses `/tax`.
- There is no interface for other billing systems. Stripe is the only one supported, and an interface with one
  implementation would guess at the needs of the second. `resolveVat` and `mapStripeDocument` already meet on
  plain types: `TaxCustomer` and `ElectronicInvoice`.

## Consequences

- `BillingFR` still takes a Stripe client. A second billing system would add its own adapter and entry point.
- What the library writes in Stripe and PostgreSQL starts with `billing_fr` or `billing-fr`.

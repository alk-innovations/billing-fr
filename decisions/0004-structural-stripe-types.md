# 0004. Structural types instead of the Stripe SDK types

Date: 2026-12-29. Status: accepted.

## Context

Applications use many versions of the Stripe SDK. Its types change with every major version, and
since version 22 its CommonJS declarations no longer expose resource types such as `Stripe.Event`. A
declaration file that mentions them does not compile in a CommonJS project.

## Decision

Public types never import `stripe`. They describe the fields and the methods the library uses, under
names such as `StripeEventLike` and `StripeInvoiceLike`. A real client, event or invoice from Stripe
18 to 23 is assignable to them.

When a function returns something that comes from the SDK, its type is inferred from the client that
was passed. `verifyStripeWebhook` returns the `Stripe.Event` of the installed version.

`stripe` stays a peer dependency, to state which versions are supported.

## Consequences

- CI installs the package next to the oldest and the newest supported versions, and compiles real
  calls in ESM and CommonJS.
- Tests can pass small literal objects.
- The types say exactly which fields the library reads, which helps to review what data it uses.

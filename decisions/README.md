# Architecture decisions

Each file records one decision that shapes the library, with its reasons. A decision that no longer
holds is not rewritten: a new one replaces it and links back.

| # | Decision |
|---|---|
| [0001](0001-one-package-with-subpath-exports.md) | One package with subpath exports |
| [0002](0002-build-versus-buy.md) | Build the tax engine and the mapping, reuse the rest |
| [0003](0003-toolchain.md) | Toolchain and its version constraints |
| [0004](0004-structural-stripe-types.md) | Structural types instead of the Stripe SDK types |
| [0005](0005-webhook-inbox-without-payloads.md) | A webhook inbox that stores no payload |
| [0006](0006-tax-rules-as-dated-data.md) | Tax rules as dated data |
| [0007](0007-cii-as-the-only-invoice-format.md) | CII as the only invoice format |
| [0008](0008-submissions-with-an-uncertain-state.md) | Submissions with an uncertain state |
| [0009](0009-reporting-individual-sales.md) | Reporting sales one by one, and routing apart from sending |
| [0010](0010-one-optional-entry-point.md) | One optional entry point over independent parts |
| [0011](0011-a-name-and-an-api-without-stripe.md) | A name and an API that do not depend on Stripe |
| [0012](0012-inclusive-vocabulary.md) | European France, in words and in code |
| [0013](0013-declare-sales-abroad.md) | Declare sales to businesses abroad, do not deliver them |
| [0014](0014-vat-returns-from-stripe.md) | Add up VAT returns from Stripe, on demand |

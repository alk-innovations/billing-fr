# Changelog

## [0.4.0](https://github.com/alk-innovations/billing-fr/compare/v0.3.0...v0.4.0) (2026-12-31)

### Features

* **tax:** let a seller accept a VAT number during an outage of VIES, with `seller.euVatNumberCheckUnavailable: 'reverse_charge'`. The default stays `ask`: without the option, no rate and no treatment changes. The decision then has the notice `VAT_NUMBER_NOT_CONFIRMED`. If the number turns out to be wrong, the seller may owe the VAT (Regulation (EU) No 282/2011, article 18) ([#22](https://github.com/alk-innovations/billing-fr/issues/22)) ([2c49784](https://github.com/alk-innovations/billing-fr/commit/2c49784)), ([#25](https://github.com/alk-innovations/billing-fr/issues/25)) ([39902ac](https://github.com/alk-innovations/billing-fr/commit/39902ac))
* **tax:** tell an outage of VIES from a check that nobody made (`not_checked`) and from a refusal of the requests of the seller (`request_refused`). These two are never accepted, nor is an answer that could not be understood ([#22](https://github.com/alk-innovations/billing-fr/issues/22)) ([2c49784](https://github.com/alk-innovations/billing-fr/commit/2c49784)), ([#25](https://github.com/alk-innovations/billing-fr/issues/25)) ([39902ac](https://github.com/alk-innovations/billing-fr/commit/39902ac))
* **tax:** say in the `evidence` of a decision why a European VAT number was not checked ([#25](https://github.com/alk-innovations/billing-fr/issues/25)) ([39902ac](https://github.com/alk-innovations/billing-fr/commit/39902ac))

### Fixes

* **stripe:** change the VAT of a paused subscription with `subscriptions.apply`. Stripe refused the change, because the request always had a `proration_behavior` ([#24](https://github.com/alk-innovations/billing-fr/issues/24)) ([99bc4af](https://github.com/alk-innovations/billing-fr/commit/99bc4af))
* **stripe:** a number that Stripe could not check has the reason `not_checked` instead of `service_unavailable`, because Stripe never asks again ([#25](https://github.com/alk-innovations/billing-fr/issues/25)) ([39902ac](https://github.com/alk-innovations/billing-fr/commit/39902ac))
* **tax:** ask the validator again when the validation given to `TaxResolver` is `unavailable` ([#22](https://github.com/alk-innovations/billing-fr/issues/22)) ([2c49784](https://github.com/alk-innovations/billing-fr/commit/2c49784))
* **invoicing:** accept invoices with lines of a few cents, whose VAT rounds to nothing. Some were refused ([#26](https://github.com/alk-innovations/billing-fr/issues/26)) ([748f1e4](https://github.com/alk-innovations/billing-fr/commit/748f1e4))

### Tax rules

No rate and no treatment changes.

## [0.3.0](https://github.com/alk-innovations/billing-fr/compare/v0.2.0...v0.3.0) (2026-12-30)

### Features

* **reporting:** add up the amounts of the French VAT return and of the One Stop Shop from Stripe, with `billing.vatReturn`. What cannot be explained is listed, never guessed. This was the last part of Stripe Tax without a replacement ([#18](https://github.com/alk-innovations/billing-fr/issues/18)) ([42b028f](https://github.com/alk-innovations/billing-fr/commit/42b028f))

### Fixes

* **invoicing:** split partial payments to the cent at each VAT rate. Only invoices with several rates and several payments change. Payments that were already reported are recognized, and not sent again ([#19](https://github.com/alk-innovations/billing-fr/issues/19)) ([fc383b2](https://github.com/alk-innovations/billing-fr/commit/fc383b2))
* **invoicing:** count each payment once for an invoice with more than 100 payments. Stripe repeats the last one of a page ([#18](https://github.com/alk-innovations/billing-fr/issues/18)) ([42b028f](https://github.com/alk-innovations/billing-fr/commit/42b028f))

### Tax rules

No rate and no treatment changes. New dates on which VAT is due, for VAT returns only: from 1 January 2027, sales of the One Stop Shop are due at the end of the service, or when they are paid if that comes first (directive 2006/112/EC, article 66, amended by directive (EU) 2025/516).

## [0.2.0](https://github.com/alk-innovations/billing-fr/compare/v0.1.0...v0.2.0) (2026-12-30)

### ⚠ BREAKING CHANGES

* **tax:** names that said `metropolitan` in 0.1.0 now say `european`: option `overseasConsumerRate: 'metropolitan'` → `'european_france'`, territory group `metropolitan_france` → `european_france`, rules `fr-metropolitan` → `fr-european` and `overseas-consumer-metropolitan-rate` → `overseas-consumer-european-rate`. No treatment and no rate changes. What to do: search your code and your stored settings for `metropolitan`, and rename. The old value of the option is refused with an error ([#14](https://github.com/alk-innovations/billing-fr/issues/14)) ([ecfd109](https://github.com/alk-innovations/billing-fr/commit/ecfd109))

### Features

* **stripe:** decide the VAT again before each invoice, to replace Stripe Tax ([#13](https://github.com/alk-innovations/billing-fr/issues/13)) ([b6b7fcb](https://github.com/alk-innovations/billing-fr/commit/b6b7fcb))

### Fixes

* **superpdp:** declare sales to businesses abroad, which SUPER PDP refused as invoices. The adapter was tried in its sandbox for the first time ([#15](https://github.com/alk-innovations/billing-fr/issues/15)) ([cd83d33](https://github.com/alk-innovations/billing-fr/commit/cd83d33))

## 0.1.0 (2026-12-30)

First version. The API may still change: see [stability](https://alk-innovations.github.io/billing-fr/project/roadmap#stability-before-1-0).

### Features

* **tax:** decide the VAT of software and services sold from European France, to businesses and consumers in France, Monaco, the overseas territories, the European Union and elsewhere, with the official sources of each decision ([#2](https://github.com/alk-innovations/billing-fr/issues/2)) ([4bfa9ae](https://github.com/alk-innovations/billing-fr/commit/4bfa9ae))
* **stripe:** reuse tax rates, review the VAT of existing subscriptions before changing it, and leave Stripe Tax ([#3](https://github.com/alk-innovations/billing-fr/issues/3)) ([9fcf4f2](https://github.com/alk-innovations/billing-fr/commit/9fcf4f2))
* **invoicing:** turn Stripe invoices and credit notes into checked CII files, and send each one once ([#4](https://github.com/alk-innovations/billing-fr/issues/4)) ([e8e7a26](https://github.com/alk-innovations/billing-fr/commit/e8e7a26))
* **reporting:** say which sales and payments to report, and when ([#5](https://github.com/alk-innovations/billing-fr/issues/5)) ([ae517da](https://github.com/alk-innovations/billing-fr/commit/ae517da))
* **webhooks, postgres:** receive Stripe events once, in order or not, and keep them in PostgreSQL ([#1](https://github.com/alk-innovations/billing-fr/issues/1)) ([c27f080](https://github.com/alk-innovations/billing-fr/commit/c27f080))
* **superpdp:** connect to the SUPER PDP platform. Experimental: never tried with an account ([#4](https://github.com/alk-innovations/billing-fr/issues/4)) ([e8e7a26](https://github.com/alk-innovations/billing-fr/commit/e8e7a26))

### Tax rules

Rules of 2026-12-29. Each one is listed with its source and its dates in [legal references](https://alk-innovations.github.io/billing-fr/reference/regulatory-sources).

### Documentation

* site in English and French, tested examples, and a skill for coding agents ([#6](https://github.com/alk-innovations/billing-fr/issues/6)) ([d7968a5](https://github.com/alk-innovations/billing-fr/commit/d7968a5))

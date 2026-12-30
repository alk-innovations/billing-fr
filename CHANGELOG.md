# Changelog

## 0.1.0 (2026-12-30)

First version. The API may still change: see [stability](https://alk-innovations.github.io/billing-fr/project/roadmap#stability-before-1-0).

### Features

* **tax:** decide the VAT of software and services sold from metropolitan France, to businesses and consumers in France, Monaco, the overseas territories, the European Union and elsewhere, with the official sources of each decision ([#2](https://github.com/alk-innovations/billing-fr/issues/2)) ([4bfa9ae](https://github.com/alk-innovations/billing-fr/commit/4bfa9ae))
* **stripe:** reuse tax rates, review the VAT of existing subscriptions before changing it, and leave Stripe Tax ([#3](https://github.com/alk-innovations/billing-fr/issues/3)) ([9fcf4f2](https://github.com/alk-innovations/billing-fr/commit/9fcf4f2))
* **invoicing:** turn Stripe invoices and credit notes into checked CII files, and send each one once ([#4](https://github.com/alk-innovations/billing-fr/issues/4)) ([e8e7a26](https://github.com/alk-innovations/billing-fr/commit/e8e7a26))
* **reporting:** say which sales and payments to report, and when ([#5](https://github.com/alk-innovations/billing-fr/issues/5)) ([ae517da](https://github.com/alk-innovations/billing-fr/commit/ae517da))
* **webhooks, postgres:** receive Stripe events once, in order or not, and keep them in PostgreSQL ([#1](https://github.com/alk-innovations/billing-fr/issues/1)) ([c27f080](https://github.com/alk-innovations/billing-fr/commit/c27f080))
* **superpdp:** connect to the SUPER PDP platform. Experimental: never tried with an account ([#4](https://github.com/alk-innovations/billing-fr/issues/4)) ([e8e7a26](https://github.com/alk-innovations/billing-fr/commit/e8e7a26))

### Tax rules

Rules of 2026-12-29. Each one is listed with its source and its dates in [legal references](https://alk-innovations.github.io/billing-fr/reference/regulatory-sources).

### Documentation

* site in English and French, tested examples, and a skill for coding agents ([#6](https://github.com/alk-innovations/billing-fr/issues/6)) ([d7968a5](https://github.com/alk-innovations/billing-fr/commit/d7968a5))

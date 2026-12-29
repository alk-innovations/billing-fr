---
title: The French reform
description: What changes, for whom, and since when.
---

# The French reform

France is replacing PDF invoices between businesses with electronic invoices, sent through approved
platforms. The tax administration also receives data about the other sales and about payments.

There are two obligations:

- **E-invoicing**: an invoice to a business established in France goes through a platform, in a
  structured format.
- **E-reporting**: other sales, such as those to consumers and to customers abroad, are reported to the
  administration, and so are payments when the VAT depends on them.

## Calendar

| Company | Receive electronic invoices | Send them, and report |
|---|---|---|
| Large and mid-size, or member of a VAT group | 1 September 2026 | 1 September 2026 |
| Small, medium and micro | 1 September 2026 | 1 September 2027 |

You may start earlier. In the library, `companySize` sets the date:

| Value | Size |
|---|---|
| `micro` | Fewer than 10 people, and EUR 2M of turnover or balance sheet at most |
| `small` | Fewer than 250 people, and EUR 50M of turnover or EUR 43M of balance sheet at most |
| `mid_size` | Fewer than 5,000 people, and EUR 1.5B of turnover or EUR 2B of balance sheet at most |
| `large` | Above, or member of a VAT group (*assujetti unique*) |

## Vocabulary

| French | Meaning |
|---|---|
| *Plateforme agréée* (PA) | Approved platform. The only ones allowed to exchange electronic invoices. Older texts say *PDP*. |
| *Annuaire* | Directory of the businesses concerned, with their electronic addresses |
| *Portail public de facturation* (PPF) | Public service that runs the directory and collects the data |
| *Statuts* | Life cycle of an invoice: *déposée*, *refusée*, *encaissée*… |

## Where this library stands

It prepares, checks and hands over. An approved platform sends. The library is not one, and is not
certified by anyone.

You need a contract with a platform. [SUPER PDP](./superpdp.md) is supported, and
[others can be added](../reference/providers.md).

## Official sources

- [impots.gouv.fr: facturation électronique](https://www.impots.gouv.fr/facturation-electronique-et-plateformes-agreees)
- [External specifications of the tax administration](https://www.impots.gouv.fr/specifications-externes-b2b)
- [Every text used by the library](../reference/regulatory-sources.md)

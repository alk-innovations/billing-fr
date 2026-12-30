# 12. European France, in words and in code

Date: 2026-12-30

## Context

Tax texts call the part of France located in Europe by a word inherited from the colonial period. We had
taken it over in the documentation and in public identifiers. Billing FR exists in good part for customers of
the overseas territories, and inclusion is a value of ALK Innovations.

## Decision

- We write "European France" in English and "France européenne" in French: the Hexagon and Corsica. The words
  only say where a place is, and the pages that readers open first explain them.
- We tried the usual words for the mainland first. They leave Corsica out, which had to be named each time.
- Public identifiers follow: rules `fr-european` and `overseas-consumer-european-rate`, territory group
  `european_france`, and the option `overseasConsumerRate: 'european_france'`.
- `tests/unit/vocabulary.test.ts` refuses the older words. An exact quotation of a law would be the only
  reason to make an exception.

## Consequences

- Version 0.2.0 breaks code that compares these identifiers or sets that option. No decision changes:
  same treatments, same rates. An unknown value of
  the option is refused with an error that names the new one.
- Readers who search the official texts must know the older word. The legal references still link to them.

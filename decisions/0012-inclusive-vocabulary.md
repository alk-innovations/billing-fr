# 12. Mainland France, in words and in code

Date: 2026-12-30

## Context

Tax texts call the part of France located in Europe by a word inherited from the colonial period. We had
taken it over in the documentation and in public identifiers. Billing FR exists in good part for customers of
the overseas territories, and inclusion is a value of ALK Innovations.

## Decision

- We write "mainland France" in English and "France hexagonale" in French. Corsica is named when it matters.
- "Mainland France" alone does not include Corsica for every reader. When a sentence says who is supported,
  it names both.
- Public identifiers follow: rules `fr-mainland` and `overseas-consumer-mainland-rate`, territory group
  `mainland_france`, and the option `overseasConsumerRate: 'mainland'`.
- `tests/unit/vocabulary.test.ts` refuses the older words. An exact quotation of a law would be the only
  reason to make an exception.

## Consequences

- Version 0.2.0 breaks code that compares these identifiers or sets that option. No decision changes:
  same treatments, same rates. An
  unknown value of the option is refused with an error that names the new one.
- Readers who search the official texts must know the older word. The legal references still link to them.

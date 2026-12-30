---
title: How tax rules are maintained
description: Where rules come from, how they change, and how to report a wrong decision.
---

# How tax rules are maintained

## What a rule holds

Rules are data, in
[`src/tax/rules`](https://github.com/alk-innovations/billing-fr/tree/main/src/tax/rules) and
[`src/reporting/rules.ts`](https://github.com/alk-innovations/billing-fr/blob/main/src/reporting/rules.ts).
Each one has:

- an identifier that never changes meaning, and a description;
- the first day of effect, and the last one if it is known;
- its conditions: territory, type of customer, type of service;
- its outcome;
- its official sources, with the day someone last read them.

[See them all](../reference/regulatory-sources.md).

## Principles

1. **An official source, or nothing.** When the texts do not settle a case, the library says
   `manual_review`. When a rule follows from others, it is marked `inferred`.
2. **The past does not move.** A rule is ended, never edited. A decision for a past date must stay the
   same, and tests check it.
3. **A person reviews each change.** Nothing is updated automatically from a website.

## Report a wrong decision

Open a
[tax rule correction](https://github.com/alk-innovations/billing-fr/issues/new/choose) with:

- the input, with invented data;
- the decision you got, and the one you expected;
- the official text. Without it we cannot change a rule.

## Change a rule

1. Read the official text yourself, and note its address and its date of effect.
2. In `src/tax/rules/rules.ts`, set `effectiveTo` on the current rule. Add the new one with a **new
   identifier** and its `effectiveFrom`.
3. Add or update the source in `legal-references.ts`, with `checkedOn`.
4. Change `TAX_RULES_VERSION` to the day of the change.
5. Add tests for the last day of the old rule and the first day of the new one. Never change the
   expected result of a past date, unless it was wrong: then say so in the pull request.
6. Use the commit type `feat(tax)` for a new rule or `fix(tax)` for a correction.
7. End the description of the pull request with one paragraph for the users. The changelog shows it, and
   nothing else of the description:

   ```txt
   BREAKING CHANGE: who gets which answer instead of which one, from which date. Source: its address.
   What to do: for example, review the subscriptions of these customers.
   ```

A new rate of a member state follows the same steps, in `rates.ts`.

## Dates to watch

Once a month, a workflow compares our rates with the European database, two months ahead, and opens the
sources we cite. It only opens an issue when something changed, and never edits a rule. Each January, it also
asks a person to read the finance act.

| When | What |
|---|---|
| Each January and July | Rates of the member states, in the European database |
| End of December | The French finance act |
| 1 September 2027 | Small and medium-sized businesses, micro ones included, must send electronic invoices |
| When it is published | Any new version of the external specifications of the administration |

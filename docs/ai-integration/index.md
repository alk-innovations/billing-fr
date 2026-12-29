---
title: AI agents
description: Give a coding agent what it needs to integrate stripe-france without inventing anything.
---

# AI agents

A coding agent such as Claude Code, Codex or Cursor can integrate the library from this
documentation. Everything below is generated from the same pages as this site.

| Resource | Use |
|---|---|
| [`/llms.txt`](https://alk-innovations.github.io/stripe-france/llms.txt) | Index of the pages, to pick from |
| [`/llms-full.txt`](https://alk-innovations.github.io/stripe-france/llms-full.txt) | Every page in one file |
| Any page with `.md` at the end | The page in Markdown, such as [`/vat/engine.md`](https://alk-innovations.github.io/stripe-france/vat/engine.md) |
| The types in the package | Each export has its documentation |
| [The skill](#install-the-skill) | A method, step by step, with its checks |

## Install the skill

The [`stripe-france` skill](https://github.com/alk-innovations/stripe-france/tree/main/skills/stripe-france)
follows the open [Agent Skills](https://agentskills.io/) format. It is a folder with Markdown files.

With the [`skills`](https://github.com/vercel-labs/skills) tool, for Claude Code, Codex, Cursor and
others:

```sh
npx skills add alk-innovations/stripe-france
```

Or copy it from the package you installed. For Claude Code:

```sh
mkdir -p .claude/skills
cp -R node_modules/@alk-innovations/stripe-france/skills/stripe-france .claude/skills/
```

Codex and Cursor read `.agents/skills` instead.

Then ask, for example:

> Use the stripe-france skill to charge the right VAT to our customers in Guadeloupe and Monaco.

## Facts for the agent

<!--@include: ../.generated/en/package-facts.md-->

## Common mistakes

| Mistake | Instead |
|---|---|
| Treating a missing VAT number as a consumer | Pass `type` and `vatStatus`. The library asks when it matters. |
| Replacing an undetermined decision with 0% | Stop, and show `message`. No rate is not 0%. |
| Reading `rate` before `status` | Test `status === 'determined'` first |
| Parsing the webhook body before `receive` | Pass the raw bytes |
| Sending the invoice from the webhook request | Store the event, then use a worker |
| Using the in-memory stores in production | Use the PostgreSQL ones |
| Calling `submitInvoice` of a provider directly | `billing.invoices.submit`, which prevents duplicates |
| Trying again blindly after `SUBMISSION_OUTCOME_UNKNOWN` | Call the same method again: it asks the platform first |
| Setting `automatic_tax` and a tax rate together | Choose one, and check with `assertOneTaxSystem` |
| Deciding again for a past invoice | Store the decision with the invoice |

## Check the work

1. Typecheck. An export that does not exist fails here.
2. Run tests with invented data: a customer in Guadeloupe, one in Monaco, an association without a VAT
   status, the same webhook twice.
3. Run [`plan`](../stripe/subscriptions.md) on test subscriptions, and read the result.
4. Use Stripe test keys and the platform's sandbox. An agent must not have production keys.
5. Have a person read the configuration of the seller.

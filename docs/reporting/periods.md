---
title: Periods and deadlines
description: Know which period a sale belongs to, and until when it can be reported.
---

# Periods and deadlines

Your VAT regime sets the periods.

| Regime | Sales | Payments | Deadline |
|---|---|---|---|
| `monthly` (*réel normal*) | Every ten days | Every month | 10 days after the end |
| `quarterly` (*réel normal*) | Every month | Every month | 10 days after the end |
| `simplified` (*réel simplifié*) | Every month | Every month | Between the 25th and the 30th of the next month |

```ts run
import { reportingPeriod } from '@alk-innovations/stripe-france/reporting';

console.log(
  reportingPeriod({ kind: 'transactions', vatRegime: 'monthly', date: '2027-09-14' }),
);
// {
//   start: '2027-09-11',
//   end: '2027-09-20',
//   dueFrom: '2027-09-21',
//   dueBy: '2027-09-30'
// }
```

A sale belongs to the period of its date, and a payment to the period of the day the money was received.
A sale of January paid in February is in two periods.

## Who sends, and when

| Who | Does what |
|---|---|
| Your application | Hands each sale and payment over to the platform, soon after it happens |
| The platform | Adds them up, and sends them to the administration on time |
| The library | Nothing by itself: it has no schedule |

Check that your platform does the second line. SUPER PDP says it does, for the VAT regime set in your
account.

`dueBy` is the deadline of the administration. The platform needs the data earlier: ask it how much
earlier. The official texts do not move the deadline when it falls on a weekend.

## Do not wait for the end

Report from a [worker](../integrations/workers.md), on Stripe events. At the end of each period, run a
check: every finalized invoice of the period must be submitted or reported, and every payment too. What is left
is free of charge, or waits for a person's decision.

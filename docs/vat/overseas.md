---
title: Overseas territories
description: Rates and rules for each French overseas territory, however the address is written.
---

# Overseas territories

The twelve territories do not follow the same rules.

| Territory | Code | Postal code | VAT |
|---|---|---|---|
| Guadeloupe | `GP` | 971 | 8.5% |
| Martinique | `MQ` | 972 | 8.5% |
| Réunion | `RE` | 974 | 8.5% |
| French Guiana | `GF` | 973 | None: VAT does not apply there |
| Mayotte | `YT` | 976 | None: VAT does not apply there |
| Saint-Pierre-et-Miquelon | `PM` | 975 | No French VAT |
| Saint-Barthélemy | `BL` | 97133 | No French VAT |
| Saint-Martin | `MF` | 97150 | No French VAT |
| French Southern Lands | `TF` | 984 | No French VAT |
| Wallis and Futuna | `WF` | 986 | No French VAT |
| French Polynesia | `PF` | 987 | No French VAT |
| New Caledonia | `NC` | 988 | No French VAT |

For a service, a business of Guadeloupe, Martinique or Réunion does **not** self-assess the VAT: the
seller charges the local rate.

## Addresses

Stripe customers write their address in two ways: with the code of the territory, or with `FR` and an
overseas postal code. Both give the same result, and an address that contradicts itself is refused.

```ts run
import { resolveTerritory } from '@alk-innovations/billing-fr/tax';

console.log(resolveTerritory({ country: 'RE' }));
// { status: 'resolved', territory: { kind: 'french', code: 'RE' } }
console.log(resolveTerritory({ country: 'FR', postalCode: '97400' }));
// { status: 'resolved', territory: { kind: 'french', code: 'RE' } }
console.log(resolveTerritory({ country: 'RE', postalCode: '75001' }).status);
// contradictory
```

## Consumers until the end of 2026

For consumers of Guadeloupe, Martinique and Réunion, the tax administration accepts the local rate
(8.5%), and states the rate of the seller (20%) as the principle. The library uses the local rate. Set
`overseasConsumerRate: 'european_france'` to use the other one.

From 1 January 2027 the law only gives the local rate, and the option is ignored.

## Sentences for the invoice

No official text gives a wording for sales to French Guiana, Mayotte and the other territories without
French VAT. The library proposes a statement of the rule, marked `suggested`.

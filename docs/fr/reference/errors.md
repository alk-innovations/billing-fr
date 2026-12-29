---
title: Erreurs et problèmes
description: Tous les codes de décision, d’erreur et de problème de facture, et que faire dans chaque cas.
---

# Erreurs et problèmes

La bibliothèque distingue trois choses :

- une **décision, une route ou un plan** impossible est une valeur, avec un `status`. Ce n’est pas une erreur ;
- un **problème** (*issue*) décrit ce qui ne va pas dans une facture ou un abonnement. Les problèmes
  arrivent sous forme de liste ;
- une **erreur** est levée quand un appel ne peut pas aboutir.

## Erreurs

La bibliothèque ne lève qu’une seule classe, `StripeFranceError`.

| Propriété | Signification |
|---|---|
| `code` | Stable. Testez ce code, jamais le message. |
| `message`, `remediation` | Ce qui s’est passé et que faire, en anglais |
| `retryable` | `true` quand répéter le même appel est sans danger. `SUBMISSION_OUTCOME_UNKNOWN` fait exception : voir sa description |
| `details` | Du contexte, sans aucune donnée client |
| `cause` | L’erreur d’origine, quand il y en a une. Elle peut contenir des données client : ne l’écrivez pas dans vos logs. |

```ts
import { isStripeFranceError } from '@alk-innovations/stripe-france';

export function describe(error: unknown) {
  if (!isStripeFranceError(error)) throw error;
  return { code: error.code, retry: error.retryable, details: error.details };
}
```

Les erreurs du SDK Stripe ne sont pas enveloppées : elles vous arrivent telles quelles.

La boîte de réception des webhooks enregistre `HANDLER_FAILED` quand votre handler a levé une autre erreur.

<!--@include: ../../.generated/fr/error-codes.md-->

## Problèmes de facture {#invoice-issues}

`severity` vaut `error` quand la facture ne peut pas être envoyée, et `warning` sinon. `path` est le champ
concerné de la facture électronique. Les textes viennent du code, et sont en anglais.

<!--@include: ../../.generated/fr/invoice-issues.md-->

## Décisions {#decisions}

`reasonCode` d’une [décision](../vat/engine.md). `missing` donne les champs à compléter.

<!--@include: ../../.generated/fr/decision-codes.md-->

## Routes

`reasonCode` d’une [route](../invoicing/routing.md) au statut `manual_review`. Une route `determined` a plutôt
un `ruleId` : voir les [règles](./regulatory-sources.md).

<!--@include: ../../.generated/fr/route-codes.md-->

---
title: Introduction
description: Ce que fait Billing FR, à qui la bibliothèque s’adresse, et ce qui reste à votre charge.
---

# Introduction

Billing FR aide les développeurs à ajouter la TVA française, la facturation électronique et l’e-reporting à la
facturation qu’ils ont déjà. La bibliothèque couvre ce dont un éditeur de logiciels français a besoin et que
Stripe ne couvre pas :

- **La TVA dans tous les territoires français, et en Europe.** La bibliothèque
  [remplace Stripe Tax](../stripe/migration.md), qui ne facture aucune TVA aux clients de Monaco et d’outre-mer.
  Elle justifie chaque décision par sa source officielle.
- **La facturation électronique française.** Elle convertit les factures et les avoirs Stripe finalisés
  dans le format attendu par les plateformes françaises, les contrôle, et envoie chacun une seule fois.
- **L’e-reporting.** Elle indique quelles ventes et quels paiements déclarer à l’administration fiscale,
  et prépare ces données.

Elle se connecte à Stripe Billing, qui continue de gérer les abonnements, les paiements, les factures et les
avoirs. Le calcul de la TVA ne dépend d’aucun framework ni d’aucun système de facturation. Vous n’avez ni serveur
à faire tourner, ni compte à créer chez nous, et il n’y a aucune télémétrie.

::: warning Projet indépendant
Billing FR est maintenu par la communauté. Le projet n’est ni affilié à Stripe ou à l’administration
fiscale française, ni approuvé ou maintenu par eux. Ce n’est pas une plateforme agréée, et il ne donne pas
de conseil fiscal : faites valider votre configuration par votre expert-comptable.
:::

## À qui s’adresse la bibliothèque

À une entreprise qui :

- est établie en **France européenne**, c’est-à-dire dans l’Hexagone ou en Corse, et facture la TVA ;
- vend des **abonnements logiciels ou des services**, pas des biens ;
- facture avec **Stripe Billing**, en euros, pour tout ce qui dépasse le calcul de la TVA.

Les autres vendeurs reçoivent une réponse `unsupported` explicite, jamais une supposition. Voir les
[cas pris en charge](./supported-scenarios.md).

## Une seule partie, ou toutes

| Votre besoin | Ce que vous utilisez |
|---|---|
| La TVA d’une vente | [`resolveVat`](../vat/engine.md), une fonction pure |
| La TVA des abonnements Stripe | [`StripeAdapter`](../stripe/configuration.md#one-part-only) |
| Les factures électroniques, avec Stripe Tax pour la TVA | [`mapStripeDocument`](../invoicing/invoices.md) et [`InvoiceSubmitter`](../invoicing/submission.md) |
| L’ensemble, configuré une seule fois | [`BillingFR`](../stripe/configuration.md) |

## Ce qui reste à votre charge

La bibliothèque ne stocke rien d’elle-même, ne planifie rien, et ne modifie jamais un abonnement sans un
appel explicite. Votre application fournit :

- les faits que Stripe ne connaît pas, comme le statut d’une association au regard de la TVA ;
- une base de données, pour les webhooks et les envois. Le
  [stockage dans PostgreSQL](../integrations/postgresql.md) est inclus ;
- un [worker](../integrations/workers.md) qui tourne en arrière-plan ;
- la décision d’une personne quand la réponse est `manual_review`.

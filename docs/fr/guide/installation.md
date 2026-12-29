---
title: Installation
description: Installer le paquet et choisir les points d’entrée dont vous avez besoin.
---

# Installation

::: code-group

```sh [npm]
npm install @alk-innovations/billing-fr
```

```sh [pnpm]
pnpm add @alk-innovations/billing-fr
```

:::

Le calcul de la TVA n’a besoin de rien d’autre. Pour le relier à Stripe, installez aussi le SDK Stripe :
`npm install stripe`.

## Prérequis

| | Versions prises en charge |
|---|---|
| Node.js | 22 et suivantes |
| SDK Stripe (`stripe`) | 18 à 23, pour la partie Stripe seulement |
| Modules | ESM et CommonJS |
| TypeScript | 5.9 et suivantes, ou pas de TypeScript |

Le paquet n’a aucune dépendance à l’exécution. `stripe` est une « peer dependency » facultative : la
bibliothèque utilise le client que vous créez, avec votre version de l’API.

Le code s’exécute sur un serveur. Ne l’importez pas dans un navigateur : il a besoin de votre clé secrète
Stripe.

## Points d’entrée

Chaque partie a son propre point d’entrée : vous ne chargez que ce que vous utilisez.

| Import | Contenu |
|---|---|
| `@alk-innovations/billing-fr` | `BillingFR`, et la classe d’erreur |
| `@alk-innovations/billing-fr/tax` | Décisions de TVA, numéros de TVA, territoires |
| `@alk-innovations/billing-fr/stripe` | Taux de TVA, clients et abonnements |
| `@alk-innovations/billing-fr/invoicing` | Factures électroniques |
| `@alk-innovations/billing-fr/reporting` | E-reporting |
| `@alk-innovations/billing-fr/superpdp` | Plateforme SUPER PDP |
| `@alk-innovations/billing-fr/webhooks` | Webhooks Stripe |
| `@alk-innovations/billing-fr/postgres` | Stockage dans PostgreSQL |

## Versions

Le paquet est en version 0.x. Jusqu’à la 1.0, une version mineure peut contenir des changements
incompatibles. Le [changelog](https://github.com/alk-innovations/billing-fr/blob/main/CHANGELOG.md) le
signale. Un changement de règle de TVA y figure toujours, avec sa source et sa date d’entrée en vigueur.

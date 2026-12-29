---
title: Installation
description: Installer le paquet et choisir les points d’entrée dont vous avez besoin.
---

# Installation

::: code-group

```sh [npm]
npm install @alk-innovations/stripe-france stripe
```

```sh [pnpm]
pnpm add @alk-innovations/stripe-france stripe
```

:::

## Prérequis

| | Versions prises en charge |
|---|---|
| Node.js | 22 et suivantes |
| SDK Stripe (`stripe`) | 18 à 23 |
| Modules | ESM et CommonJS |
| TypeScript | 5.9 et suivantes, ou pas de TypeScript |

Le paquet n’a aucune dépendance à l’exécution. `stripe` est une « peer dependency » : la bibliothèque
utilise le client que vous créez, avec votre version de l’API.

Le code s’exécute sur un serveur. Ne l’importez pas dans un navigateur : il a besoin de votre clé secrète
Stripe.

## Points d’entrée

Chaque partie a son propre point d’entrée : vous ne chargez que ce que vous utilisez.

| Import | Contenu |
|---|---|
| `@alk-innovations/stripe-france` | `StripeFrance`, et la classe d’erreur |
| `@alk-innovations/stripe-france/tax` | Décisions de TVA, numéros de TVA, territoires |
| `@alk-innovations/stripe-france/stripe` | Taux de TVA, clients et abonnements |
| `@alk-innovations/stripe-france/invoicing` | Factures électroniques |
| `@alk-innovations/stripe-france/reporting` | E-reporting |
| `@alk-innovations/stripe-france/superpdp` | Plateforme SUPER PDP |
| `@alk-innovations/stripe-france/webhooks` | Webhooks Stripe |
| `@alk-innovations/stripe-france/postgres` | Stockage dans PostgreSQL |

## Versions

Le paquet est en version 0.x. Jusqu’à la 1.0, une version mineure peut contenir des changements
incompatibles. Le [changelog](https://github.com/alk-innovations/stripe-france/blob/main/CHANGELOG.md) le
signale. Un changement de règle de TVA y figure toujours, avec sa source et sa date d’entrée en vigueur.

---
title: SUPER PDP
description: Connecter SUPER PDP, essayer le bac à sable, et savoir ce qui est envoyé.
---

# SUPER PDP

[SUPER PDP](https://www.superpdp.tech/) est une plateforme agréée française qui a une API publique. Le
projet n’a aucun lien avec elle.

::: warning Essayé dans le bac à sable, pas en production
Chaque opération a été essayée avec des factures inventées dans le bac à sable de SUPER PDP. Aucune vraie facture
n’a jamais été envoyée, et l’API est une bêta (version 1.45.0.beta). Lisez [ce qui a été
vérifié](#what-is-covered), et essayez d’abord vos propres cas.
:::

## Connecter

1. Créez un compte sur SUPER PDP. Il contient deux entreprises fictives, dans un **bac à sable**.
2. Indiquez le **régime de TVA** de l’entreprise qui vend. Sans lui, SUPER PDP refuse les ventes et les paiements à
   déclarer, avec `PROVIDER_REQUEST_REJECTED`.
3. Créez une application pour cette entreprise. Vous obtenez un identifiant client et un secret.
4. Passez-les au fournisseur.

::: tip Vous recevez déjà vos factures sur une autre plateforme ?
Un compte et une application n’y changent rien. N’ajoutez pas de ligne d’annuaire à votre vraie entreprise dans
SUPER PDP, sauf si vous voulez y recevoir vos factures.
:::

```ts
import { SuperPdpProvider } from '@alk-innovations/billing-fr/superpdp';

export const superPdp = new SuperPdpProvider({
  clientId: process.env.SUPERPDP_CLIENT_ID ?? '',
  clientSecret: process.env.SUPERPDP_CLIENT_SECRET ?? '',
  environment: 'sandbox',
  onRequest: ({ method, path, status, durationMs }) => {
    console.info(method, path, status, durationMs);
  },
});
```

Le bac à sable et la production ont la même adresse : seuls les identifiants de connexion changent. La
première requête vérifie donc qu’ils correspondent à `environment`, et rien n’est envoyé si ce n’est pas
le cas. Les factures de test de Stripe sont refusées en production, et les factures réelles dans le bac à
sable.

L’API ne répond que depuis l’Union européenne : choisissez la région de vos serveurs en conséquence.

## Essayer le bac à sable

1. Mettez `environment: 'sandbox'` et utilisez une clé de test Stripe.
2. Donnez à votre vendeur les identifiants de l’entreprise du bac à sable à laquelle appartient votre application :
   SIREN `000000002`, numéro de TVA `FR18000000002`, adresse électronique `000000002`.
3. Envoyez à l’autre entreprise. Son adresse électronique ressemble à `315143296_XXX` : copiez-la depuis SUPER PDP.
   La plateforme prend sa première partie pour le SIREN du client.
4. Finalisez une facture dans Stripe, puis passez-la à `prepare` et à `submit`.
5. Lisez ses événements jusqu’à `issued`. Cela prend quelques secondes.
6. Faites de même avec un avoir, une entreprise à l’étranger, un particulier et un paiement.

```ts
import type { DeterminedTaxDecision } from '@alk-innovations/billing-fr/tax';

export function prepareForSandbox(stripeId: string, decision: DeterminedTaxDecision) {
  return billing.invoices.prepare(stripeId, {
    decision,
    directory: 'reachable', // made-up companies are not in the directory
    buyer: {
      siren: '315143296',
      vatNumber: 'FR15000000001',
      electronicAddress: { scheme: '0225', value: '315143296_XXX' }, // the address of your company
    },
  });
}
```

La clé de contrôle des numéros d’entreprises fictives est fausse. En mode test, c’est un simple avertissement :
`TEST_IDENTIFIER`.

[Dites-nous](https://github.com/alk-innovations/billing-fr/issues) ce que vous trouvez, sans aucune
donnée réelle.

## Ce qui est couvert {#what-is-covered}

| Opération | Vérifiée avec |
|---|---|
| Factures et avoirs, à un ou plusieurs taux de TVA | Le bac à sable, jusqu’à `issued` |
| Paiements des factures | Le bac à sable |
| Annuaire | Le bac à sable |
| Ventes à des entreprises à l’étranger | Le bac à sable, jusqu’à l’envoi du rapport. Son contenu suit le schéma officiel. |
| Ventes et paiements des particuliers | Le bac à sable les a acceptés |
| Réponses d’un client, rejets, réponses de l’administration | La description publiée de l’API |

`SUPER_PDP_CAPABILITIES` donne la même information à votre code.

## Ventes à des entreprises à l’étranger {#sales-to-businesses-abroad}

La loi demande de **déclarer** ces ventes, pas de les transmettre. `submit` envoie donc les données de la facture à
SUPER PDP, pour l’administration seulement. Votre client n’a pas besoin d’adresse électronique, et reçoit le PDF
comme avant.

- La référence commence par `b2bint:`.
- SUPER PDP envoie le rapport à la fin de chaque période. D’ici là, `getInvoiceEvents` ne renvoie rien.
- `listInvoiceEvents` ne renvoie jamais ces ventes. Demandez les événements de chacune, une fois sa période terminée.
- `invalid` veut dire que l’administration a rejeté le rapport. [Corrigez la vente et
  renvoyez-la](./submission.md#correct-an-invalid-invoice) : la bibliothèque supprime d’abord celle qui a été rejetée.

## Pannes et erreurs

| Problème | Ce qui se passe |
|---|---|
| Jeton expiré | Un nouveau est demandé, une fois |
| Mauvais identifiants de connexion | `PROVIDER_AUTHENTICATION_FAILED` |
| Trop de requêtes | Le délai d’attente donné par la plateforme est respecté, puis `PROVIDER_RATE_LIMITED` |
| Panne temporaire pendant une lecture | Réessayée, 3 fois par défaut, avec un délai aléatoire croissant |
| Panne temporaire pendant l’envoi d’une facture | **Pas de nouvel essai** : `SUBMISSION_OUTCOME_UNKNOWN` |
| Refus par l’API | `PROVIDER_REQUEST_REJECTED` |

Les messages d’erreur ne citent jamais la facture. Pour voir les explications de SUPER PDP, mettez
`includeProviderMessages: true` : elles sont ajoutées dans la `cause` de l’erreur, et peuvent contenir
des données de clients.

## Données envoyées {#data-sent}

| Opération | Ce qui est envoyé |
|---|---|
| `submitInvoice` | Toute la facture : noms, adresses, identifiants, lignes et montants |
| `submitInvoice`, vers une entreprise à l’étranger | Pareil, sans le nom ni l’adresse du client : son pays, et son numéro de TVA, ou un code formé de son pays et de son nom |
| `lookupCompany` | Un SIREN |
| `reportInvoicePayment` | Référence de la facture, date, montants par taux de TVA, et motif d’un remboursement |
| `reportTransactions`, `reportPayments` | Identifiant Stripe, date et montants par taux de TVA. Rien sur le client. |

La bibliothèque n’écrit rien de tout cela dans les logs.

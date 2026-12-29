---
title: SUPER PDP
description: Connecter SUPER PDP, essayer le bac à sable, et savoir ce qui est envoyé.
---

# SUPER PDP

[SUPER PDP](https://www.superpdp.tech/) est une plateforme agréée française qui a une API publique. Le
projet n’a aucun lien avec elle.

::: warning Expérimental
L’adaptateur suit la description publiée de l’API (version 1.45.0.beta). Il n’a **jamais été utilisé avec
un compte**, pas même dans le bac à sable. La seule chose vérifiée avec SUPER PDP est le format des
factures, avec son validateur public. Essayez vos propres cas avant la production.
:::

## Connecter

1. Créez un compte sur SUPER PDP, et une entreprise de **bac à sable**.
2. Créez une application pour cette entreprise. Vous obtenez un identifiant client et un secret.
3. Passez-les au fournisseur.

```ts
import { SuperPdpProvider } from '@alk-innovations/stripe-france/superpdp';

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
2. Donnez à votre vendeur et à vos clients des identifiants d’entreprises du bac à sable. La clé de
   contrôle de leur SIREN peut être fausse : en mode test, c’est un simple avertissement,
   `TEST_IDENTIFIER`.
3. Finalisez une facture dans Stripe, puis passez-la à `prepare` et à `submit`.
4. Lisez ses événements jusqu’à `deposited`.
5. Faites de même avec un avoir, une entreprise à l’étranger, un particulier et un paiement.

[Dites-nous](https://github.com/alk-innovations/stripe-france/issues) ce que vous trouvez, sans aucune
donnée réelle.

## Ce qui est couvert

| Opération | Vérifiée avec |
|---|---|
| Format des factures et des avoirs | Le validateur public de SUPER PDP |
| Envoi, événements, annuaire | La description publiée de l’API |
| Paiements, ventes et paiements par jour | La description publiée de l’API |

`SUPER_PDP_CAPABILITIES` donne la même information à votre code.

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
| `lookupCompany` | Un SIREN |
| `reportInvoicePayment` | Référence de la facture, date, montants par taux de TVA, et motif d’un remboursement |
| `reportTransactions`, `reportPayments` | Identifiant Stripe, date et montants par taux de TVA. Rien sur le client. |

La bibliothèque n’écrit rien de tout cela dans les logs.

---
title: Limites
description: Ce que la bibliothèque ne fait pas, et les hypothèses à vérifier.
---

# Limites

## Elle ne suffit pas à vous mettre en conformité

- La bibliothèque **n’est pas une plateforme agréée**. Pour envoyer des factures électroniques, il vous
  faut un contrat avec l’une d’elles.
- Un fichier valide ne suffit pas. La conformité dépend aussi de votre plateforme, de vos procédures, de la
  durée de conservation de vos documents et de votre expert-comptable.
- Vous devez aussi déclarer les **services que vous achetez** à des fournisseurs établis hors de France,
  comme l’hébergement ou les logiciels. La bibliothèque ne couvre que vos ventes.

## Pas encore vérifié

- **SUPER PDP n’a été essayé que dans son bac à sable**, avec des factures inventées. Les réponses d’un client, les
  rejets et les réponses de l’administration n’ont jamais été observés : le code suit la description publiée de l’API.
- **Une partie de Stripe n’est testée qu’avec une simulation** : le paiement lui-même dans Checkout, les comptes
  connectés, les calendriers d’abonnement et les remboursements qui échouent. Les abonnements, les
  renouvellements, les proratas, les remises, les avoirs et le passage depuis Stripe Tax sont testés dans un vrai
  bac à sable Stripe, avant chaque version.
- **Les taux de 2027.** Les taux des autres États membres viennent de la base de données européenne,
  consultée en décembre 2026. Pour la Belgique, Chypre, la Tchéquie, le Danemark, la Grèce, l’Espagne,
  l’Italie, la Lituanie, Malte, le Portugal et la Roumanie, elle n’indiquait pas encore de taux après le
  31 décembre 2026. La loi de finances française pour 2027 n’était pas publiée non plus.

## Hypothèses à confirmer avec votre expert-comptable

| Sujet | Ce que fait la bibliothèque |
|---|---|
| Jour où un paiement est considéré comme encaissé | Elle retient le jour où Stripe le marque comme payé. Aucun texte officiel ne tranche pour les cartes et les prélèvements. Vous pouvez passer un autre jour. |
| Paiement partiel d’une facture à plusieurs taux | Elle le répartit au prorata. La loi demande la répartition sans donner la méthode. |
| Mention pour les ventes sans TVA française | Certaines n’ont pas de formulation officielle. Elles sont marquées `suggested`. |
| Ventes en Guyane, à Mayotte et dans les collectivités d’outre-mer dans la déclaration française | Ligne E2, avec les autres ventes sans TVA française. |
| Client sans adresse, dans les déclarations de TVA | Compté dans le pays dont la TVA a été facturée. |
| Ventes impayées du guichet unique à partir de 2027 | Dues à la fin du service, comme le dit la directive. Le texte français qui l’applique n’a pas encore été trouvé. |
| Guyane, Mayotte et collectivités d’outre-mer dans l’e-reporting | Déclarées comme des ventes à l’étranger. La règle est marquée `inferred`. |

## Non couvert

- Les biens, et les services qui ont leurs propres règles de territorialité ou leur propre taux.
- Les taxes des pays hors de l’Union européenne, comme la *sales tax* des États-Unis. La bibliothèque dit
  qu’aucune TVA française n’est due, et rien sur ce que vous pourriez devoir là-bas.
- Le crédit d’un passage à une offre moins chère, pour une vente faite avec Stripe Tax ou sans aucun taux : Stripe
  lui donne le nouveau taux. Voir [comment l’éviter](../stripe/migration.md).
- Le dépôt de vos déclarations de TVA, et vos achats. La bibliothèque [additionne la TVA de vos
  ventes](../reporting/vat-returns.md) pour la France et le guichet unique (OSS). Elle signale ce qu’elle n’a pas pu
  compter, mais ne voit jamais les litiges.
- Les vendeurs établis hors de France européenne, ou qui ne facturent pas la TVA.
- Les paiements des ventes à des entreprises à l’étranger. Aucun n’est à déclarer, car vous ne devez pas de TVA
  française dessus.
- Les achats, l’autofacturation, l’affacturage, les factures émises par un tiers.
- Les paiements que Stripe n’enregistre pas : virements bancaires reçus ailleurs, solde du client, litiges.
  Vous pouvez [les déclarer vous-même](../reporting/payments.md#money-stripe-does-not-know-about).

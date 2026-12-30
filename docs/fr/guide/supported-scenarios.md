---
title: Cas pris en charge
description: Ce qui est couvert, jusqu’où cela a été vérifié, et ce qui est refusé.
---

# Cas pris en charge

| Statut | Signification |
|---|---|
| ✅ Implémenté et testé | Couvert par des tests automatisés, écrits à partir des sources officielles |
| 🔬 Vérifié en bac à sable | Pareil, et essayé dans l’environnement de test du service lui-même |
| 🧪 Expérimental | Testé avec la description publiée d’un service, jamais avec le service lui-même |
| ✋ Décision humaine | La bibliothèque le signale, et laisse une personne décider |
| ⛔ Non pris en charge | La bibliothèque refuse, et dit pourquoi |

## Vendeur

| Vendeur | Statut |
|---|---|
| Établi en France européenne, facturant la TVA | ✅ |
| En franchise en base de TVA | ⛔ |
| Établi outre-mer, à Monaco ou à l’étranger | ⛔ |

## TVA, selon le client

| Client | Professionnel | Particulier ou organisme non assujetti |
|---|---|---|
| France européenne | ✅ 20 % | ✅ 20 % |
| Monaco | ✅ 20 %, sans autoliquidation | ✅ 20 % |
| Guadeloupe, Martinique, La Réunion | ✅ 8,5 % | ✅ 8,5 %, ou 20 % si vous le choisissez, jusqu’à fin 2026 |
| Guyane, Mayotte | ✅ Pas de TVA | ✅ Pas de TVA |
| Saint-Barthélemy, Saint-Martin, Saint-Pierre-et-Miquelon, Polynésie française, Wallis-et-Futuna, Nouvelle-Calédonie, Terres australes et antarctiques françaises | ✅ Pas de TVA française | ✅ Pas de TVA française |
| Autre État membre | ✅ Autoliquidation, avec un numéro de TVA valide | ✅ TVA française ou du pays du client, selon vos ventes |
| Hors de l’Union européenne | ✅ Pas de TVA française | ✅ Pas de TVA française |

Une taxe locale peut s’appliquer hors de l’Union européenne et dans certains territoires d’outre-mer. La
bibliothèque vous en avertit, mais ne la calcule pas.

Sont aussi couverts : les entrepreneurs individuels, les associations, les organismes publics et les
entreprises qui ne facturent pas la TVA. Voir [les clients](../vat/customers.md).

✋ Décision humaine : un numéro de TVA d’un autre pays que l’adresse, des preuves de localisation qui se
contredisent, les territoires de l’Union qui ont un taux régional.

⛔ Non pris en charge : les biens, les sessions de formation, les livres numériques, les ventes à taux
réduit, et le travail fait par des personnes pour des particuliers hors de France européenne et de
Monaco.

## Stripe

| Fonctionnalité | Statut |
|---|---|
| Tax Rates, retrouvés ou créés une seule fois | 🔬 |
| Abonnements nouveaux et existants, avec simulation | 🔬 |
| Renouvellements et factures ponctuelles, corrigés avant leur émission | 🔬 |
| Migration depuis Stripe Tax | 🔬 |
| Prix TTC ou HT, remises, proratas, avoirs | 🔬 |
| Checkout : taux d’une session, avant le paiement | 🔬 |
| Plusieurs taux sur une facture | ✅ |
| Comptes connectés | ✅ |
| Abonnements avec un échéancier (« schedule ») | ⛔ Le plan est bloqué |
| Frais de port, crédits de facturation | ⛔ Sur les factures électroniques |

Les requêtes sont aussi vérifiées avec la spécification que Stripe publie, grâce à
[stripe-mock](https://github.com/stripe/stripe-mock).

## Facturation électronique et e-reporting

| Fonctionnalité | Statut |
|---|---|
| Conversion et contrôle des factures et des avoirs | ✅ |
| Format CII, contrôlé avec le schéma, la norme EN 16931 et les règles françaises | ✅ |
| Aiguillage des ventes et des paiements, périodes et échéances | ✅ |
| SUPER PDP : factures, avoirs, paiements, ventes à des particuliers et à des entreprises à l’étranger | 🔬 |
| SUPER PDP : refus, rejets, réponses de l’administration | 🧪 |
| Professionnels à Monaco | ✋ Aucun texte officiel ne dit comment les déclarer |
| Particuliers d’un autre État membre, taxés dans leur pays | ✋ Aucun texte officiel ne tranche |
| Organismes publics (Chorus Pro) | ✋ |
| Factures dans une autre devise que l’euro | ⛔ |
| Services que vous achetez à l’étranger, à déclarer aussi | ⛔ |

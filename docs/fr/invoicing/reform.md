---
title: La réforme de la facturation électronique
description: Ce qui change, pour qui, et depuis quand.
---

# La réforme de la facturation électronique

La France remplace les factures PDF entre entreprises par des factures électroniques, envoyées par des
plateformes agréées. L’administration fiscale reçoit aussi des données sur les autres ventes et sur les
paiements.

Il y a deux obligations :

- **La facturation électronique** (*e-invoicing*) : une facture adressée à une entreprise établie en
  France passe par une plateforme, dans un format structuré.
- **L’e-reporting** : les autres ventes, comme celles aux particuliers et aux clients à l’étranger, sont
  déclarées à l’administration, ainsi que les paiements quand la TVA en dépend.

## Calendrier

| Entreprise | Recevoir des factures électroniques | En envoyer, et déclarer |
|---|---|---|
| Grande entreprise, ETI, ou membre d’un assujetti unique | 1er septembre 2026 | 1er septembre 2026 |
| PME et micro-entreprise | 1er septembre 2026 | 1er septembre 2027 |

Vous pouvez commencer plus tôt. Dans la bibliothèque, `companySize` fixe la date :

| Valeur | Taille |
|---|---|
| `micro` | Moins de 10 personnes, et au plus 2 M€ de chiffre d’affaires ou de total de bilan |
| `small` | Moins de 250 personnes, et au plus 50 M€ de chiffre d’affaires ou 43 M€ de total de bilan |
| `mid_size` | Moins de 5 000 personnes, et au plus 1,5 Md€ de chiffre d’affaires ou 2 Md€ de total de bilan |
| `large` | Au-delà, ou membre d’un groupe TVA (*assujetti unique*) |

## Vocabulaire

| Terme | Signification |
|---|---|
| *Plateforme agréée* (PA) | Seules ces plateformes ont le droit d’échanger des factures électroniques. Les textes plus anciens disent *PDP*. |
| *Annuaire* | Liste des entreprises concernées, avec leurs adresses électroniques |
| *Portail public de facturation* (PPF) | Service public qui tient l’annuaire et collecte les données |
| *Statuts* | Cycle de vie d’une facture : *déposée*, *refusée*, *encaissée*… |

## La place de cette bibliothèque

Elle prépare, vérifie et transmet à une plateforme agréée, qui se charge de l’envoi. La bibliothèque n’en
est pas une, et n’est certifiée par personne.

Il vous faut un contrat avec une plateforme. [SUPER PDP](./superpdp.md) est prise en charge, et
[d’autres peuvent être ajoutées](../reference/providers.md).

## Sources officielles

- [impots.gouv.fr : facturation électronique](https://www.impots.gouv.fr/facturation-electronique-et-plateformes-agreees)
- [Spécifications externes de l’administration fiscale](https://www.impots.gouv.fr/specifications-externes-b2b)
- [Tous les textes utilisés par la bibliothèque](../reference/regulatory-sources.md)

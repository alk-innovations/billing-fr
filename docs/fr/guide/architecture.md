---
title: Architecture
description: Comment les éléments s’articulent, ce qu’ils stockent et quels services ils appellent.
---

# Architecture

<ArchitectureDiagram />

1. Stripe prévient votre application par webhook. La bibliothèque vérifie les événements et les stocke.
2. Votre worker prend chaque événement. La bibliothèque lit l’état actuel dans Stripe.
3. Elle décide de la TVA, puis prépare la facture électronique ou les données à déclarer.
4. La plateforme reçoit chaque document une seule fois. Elle informe le client et l’administration
   fiscale.

- **Les règles sont des fonctions pures.** `resolveTax` et `routeSale` prennent des faits et rendent une
  décision. Elles ne font aucune requête et ne lisent pas l’horloge : la date est un paramètre. Les mêmes
  données donnent toujours la même réponse.
- **Les adaptateurs font peu de choses.** Ils lisent et écrivent les objets Stripe avec le client que vous
  leur passez.
- **Les écritures sont explicites.** `plan` puis `apply` pour les abonnements, `prepare` puis `submit`
  pour les factures. Le premier appel montre ce que ferait le second.
- **Les plateformes sont interchangeables.** Chacune implémente une petite
  [interface](../reference/providers.md). SUPER PDP est la première.

## Ce qui est stocké

Rien, sauf si vous fournissez un stockage. Il en existe deux, chacun en mémoire pour les tests et dans
PostgreSQL pour la production :

| Stockage | Contient | Ne contient pas |
|---|---|---|
| Boîte de réception des webhooks | L’identifiant, le type, le compte, le mode et la date de l’événement, les identifiants de l’objet et du client, le nom des champs modifiés | Le contenu de l’événement |
| Envois | L’identifiant du document Stripe, une empreinte de la facture, la référence donnée par la plateforme | La facture |

Conservez vous-même les décisions de TVA, à côté de la facture qu’elles expliquent. Une décision est un
objet simple, qui se stocke en JSON.

## Quels services sont appelés

| Service | Quand | Ce qui est envoyé |
|---|---|---|
| Stripe | Quand vous appelez un adaptateur | Ce dont la requête a besoin, avec votre clé |
| [VIES](https://ec.europa.eu/taxation_customs/vies/) | Quand vous passez `ViesVatNumberValidator` et que la décision dépend d’un numéro de TVA | Ce numéro de TVA, et le vôtre si vous demandez un numéro de consultation |
| [SUPER PDP](https://www.superpdp.tech/) | Quand vous passez `SuperPdpProvider` | Voir [les données envoyées à SUPER PDP](../invoicing/superpdp.md#data-sent) |

Il n’y a aucune autre requête, et aucune non plus à l’import d’un module ou à la création d’une classe.

## Les décisions de conception

Elles sont consignées dans les
[comptes rendus de décisions d’architecture](https://github.com/alk-innovations/stripe-france/tree/main/decisions).

---
title: Feuille de route
description: Ce qui vient ensuite, et ce qui doit être vrai avant la version 1.0.
---

# Feuille de route

Pas de dates : c’est un petit projet. Dites-nous ce qui compte pour vous dans les
[discussions](https://github.com/alk-innovations/billing-fr/discussions).

## Avant la 1.0

- Observer comment arrivent les refus, les rejets et les réponses de l’administration avec SUPER PDP.
- Comparer les [totaux pour les déclarations de TVA](../reporting/vat-returns.md) avec des déclarations réellement déposées.
- Ajouter les taux de 2027 et la loi de finances pour 2027 dès leur publication.
- Faire relire les règles de TVA par un professionnel de la fiscalité.
- Avoir deux vraies applications en production pendant trois mois, sans changement incompatible.

## Ensuite

- Les vendeurs en *franchise en base*.
- Les entreprises de Monaco, une fois qu’un texte officiel dira comment les déclarer.

## Non prévu

- Gérer les abonnements, les paiements ou les factures à la place de Stripe.
- Des connecteurs vers d’autres services de facturation ou de banque. Le [moteur de TVA](../vat/engine.md)
  fonctionne sans Stripe : vous pouvez l’appeler depuis n’importe lequel.
- Une autre plateforme que SUPER PDP, pour l’instant. L’[interface](../reference/providers.md) est ouverte : vous
  pouvez écrire la vôtre.
- Le calcul de taxes étrangères hors de l’Union européenne.
- Les biens, et tous les services qui ont leur propre lieu d’imposition.
- Devenir une plateforme agréée.
- Un service hébergé, ou de la télémétrie.

## Stabilité avant la 1.0

- Une version mineure (0.**x**) peut contenir des changements incompatibles. Un correctif, jamais.
- Un changement de règle fiscale est un changement visible. Il sort dans une version mineure, avec sa source,
  sa date d’effet et ce qu’il faut faire.
- Les codes d’erreur, les codes de problème et les identifiants de règle font partie de l’API publique.

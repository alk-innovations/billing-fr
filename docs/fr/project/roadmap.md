---
title: Feuille de route
description: Ce qui vient ensuite, et ce qui doit être vrai avant la version 1.0.
---

# Feuille de route

Pas de dates : c’est un petit projet. Dites-nous ce qui compte pour vous dans les
[discussions](https://github.com/alk-innovations/stripe-france/discussions).

## Avant la 1.0

- Vérifier l’adaptateur SUPER PDP dans son bac à sable, pour chaque opération.
- Essayer les adaptateurs Stripe avec un vrai compte de test Stripe et de vraies factures : remises,
  prorata, prix TTC et avoirs.
- Ajouter les taux de 2027 et la loi de finances pour 2027 dès leur publication.
- Faire relire les règles de TVA par un professionnel de la fiscalité.
- Avoir deux vraies applications en production pendant trois mois, sans changement incompatible.

## Ensuite

- Une deuxième plateforme agréée, pour prouver que l’interface convient à plus d’une.
- Les vendeurs en *franchise en base*.
- Les entreprises de Monaco, une fois qu’un texte officiel dira comment les déclarer.

## Non prévu

- Le calcul de taxes étrangères hors de l’Union européenne.
- Les biens, et tous les services qui ont leur propre lieu d’imposition.
- Devenir une plateforme agréée.
- Un service hébergé, ou de la télémétrie.

## Stabilité avant la 1.0

- Une version mineure (0.**x**) peut contenir des changements incompatibles. Un correctif, jamais.
- Un changement de règle fiscale est un changement visible. Il sort dans une version mineure, avec sa source,
  sa date d’effet et ce qu’il faut faire.
- Les codes d’erreur, les codes de problème et les identifiants de règle font partie de l’API publique.

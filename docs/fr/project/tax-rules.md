---
title: Maintenance des règles fiscales
description: D’où viennent les règles, comment elles changent, et comment signaler une décision fausse.
---

# Maintenance des règles fiscales

## Ce que contient une règle

Les règles sont des données, dans
[`src/tax/rules`](https://github.com/alk-innovations/billing-fr/tree/main/src/tax/rules) et
[`src/reporting/rules.ts`](https://github.com/alk-innovations/billing-fr/blob/main/src/reporting/rules.ts).
Chacune a :

- un identifiant qui ne change jamais de sens, et une description ;
- son premier jour d’effet, et le dernier s’il est connu ;
- ses conditions : territoire, type de client, type de service ;
- son résultat ;
- ses sources officielles, avec le jour où quelqu’un les a lues pour la dernière fois.

[Voir toutes les règles](../reference/regulatory-sources.md).

## Principes

1. **Une source officielle, ou rien.** Quand les textes ne tranchent pas un cas, la bibliothèque répond
   `manual_review`. Quand une règle se déduit d’autres règles, elle est marquée `inferred`.
2. **Le passé ne bouge pas.** On met fin à une règle, on ne la modifie jamais. Une décision pour une date
   passée doit rester la même, et des tests le vérifient.
3. **Une personne relit chaque changement.** Rien n’est mis à jour automatiquement depuis un site web.

## Signaler une décision fausse

Ouvrez une
[correction de règle fiscale](https://github.com/alk-innovations/billing-fr/issues/new/choose) avec :

- les données d’entrée, inventées ;
- la décision reçue, et celle que vous attendiez ;
- le texte officiel. Sans lui, nous ne pouvons pas changer une règle.

## Changer une règle

1. Lisez vous-même le texte officiel, et notez son adresse et sa date d’effet.
2. Dans `src/tax/rules/rules.ts`, renseignez `effectiveTo` sur la règle actuelle. Ajoutez la nouvelle avec un
   **nouvel identifiant** et son `effectiveFrom`.
3. Ajoutez ou mettez à jour la source dans `legal-references.ts`, avec `checkedOn`.
4. Mettez dans `TAX_RULES_VERSION` le jour du changement.
5. Ajoutez des tests pour le dernier jour de l’ancienne règle et le premier jour de la nouvelle. Ne changez
   jamais le résultat attendu pour une date passée, sauf s’il était faux : dites-le alors dans la pull request.
6. Utilisez le type de commit `feat(tax)` pour une nouvelle règle, ou `fix(tax)` pour une correction.
7. Terminez la description de la pull request par un paragraphe destiné aux utilisateurs, en anglais. Le
   journal des modifications le reprend, et rien d’autre de la description :

   ```txt
   BREAKING CHANGE: who gets which answer instead of which one, from which date. Source: its address.
   What to do: for example, review the subscriptions of these customers.
   ```

Le nouveau taux d’un État membre suit les mêmes étapes, dans `rates.ts`.

## Dates à surveiller

Une fois par mois, un workflow compare nos taux avec la base européenne, deux mois à l’avance, et ouvre les
sources que nous citons. Il ne crée un ticket que si quelque chose a changé, et ne modifie jamais une règle.
Chaque mois de janvier, il demande aussi à une personne de lire la loi de finances.

| Quand | Quoi |
|---|---|
| Chaque année en janvier et en juillet | Les taux des États membres, dans la base européenne |
| Fin décembre | La loi de finances française |
| 1er septembre 2027 | Les PME et les microentreprises doivent émettre des factures électroniques |
| À sa publication | Toute nouvelle version des spécifications externes de l’administration |

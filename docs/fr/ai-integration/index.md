---
title: Agents IA
description: Donner à un agent de code tout ce qu’il faut pour intégrer stripe-france sans rien inventer.
---

# Agents IA

Un agent de code comme Claude Code, Codex ou Cursor peut intégrer la bibliothèque avec cette documentation. Tout
ce qui suit est produit à partir des mêmes pages que ce site.

| Ressource | Usage |
|---|---|
| [`/llms.txt`](https://alk-innovations.github.io/stripe-france/llms.txt) | Liste des pages, pour choisir lesquelles lire (en anglais) |
| [`/llms-full.txt`](https://alk-innovations.github.io/stripe-france/llms-full.txt) | Toutes les pages dans un seul fichier (en anglais) |
| N’importe quelle page avec `.md` à la fin | La page en Markdown, comme [`/fr/vat/engine.md`](https://alk-innovations.github.io/stripe-france/fr/vat/engine.md) |
| Les types du paquet | Chaque export a sa documentation |
| [Le skill](#install-the-skill) | Une méthode, étape par étape, avec ses contrôles |

## Installer le skill {#install-the-skill}

Le [skill `stripe-france`](https://github.com/alk-innovations/stripe-france/tree/main/skills/stripe-france) suit
le format ouvert [Agent Skills](https://agentskills.io/). C’est un dossier de fichiers Markdown.

Avec l’outil [`skills`](https://github.com/vercel-labs/skills), pour Claude Code, Codex, Cursor et d’autres :

```sh
npx skills add alk-innovations/stripe-france
```

Ou copiez-le depuis le paquet installé. Pour Claude Code :

```sh
mkdir -p .claude/skills
cp -R node_modules/@alk-innovations/stripe-france/skills/stripe-france .claude/skills/
```

Codex et Cursor lisent plutôt `.agents/skills`.

Demandez ensuite, par exemple :

> Utilise le skill stripe-france pour facturer la bonne TVA à nos clients de Guadeloupe et de Monaco.

## Repères pour l’agent

<!--@include: ../../.generated/fr/package-facts.md-->

## Erreurs fréquentes

| Erreur | À faire |
|---|---|
| Prendre un client sans numéro de TVA pour un particulier | Passer `type` et `vatStatus`. La bibliothèque demande ce qui manque quand cela compte. |
| Remplacer une décision non déterminée par 0 % | S’arrêter et montrer `message`. L’absence de taux n’est pas un taux de 0 %. |
| Lire `rate` avant `status` | Tester d’abord `status === 'determined'` |
| Analyser le corps du webhook avant `receive` | Passer les octets bruts |
| Envoyer la facture pendant la requête du webhook | Enregistrer l’événement, puis passer par un worker |
| Utiliser les stockages en mémoire en production | Utiliser ceux de PostgreSQL |
| Appeler directement `submitInvoice` d’un fournisseur | `billing.invoices.submit`, qui évite les doublons |
| Réessayer à l’aveugle après `SUBMISSION_OUTCOME_UNKNOWN` | Rappeler la même méthode : elle interroge d’abord la plateforme |
| Activer `automatic_tax` avec un Tax Rate | En choisir un, et vérifier avec `assertOneTaxSystem` |
| Décider à nouveau pour une facture passée | Conserver la décision avec la facture |

## Vérifier le travail

1. Vérifier les types. Un export qui n’existe pas échoue ici.
2. Lancer des tests avec des données inventées : un client en Guadeloupe, un à Monaco, une association sans statut
   de TVA, le même webhook deux fois.
3. Lancer [`plan`](../stripe/subscriptions.md) sur des abonnements de test, et lire le résultat.
4. Utiliser les clés de test de Stripe et le bac à sable de la plateforme. Un agent ne doit pas avoir les clés de
   production.
5. Faire relire la configuration du vendeur par une personne.

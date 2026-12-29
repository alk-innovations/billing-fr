---
title: Sécurité et vie privée
description: Où vont vos données, ce que la bibliothèque ne fait jamais, et comment signaler une vulnérabilité.
---

# Sécurité et vie privée

## Signaler une vulnérabilité

N’ouvrez pas d’issue publique. Utilisez le
[signalement privé de vulnérabilité](https://github.com/alk-innovations/stripe-france/security/advisories/new)
de GitHub.

## Ce que fait la bibliothèque

- Elle n’écrit jamais de logs. Des hooks comme `onFailure` et `onRequest` vous permettent de le faire, sans
  donnée client.
- Ses messages d’erreur ne contiennent ni donnée client ni secret. Seulement des codes et des identifiants.
- Elle n’a pas de télémétrie, et ne fait aucune requête que vous n’avez pas demandée.
- Elle ne lit jamais les variables d’environnement. C’est votre code qui passe les secrets.
- Chaque requête a une durée maximale.
- Les données de test et de production restent séparées : une facture de test ne peut pas atteindre la
  plateforme de production, et l’inverse est refusé aussi.

## Ce que vous devez faire

- Gardez les secrets de Stripe et de la plateforme hors du code, et utilisez un secret de webhook différent
  par environnement.
- N’écrivez dans vos logs ni `cause`, ni la facture, ni le `message` d’un événement : ils peuvent contenir des
  données client.
- Échappez le `message` d’un événement de facture avant de l’afficher : le client l’a peut-être écrit.
- Limitez l’accès aux tables. Elles contiennent des identifiants Stripe.

## Données personnelles

| Donnée | Où elle va | Conservée par la bibliothèque |
|---|---|---|
| Nom, adresse et identifiants des clients professionnels | La plateforme, dans la facture | Non |
| Numéro de TVA | VIES | Non. La décision que vous stockez dit seulement « valide » ou « invalide » |
| Territoire et statut du client | La décision que vous stockez | Non |
| Données des particuliers | Nulle part : seuls des montants sont déclarés | Non |

Une facture à un entrepreneur individuel contient des données personnelles. Inscrivez la plateforme dans votre
registre des activités de traitement, et vérifiez votre contrat avec elle. Ces mesures ne suffisent pas, à
elles seules, à vous rendre conforme au RGPD.

## Chaîne d’approvisionnement

- Le paquet n’a aucune dépendance à l’exécution.
- Les versions sont construites et publiées par GitHub Actions, sans jeton stocké, avec une attestation de
  provenance. Vérifiez-la avec `npm audit signatures`.

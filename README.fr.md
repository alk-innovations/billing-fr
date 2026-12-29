<div align="center">
  <img src="docs/public/logo.svg" alt="" width="72" height="72">
  <h1>stripe-france</h1>
  <p><strong>TVA française et facturation électronique pour Stripe Billing.</strong></p>
  <p>
    <a href="https://alk-innovations.github.io/stripe-france/fr/">Documentation</a> ·
    <a href="https://alk-innovations.github.io/stripe-france/fr/guide/quickstart">Démarrage rapide</a> ·
    <a href="https://alk-innovations.github.io/stripe-france/fr/ai-integration/">Agents IA</a> ·
    <a href="README.md">English</a>
  </p>
</div>

Stripe Tax ne calcule pas la TVA des clients situés à Monaco ou outre-mer, et Stripe n’envoie pas les
factures électroniques que la France exige. Cette bibliothèque TypeScript fait les deux, à côté des
abonnements Stripe que vous avez déjà.

> [!NOTE]
> Projet indépendant, maintenu par la communauté. Ni affilié, ni approuvé, ni maintenu par Stripe ou par
> l’administration fiscale française.

## Installer

```sh
npm install @alk-innovations/stripe-france stripe
```

La première version est en préparation : elle n’est **pas encore sur npm**.

## Décider la TVA d’une vente

```ts run
import { resolveTax } from '@alk-innovations/stripe-france/tax';

const decision = resolveTax({
  seller: { country: 'FR', vatStatus: 'taxable' },
  customer: { type: 'company', address: { country: 'FR', postalCode: '97110' } }, // Pointe-à-Pitre
  serviceType: 'saas',
  transactionDate: '2026-12-29',
});

if (decision.status === 'determined') {
  console.log(decision.rate, decision.ruleId);
  // 8.5 overseas-business
}
```

`resolveTax` est une fonction pure : ni compte, ni requête. S’il manque une information, elle dit
laquelle. Elle ne se rabat jamais sur 0 % ou 20 %.

Avec Stripe, la même décision corrige un abonnement, puis devient une facture électronique :

```ts
const plan = await billing.subscriptions.plan('sub_123', decision); // reads, changes nothing
if (plan.status === 'change') await billing.subscriptions.apply(plan);

const prepared = await billing.invoices.prepare('in_123', { decision }); // maps and checks
if (prepared.status === 'ready') await billing.invoices.submit(prepared); // sends it once
```

`billing` se [configure une fois](https://alk-innovations.github.io/stripe-france/fr/stripe/configuration).
Chaque partie peut aussi s’utiliser seule.

## Ce qu’elle fait

| Partie | Import | Rôle |
|---|---|---|
| TVA | `/tax` | Décide le régime, le taux et la mention à porter sur la facture, avec les textes officiels |
| Stripe | `/stripe` | Réutilise les Tax Rates, relit les abonnements avant de les modifier |
| Factures | `/invoicing` | Transforme factures et avoirs Stripe en fichiers CII vérifiés, et envoie chacun une seule fois |
| Déclarations | `/reporting` | Dit ce qui doit être transmis à l’administration fiscale, et quand |
| Webhooks | `/webhooks` | Vérifie, enregistre et traite les événements une seule fois, même dans le désordre |
| Stockage | `/postgres` | Conserve webhooks et envois dans PostgreSQL |
| Plateforme | `/superpdp` | Se connecte à SUPER PDP. **Expérimental** : jamais essayé avec un compte |

```mermaid
flowchart LR
  Stripe -- webhooks signés --> Inbox
  subgraph app [Votre application]
    Inbox[Événements reçus] --> Worker[Votre worker]
    Worker --> VAT[Décision de TVA]
    Worker --> Invoice[Facture vérifiée]
  end
  VAT -- Tax Rates --> Stripe
  Invoice -- une seule fois --> Platform[Plateforme agréée]
  Platform --> Customer[Client]
  Platform --> Administration[Administration fiscale]
```

## Couverture

| Client situé | Entreprise | Particulier |
|---|---|---|
| France métropolitaine, Corse, Monaco | 20 % | 20 % |
| Guadeloupe, Martinique, La Réunion | 8,5 % | 8,5 % |
| Guyane, Mayotte | Pas de TVA | Pas de TVA |
| Saint-Barthélemy, Saint-Martin, Saint-Pierre-et-Miquelon, Polynésie française, Wallis-et-Futuna, Nouvelle-Calédonie, Terres australes | Pas de TVA française | Pas de TVA française |
| Autre État membre de l’Union | Autoliquidation | TVA de la France ou de leur pays |
| Hors de l’Union européenne | Pas de TVA française | Pas de TVA française |

Les clients peuvent être des sociétés, des entrepreneurs individuels, des associations, des organismes
publics, des particuliers et des entreprises en franchise de TVA. Une association n’est jamais prise
d’office pour un particulier.
[Voir tous les cas](https://alk-innovations.github.io/stripe-france/fr/guide/supported-scenarios).

## Prérequis

| | Pris en charge |
|---|---|
| Node.js | 22, 24, 26 |
| SDK Stripe | 18 à 23 |
| Modules | ESM et CommonJS |
| TypeScript | Types inclus, aucun `any` dans l’API publique |
| Frameworks | Tous. [Exemples](examples/webhooks) pour Node.js, Express, Fastify, NestJS et Next.js |
| Dépendances | Aucune. `stripe` est une peer dependency |

## Limites

- **Vendeurs établis en France métropolitaine**, qui facturent la TVA, pour des logiciels et des
  services. Les autres reçoivent un refus explicite.
- **Version 0.x** : l’API peut changer entre deux versions mineures.
- **Pas une plateforme agréée.** Il vous faut un contrat avec l’une d’elles pour envoyer vos factures.
- **Jamais essayée avec un vrai compte**, ni Stripe ni SUPER PDP. Les requêtes sont testées contre leurs
  spécifications publiées.
- Factures électroniques en euros uniquement.

[Lire toutes les limites](https://alk-innovations.github.io/stripe-france/fr/guide/limitations).

Cette bibliothèque ne donne pas de conseil fiscal. Chaque décision cite sa source : faites confirmer
votre configuration par votre expert-comptable.

## Contribuer

[Signalez une décision de TVA erronée](https://github.com/alk-innovations/stripe-france/issues/new?template=tax-rule.yml),
avec un texte officiel, ou lisez le [guide de contribution](CONTRIBUTING.md) (en anglais). Signalez les
failles de sécurité [en privé](SECURITY.md).

Maintenu par [ALK Innovations](https://github.com/alk-innovations). [Licence MIT](LICENSE).

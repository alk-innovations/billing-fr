<div align="center">
  <img src="docs/public/logo.svg" alt="" width="72" height="72">
  <h1>Billing FR</h1>
  <p><strong>Boîte à outils TypeScript open source pour la TVA française, la facturation électronique et l’e-reporting.</strong></p>
  <p>
    <a href="https://alk-innovations.github.io/billing-fr/fr/">Documentation</a> ·
    <a href="https://alk-innovations.github.io/billing-fr/fr/guide/quickstart">Démarrage rapide</a> ·
    <a href="https://alk-innovations.github.io/billing-fr/fr/ai-integration/">Agents IA</a> ·
    <a href="README.md">English</a>
  </p>
</div>

Billing FR ajoute les règles françaises à la facturation que vous avez déjà. La bibliothèque :

- **décide la TVA** d’une vente en France, à Monaco, outre-mer, dans l’Union européenne et au-delà, et cite la
  source officielle ;
- **transforme les factures Stripe en factures électroniques françaises**, les contrôle, et envoie chacune une
  seule fois ;
- **indique ce qu’il faut déclarer** à l’administration fiscale, et quand.

Elle [remplace Stripe Tax](https://alk-innovations.github.io/billing-fr/fr/stripe/migration) pour vendre en France
et dans l’Union européenne. Stripe Tax ne facture aucune TVA aux clients de Monaco et d’outre-mer, même là où
elle est due, et Stripe n’envoie pas les factures électroniques que la France exige. Vos abonnements Stripe ne
bougent pas. Le calcul de la TVA fonctionne aussi sans Stripe.

> [!NOTE]
> Projet indépendant, maintenu par la communauté. Ni affilié, ni approuvé, ni maintenu par Stripe ou par
> l’administration fiscale française.

## Installer

```sh
npm install @alk-innovations/billing-fr
```

## Décider la TVA d’une vente

Sans Stripe, sans compte et sans base de données :

```ts run
import { resolveVat } from '@alk-innovations/billing-fr/tax';

const decision = resolveVat({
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

`resolveVat` est une fonction pure : elle ne fait aucune requête. S’il manque une information, elle dit
laquelle. Elle ne se rabat jamais sur 0 % ou 20 %.

## Avec Stripe

`npm install stripe`, puis corrigez la TVA d’un abonnement existant :

```ts
import { StripeAdapter } from '@alk-innovations/billing-fr/stripe';
import { resolveVat } from '@alk-innovations/billing-fr/tax';

const adapter = new StripeAdapter({ stripe });

const decision = resolveVat({
  seller: { country: 'FR', vatStatus: 'taxable' },
  customer: await adapter.customer('cus_123', { type: 'company' }), // reads the address and VAT number
  serviceType: 'saas',
  transactionDate: new Date(),
});

const plan = await adapter.subscriptions.plan('sub_123', decision); // reads, changes nothing
if (plan.status === 'change') await adapter.subscriptions.apply(plan);
```

## Avec SUPER PDP

La même décision transforme une facture Stripe en facture électronique, envoyée par une plateforme agréée :

```ts
import { BillingFR } from '@alk-innovations/billing-fr';
import { SuperPdpProvider } from '@alk-innovations/billing-fr/superpdp';

const billing = new BillingFR({
  stripe,
  seller: { country: 'FR', vatStatus: 'taxable' },
  tax: { managedBy: 'library' },
  invoicing: {
    seller, // what your invoices say about you
    companySize: 'small',
    provider: new SuperPdpProvider({ clientId, clientSecret, environment: 'sandbox' }),
    store, // remembers what was sent, for example in PostgreSQL
  },
});

if (decision.status === 'determined') {
  const prepared = await billing.invoices.prepare('in_123', { decision }); // maps and checks
  if (prepared.status === 'ready') await billing.invoices.submit(prepared); // sends it once
}
```

[Configurez chaque partie](https://alk-innovations.github.io/billing-fr/fr/stripe/configuration), ou n’utilisez que
celle dont vous avez besoin.

## Ce qu’elle fait

| Partie | Import | Rôle |
|---|---|---|
| TVA | `/tax` | Décide le régime, le taux et la mention à porter sur la facture, avec les textes officiels |
| Stripe | `/stripe` | Réutilise les Tax Rates, relit les abonnements avant de les modifier |
| Factures | `/invoicing` | Transforme factures et avoirs Stripe en fichiers CII vérifiés, et envoie chacun une seule fois |
| Déclarations | `/reporting` | Dit ce qui doit être transmis à l’administration fiscale, et quand. Additionne vos déclarations de TVA |
| Webhooks | `/webhooks` | Vérifie, enregistre et traite les événements une seule fois, même dans le désordre |
| Stockage | `/postgres` | Conserve webhooks et envois dans PostgreSQL |
| Plateforme | `/superpdp` | Se connecte à SUPER PDP. Essayé dans son bac à sable, pas encore en production |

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
| France européenne, Monaco | 20 % | 20 % |
| Guadeloupe, Martinique, La Réunion | 8,5 % | 8,5 % |
| Guyane, Mayotte | Pas de TVA | Pas de TVA |
| Saint-Barthélemy, Saint-Martin, Saint-Pierre-et-Miquelon, Polynésie française, Wallis-et-Futuna, Nouvelle-Calédonie, Terres australes | Pas de TVA française | Pas de TVA française |
| Autre État membre de l’Union | Autoliquidation | TVA de la France ou de leur pays |
| Hors de l’Union européenne | Pas de TVA française | Pas de TVA française |

Les clients peuvent être des sociétés, des entrepreneurs individuels, des associations, des organismes
publics, des particuliers et des entreprises en franchise de TVA. Une association n’est jamais prise
d’office pour un particulier.
[Voir tous les cas](https://alk-innovations.github.io/billing-fr/fr/guide/supported-scenarios).

### Quand il faut une personne

Certaines réponses ne sont pas un taux, et `status` le dit :

| `status` | Quand |
|---|---|
| `missing_information` | L’adresse est incomplète, un numéro de TVA n’a pas été vérifié, ou personne n’a dit si une association facture la TVA |
| `manual_review` | Le numéro de TVA vient d’un autre pays que l’adresse, les indices de localisation se contredisent, ou un taux régional de l’Union peut s’appliquer |
| `unsupported` | Un autre type de vendeur, des biens, ou une vente à taux réduit |

Trois sortes de ventes demandent aussi une personne avant d’être déclarées, car aucun texte officiel ne tranche :
les entreprises à Monaco, les organismes publics, et les particuliers taxés dans un autre État membre.

## Prérequis

| | Pris en charge |
|---|---|
| Node.js | 22, 24, 26 |
| SDK Stripe | 18 à 23, pour la partie Stripe seulement |
| Modules | ESM et CommonJS |
| TypeScript | Types inclus, aucun `any` dans l’API publique |
| Frameworks | Tous. [Exemples](examples/webhooks) pour Node.js, Express, Fastify, NestJS et Next.js |
| Dépendances | Aucune. `stripe` est une peer dependency facultative |

## Limites

- **Vendeurs établis en France européenne** (Hexagone et Corse), qui facturent la TVA, pour des logiciels et des
  services. Les autres reçoivent un refus explicite.
- **Version 0.x** : l’API peut changer entre deux versions mineures.
- **Pas une plateforme agréée.** Il vous faut un contrat avec l’une d’elles pour envoyer vos factures.
- **Rien n’a encore été envoyé en production.** La TVA, les factures et SUPER PDP sont testés dans les vrais bacs à
  sable de Stripe et de SUPER PDP, avec des clients inventés.
- **Les déclarations de TVA sont calculées, pas déposées**, et seulement pour vos ventes.
- Factures électroniques en euros uniquement.

[Lire toutes les limites](https://alk-innovations.github.io/billing-fr/fr/guide/limitations).

Cette bibliothèque ne donne pas de conseil fiscal. Chaque décision cite sa source : faites confirmer
votre configuration par votre expert-comptable.

## Contribuer

[Signalez une décision de TVA erronée](https://github.com/alk-innovations/billing-fr/issues/new?template=tax-rule.yml),
avec un texte officiel, ou lisez le [guide de contribution](CONTRIBUTING.md) (en anglais). Signalez les
failles de sécurité [en privé](SECURITY.md).

Maintenu par [ALK Innovations](https://github.com/alk-innovations). [Licence MIT](LICENSE).

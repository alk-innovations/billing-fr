import type { DefaultTheme } from 'vitepress';
import apiSidebar from '../reference/api/typedoc-sidebar.json' with { type: 'json' };

type Label = readonly [en: string, fr: string];
interface Section {
  readonly title: Label;
  readonly pages: readonly (readonly [path: string, label: Label])[];
}

const SECTIONS: readonly Section[] = [
  {
    title: ['Getting started', 'Premiers pas'],
    pages: [
      ['guide/introduction', ['Introduction', 'Introduction']],
      ['guide/installation', ['Installation', 'Installation']],
      ['guide/quickstart', ['Quickstart', 'Démarrage rapide']],
      ['guide/architecture', ['Architecture', 'Architecture']],
      ['guide/supported-scenarios', ['Supported scenarios', 'Cas pris en charge']],
      ['guide/limitations', ['Limitations', 'Limites']],
    ],
  },
  {
    title: ['VAT', 'TVA'],
    pages: [
      ['vat/engine', ['VAT decisions', 'Décisions de TVA']],
      ['vat/customers', ['Customers and associations', 'Clients et associations']],
      ['vat/france-monaco', ['France and Monaco', 'France et Monaco']],
      ['vat/overseas', ['Overseas territories', 'Outre-mer']],
      ['vat/european-union', ['European Union', 'Union européenne']],
      ['vat/outside-eu', ['Outside the EU', 'Hors de l’Union']],
      ['vat/vat-numbers', ['VAT numbers', 'Numéros de TVA']],
      ['vat/rules-over-time', ['Rules over time', 'Règles dans le temps']],
    ],
  },
  {
    title: ['Stripe', 'Stripe'],
    pages: [
      ['stripe/configuration', ['Configuration', 'Configuration']],
      ['stripe/checkout', ['Checkout and new subscriptions', 'Checkout et nouveaux abonnements']],
      ['stripe/customers', ['Customers', 'Clients']],
      ['stripe/subscriptions', ['Existing subscriptions', 'Abonnements existants']],
      ['stripe/renewals', ['Renewals and invoices', 'Renouvellements et factures']],
      ['stripe/migration', ['Replacing Stripe Tax', 'Remplacer Stripe Tax']],
      ['stripe/tax-rates', ['Tax rates', 'Taux de TVA']],
      ['stripe/webhooks', ['Webhooks and idempotency', 'Webhooks et idempotence']],
    ],
  },
  {
    title: ['Electronic invoicing', 'Facturation électronique'],
    pages: [
      ['invoicing/reform', ['The French reform', 'La réforme']],
      ['invoicing/routing', ['Routing', 'Aiguillage']],
      ['invoicing/invoices', ['Invoices and credit notes', 'Factures et avoirs']],
      ['invoicing/submission', ['Submission and life cycle', 'Envoi et cycle de vie']],
      ['invoicing/superpdp', ['SUPER PDP', 'SUPER PDP']],
    ],
  },
  {
    title: ['E-reporting', 'E-reporting'],
    pages: [
      ['reporting/sales', ['Reporting sales', 'Déclarer les ventes']],
      ['reporting/payments', ['Reporting payments', 'Déclarer les paiements']],
      ['reporting/periods', ['Periods and deadlines', 'Périodes et échéances']],
      ['reporting/vat-returns', ['VAT returns', 'Déclarations de TVA']],
    ],
  },
  {
    title: ['Integrations', 'Intégrations'],
    pages: [
      ['integrations/frameworks', ['Frameworks', 'Frameworks']],
      ['integrations/postgresql', ['PostgreSQL', 'PostgreSQL']],
      ['integrations/workers', ['Background worker', 'Tâches de fond']],
      ['ai-integration/', ['AI agents', 'Agents IA']],
    ],
  },
  {
    title: ['Reference', 'Référence'],
    pages: [
      ['reference/errors', ['Errors and issues', 'Erreurs et problèmes']],
      ['reference/providers', ['Providers', 'Fournisseurs']],
      ['reference/regulatory-sources', ['Rules and sources', 'Règles et sources']],
    ],
  },
  {
    title: ['Project', 'Projet'],
    pages: [
      ['project/roadmap', ['Roadmap', 'Feuille de route']],
      ['project/tax-rules', ['How rules are maintained', 'Maintenance des règles']],
      ['project/security', ['Security and privacy', 'Sécurité et vie privée']],
    ],
  },
];

const API = 'reference/api/';

export type Locale = 'en' | 'fr';
const prefixOf = (locale: Locale) => (locale === 'fr' ? '/fr/' : '/');
const pick = (label: Label, locale: Locale) => label[locale === 'fr' ? 1 : 0];

/** Pages in reading order, without a language prefix. */
export const PAGES = SECTIONS.flatMap(({ pages }) => pages.map(([path]) => path));

/** Section of each page, in English. */
export const SECTION_TITLES: ReadonlyMap<string, string> = new Map(
  SECTIONS.flatMap(({ title, pages }) => pages.map(([path]) => [path, title[0]] as const)),
);

export function sidebarOf(locale: Locale): DefaultTheme.SidebarMulti {
  const guide: DefaultTheme.SidebarItem[] = SECTIONS.map(({ title, pages }) => ({
    text: pick(title, locale),
    collapsed: false,
    items: pages.map(([path, label]) => ({
      text: pick(label, locale),
      link: `${prefixOf(locale)}${path}`,
    })),
  }));
  const french = locale === 'fr';
  const api = `${prefixOf(locale)}${API}`;
  guide.at(-2)?.items?.push({ text: french ? 'API (en anglais)' : 'API', link: api });
  return {
    [prefixOf(locale)]: guide,
    [api]: [
      {
        text: french ? 'Retour au guide' : 'Back to the guide',
        link: `${prefixOf(locale)}guide/introduction`,
      },
      { text: french ? 'Vue d’ensemble' : 'Overview', link: api },
      ...localized(apiSidebar, locale),
    ],
  };
}

const localized = (items: DefaultTheme.SidebarItem[], locale: Locale): DefaultTheme.SidebarItem[] =>
  items.map((item) => ({
    ...item,
    ...(item.link && { link: `${prefixOf(locale)}${item.link.slice(1)}` }),
    ...(item.items && { items: localized(item.items, locale) }),
  }));

export function navOf(locale: Locale, version: string): DefaultTheme.NavItem[] {
  const prefix = prefixOf(locale);
  const repository = 'https://github.com/alk-innovations/billing-fr';
  const text = (en: string, fr: string) => (locale === 'fr' ? fr : en);
  return [
    {
      text: text('Guide', 'Guide'),
      link: `${prefix}guide/introduction`,
      activeMatch: '/(guide|vat|stripe|invoicing|reporting|integrations|project)/',
    },
    {
      text: text('Reference', 'Référence'),
      link: `${prefix}reference/errors`,
      activeMatch: '/reference/',
    },
    { text: text('AI agents', 'Agents IA'), link: `${prefix}ai-integration/` },
    {
      text: version === '0.0.0' ? text('Unreleased', 'Non publié') : `v${version}`,
      items: [
        { text: 'Changelog', link: `${repository}/blob/main/CHANGELOG.md` },
        {
          text: text('Contributing', 'Contribuer'),
          link: `${repository}/blob/main/CONTRIBUTING.md`,
        },
        { text: text('Governance', 'Gouvernance'), link: `${repository}/blob/main/GOVERNANCE.md` },
        { text: text('License', 'Licence'), link: `${repository}/blob/main/LICENSE` },
      ],
    },
  ];
}

import type { CalendarDate } from '../../core/dates.ts';
import type { DeterminedReasonCode, ServiceType, TaxNoticeCode } from '../decision.ts';
import type { FrenchTerritoryCode, Territory } from '../territories/territories.ts';
import type { LegalReferenceId } from './legal-references.ts';

/** Version of the rule set. It changes with any rule, rate or reference. */
export const TAX_RULES_VERSION = '2026-12-29';

/** Territories that share the same rules for services. */
export type TerritoryGroup =
  | 'metropolitan_france'
  | 'monaco'
  /** Guadeloupe, Martinique, Réunion: French VAT with its own rates. */
  | 'overseas_with_vat'
  /** French Guiana, Mayotte: French departments where VAT does not apply. */
  | 'overseas_without_vat'
  /** Territories with their own tax system, such as New Caledonia. */
  | 'overseas_autonomous'
  | 'eu'
  | 'outside_eu';

const FRENCH_GROUPS: Readonly<Record<FrenchTerritoryCode, TerritoryGroup>> = {
  FR: 'metropolitan_france',
  'FR-20R': 'metropolitan_france',
  GP: 'overseas_with_vat',
  MQ: 'overseas_with_vat',
  RE: 'overseas_with_vat',
  GF: 'overseas_without_vat',
  YT: 'overseas_without_vat',
  BL: 'overseas_autonomous',
  MF: 'overseas_autonomous',
  PM: 'overseas_autonomous',
  PF: 'overseas_autonomous',
  NC: 'overseas_autonomous',
  WF: 'overseas_autonomous',
  TF: 'overseas_autonomous',
};

/** Group of a territory. */
export function territoryGroup(territory: Territory): TerritoryGroup {
  switch (territory.kind) {
    case 'french':
      return FRENCH_GROUPS[territory.code];
    case 'monaco':
      return 'monaco';
    case 'eu':
      return 'eu';
    case 'eu_special':
    case 'non_eu':
      return 'outside_eu';
  }
}

/** A sentence for the invoice, with its last day of use. */
export interface RuleMention {
  readonly text: string;
  readonly basis: 'required' | 'recommended' | 'suggested';
  readonly source: LegalReferenceId;
  readonly until?: CalendarDate;
  /** Only for an electronic service sold to a non-taxable customer. */
  readonly onlyForElectronicServicesToConsumers?: true;
}

/** A VAT rule. Rules are data: the engine only selects one. */
export interface TaxRule {
  /** Stable identifier. Never reused. */
  readonly id: string;
  readonly description: string;
  readonly effectiveFrom: CalendarDate;
  /** Last day of effect. A rule that changes is ended here, never edited. */
  readonly effectiveTo: CalendarDate | null;
  /** Conditions. A condition that is absent accepts everything. */
  readonly when: {
    readonly territory: TerritoryGroup;
    readonly customer?: 'taxable' | 'non_taxable';
    readonly service?: ServiceType;
    readonly euConsumerSales?: 'france' | 'customer_country';
    readonly overseasConsumerRate?: 'local' | 'metropolitan';
  };
  readonly outcome: {
    readonly treatment: 'taxable' | 'reverse_charge' | 'outside_scope';
    /** A percentage, the standard rate of the customer's member state, or no VAT. */
    readonly rate: number | 'customer_country' | null;
    /** Territory whose VAT is charged. */
    readonly jurisdiction: 'FR' | 'customer' | null;
    readonly liableParty: 'seller' | 'customer' | null;
    readonly reasonCode: DeterminedReasonCode;
  };
  readonly mentions?: readonly RuleMention[];
  readonly notices?: readonly TaxNoticeCode[];
  readonly legalReferences: readonly LegalReferenceId[];
}

/** 20% in metropolitan France and the split rates overseas: CGI, art. 278 and 296 as of 2014. */
const SINCE_2014 = '2014-01-01';
/** Start of the One Stop Shop and of the current rules for electronic services. */
const SINCE_OSS = '2021-07-01';
/** Start of the CIBS, which replaces the CGI for VAT. */
const SINCE_CIBS = '2027-01-01';
const BEFORE_CIBS = '2026-12-31';
/** Invoices may cite the CGI until then: BOI-RES-TVA-000253, 3.1. */
const CGI_ON_INVOICES_UNTIL = '2028-06-30';

const DOMESTIC = {
  treatment: 'taxable',
  rate: 20,
  jurisdiction: 'FR',
  liableParty: 'seller',
} as const;
const OVERSEAS = {
  treatment: 'taxable',
  rate: 8.5,
  jurisdiction: 'customer',
  liableParty: 'seller',
  reasonCode: 'OVERSEAS_RATE',
} as const;
const NO_VAT = {
  treatment: 'outside_scope',
  rate: null,
  jurisdiction: null,
  liableParty: null,
} as const;

const ELECTRONIC_SERVICE: RuleMention = {
  text: 'Service fourni par voie électronique',
  basis: 'required',
  source: 'bofip-decla-30-20-20-10',
  onlyForElectronicServicesToConsumers: true,
};
const NOT_LOCATED_IN_FRANCE_BUSINESS: RuleMention = {
  text: 'TVA non applicable – art. 259-1 du CGI',
  basis: 'recommended',
  source: 'impots-services-between-businesses',
  until: CGI_ON_INVOICES_UNTIL,
};
const NOT_LOCATED_IN_FRANCE_CONSUMER: RuleMention = {
  text: 'TVA non applicable – art. 259 B du CGI',
  basis: 'suggested',
  source: 'cgi-259-b',
  until: CGI_ON_INVOICES_UNTIL,
};
const VAT_NOT_APPLICABLE_OVERSEAS: RuleMention = {
  text: 'TVA non applicable – art. 294, 1 du CGI',
  basis: 'suggested',
  source: 'cgi-294',
  until: CGI_ON_INVOICES_UNTIL,
};

/**
 * The VAT rules, for a seller established in metropolitan France.
 *
 * To change one, end it with `effectiveTo` and add another with the next day as `effectiveFrom`.
 * See https://alk-innovations.github.io/stripe-france/project/tax-rules.
 */
export const TAX_RULES: readonly TaxRule[] = [
  {
    id: 'fr-metropolitan',
    description: 'Customer in metropolitan France or Corsica: 20%.',
    effectiveFrom: SINCE_2014,
    effectiveTo: null,
    when: { territory: 'metropolitan_france' },
    outcome: { ...DOMESTIC, reasonCode: 'DOMESTIC_SALE' },
    mentions: [ELECTRONIC_SERVICE],
    legalReferences: [
      'cgi-259',
      'cgi-259-d',
      'cgi-278',
      'cgi-283',
      'cibs-l211-92',
      'cibs-l211-146',
      'cibs-l213-151',
      'cibs-l215-2',
    ],
  },
  {
    id: 'monaco',
    description:
      'Customer in Monaco: 20%, charged by the seller. Monaco counts as metropolitan France, so there is no reverse charge.',
    effectiveFrom: SINCE_2014,
    effectiveTo: null,
    when: { territory: 'monaco' },
    outcome: { ...DOMESTIC, reasonCode: 'MONACO_TREATED_AS_FRANCE' },
    mentions: [ELECTRONIC_SERVICE],
    legalReferences: [
      'directive-7',
      'bofip-champ-20-10',
      'bofip-decla-10-10-20',
      'cgi-278',
      'cibs-l112-4-2',
      'cibs-l213-151',
      'cibs-l215-2',
    ],
  },
  {
    id: 'overseas-business',
    description:
      'Business in Guadeloupe, Martinique or Réunion: 8.5%, charged by the seller. For services, these departments are not third territories, so there is no reverse charge.',
    effectiveFrom: SINCE_2014,
    effectiveTo: null,
    when: { territory: 'overseas_with_vat', customer: 'taxable' },
    outcome: OVERSEAS,
    legalReferences: [
      'cgi-259',
      'cgi-296',
      'bofip-geo-20-40-business',
      'bofip-decla-10-10-20',
      'cibs-l211-7',
      'cibs-l211-92',
      'cibs-l213-151',
      'cibs-l215-2',
    ],
  },
  {
    id: 'overseas-consumer-local-rate',
    description:
      'Non-taxable customer in Guadeloupe, Martinique or Réunion: 8.5%, the local rate the tax administration accepts.',
    effectiveFrom: SINCE_OSS,
    effectiveTo: BEFORE_CIBS,
    when: {
      territory: 'overseas_with_vat',
      customer: 'non_taxable',
      service: 'saas',
      overseasConsumerRate: 'local',
    },
    outcome: OVERSEAS,
    mentions: [ELECTRONIC_SERVICE],
    notices: ['RATE_CHOSEN_BY_SELLER'],
    legalReferences: ['cgi-259-d', 'cgi-296', 'bofip-geo-20-40-consumer'],
  },
  {
    id: 'overseas-consumer-metropolitan-rate',
    description:
      'Non-taxable customer in Guadeloupe, Martinique or Réunion, when the seller applies its own rate: 20%.',
    effectiveFrom: SINCE_OSS,
    effectiveTo: BEFORE_CIBS,
    when: {
      territory: 'overseas_with_vat',
      customer: 'non_taxable',
      service: 'saas',
      overseasConsumerRate: 'metropolitan',
    },
    outcome: { ...DOMESTIC, reasonCode: 'DOMESTIC_SALE' },
    mentions: [ELECTRONIC_SERVICE],
    notices: ['RATE_CHOSEN_BY_SELLER'],
    legalReferences: ['cgi-259-d', 'cgi-278', 'bofip-geo-20-40-consumer'],
  },
  {
    id: 'overseas-consumer',
    description:
      'Non-taxable customer in Guadeloupe, Martinique or Réunion: 8.5%, the rate of the place where the customer lives.',
    effectiveFrom: SINCE_CIBS,
    effectiveTo: null,
    when: { territory: 'overseas_with_vat', customer: 'non_taxable', service: 'saas' },
    outcome: OVERSEAS,
    mentions: [ELECTRONIC_SERVICE],
    legalReferences: ['cibs-l211-7', 'cibs-l211-146', 'cibs-l213-151', 'cibs-l215-2'],
  },
  {
    id: 'overseas-without-vat-business',
    description: 'Business in French Guiana or Mayotte: VAT does not apply there.',
    effectiveFrom: SINCE_2014,
    effectiveTo: null,
    when: { territory: 'overseas_without_vat', customer: 'taxable' },
    outcome: { ...NO_VAT, reasonCode: 'VAT_NOT_APPLICABLE_IN_TERRITORY' },
    mentions: [VAT_NOT_APPLICABLE_OVERSEAS],
    legalReferences: [
      'cgi-259',
      'cgi-294',
      'bofip-geo-20-40-business',
      'cibs-l211-7',
      'cibs-l211-92',
    ],
  },
  {
    id: 'overseas-without-vat-consumer',
    description: 'Non-taxable customer in French Guiana or Mayotte: VAT does not apply there.',
    effectiveFrom: SINCE_OSS,
    effectiveTo: null,
    when: { territory: 'overseas_without_vat', customer: 'non_taxable', service: 'saas' },
    outcome: { ...NO_VAT, reasonCode: 'VAT_NOT_APPLICABLE_IN_TERRITORY' },
    mentions: [VAT_NOT_APPLICABLE_OVERSEAS],
    notices: ['KEEP_LOCATION_EVIDENCE'],
    legalReferences: ['cgi-294', 'bofip-geo-20-40-consumer', 'cibs-l211-7', 'cibs-l211-146'],
  },
  {
    id: 'overseas-autonomous-business',
    description:
      'Business in Saint-Barthélemy, Saint-Martin, Saint-Pierre-et-Miquelon, French Polynesia, Wallis and Futuna, New Caledonia or the Southern Lands: no French VAT.',
    effectiveFrom: SINCE_OSS,
    effectiveTo: null,
    when: { territory: 'overseas_autonomous', customer: 'taxable' },
    outcome: { ...NO_VAT, reasonCode: 'VAT_NOT_APPLICABLE_IN_TERRITORY' },
    mentions: [{ ...NOT_LOCATED_IN_FRANCE_BUSINESS, basis: 'suggested' }],
    notices: ['FOREIGN_TAX_MAY_APPLY'],
    legalReferences: ['cgi-259', 'bofip-champ-20-10', 'cibs-l211-7', 'cibs-l211-92'],
  },
  {
    id: 'overseas-autonomous-consumer',
    description:
      'Non-taxable customer in a French territory with its own tax system: no French VAT.',
    effectiveFrom: SINCE_OSS,
    effectiveTo: null,
    when: { territory: 'overseas_autonomous', customer: 'non_taxable', service: 'saas' },
    outcome: { ...NO_VAT, reasonCode: 'VAT_NOT_APPLICABLE_IN_TERRITORY' },
    mentions: [NOT_LOCATED_IN_FRANCE_CONSUMER],
    notices: ['KEEP_LOCATION_EVIDENCE', 'FOREIGN_TAX_MAY_APPLY'],
    legalReferences: [
      'cgi-259-b',
      'bofip-champ-20-10',
      'bofip-champ-20-50-40-20',
      'cibs-l211-7',
      'cibs-l211-146',
    ],
  },
  {
    id: 'eu-business',
    description:
      'Business in another member state with a valid VAT number: the customer owes the VAT of its own country (reverse charge).',
    effectiveFrom: SINCE_OSS,
    effectiveTo: null,
    when: { territory: 'eu', customer: 'taxable' },
    outcome: {
      treatment: 'reverse_charge',
      rate: null,
      jurisdiction: 'customer',
      liableParty: 'customer',
      reasonCode: 'EU_REVERSE_CHARGE',
    },
    mentions: [{ text: 'Autoliquidation', basis: 'required', source: 'cgi-ann2-242-nonies-a' }],
    notices: ['BOTH_VAT_NUMBERS_ON_INVOICE', 'EU_SERVICES_DECLARATION'],
    legalReferences: [
      'directive-44',
      'directive-196',
      'regulation-18',
      'cgi-259',
      'bofip-champ-20-50-20',
      'bofip-decla-20-20-40',
      'cibs-l211-92',
    ],
  },
  {
    id: 'eu-consumer-small-seller',
    description:
      'Consumer in another member state, seller under the EUR 10,000 threshold: French VAT, 20%.',
    effectiveFrom: SINCE_OSS,
    effectiveTo: null,
    when: {
      territory: 'eu',
      customer: 'non_taxable',
      service: 'saas',
      euConsumerSales: 'france',
    },
    outcome: { ...DOMESTIC, reasonCode: 'EU_CONSUMER_TAXED_IN_FRANCE' },
    mentions: [ELECTRONIC_SERVICE],
    legalReferences: [
      'directive-58-59c',
      'cgi-259-d',
      'cgi-278',
      'bofip-champ-20-50-40-20',
      'cibs-l232-18',
      'cibs-l213-151',
    ],
  },
  {
    id: 'eu-consumer-destination',
    description:
      "Consumer in another member state: VAT of the consumer's country, at its standard rate.",
    effectiveFrom: SINCE_OSS,
    effectiveTo: null,
    when: {
      territory: 'eu',
      customer: 'non_taxable',
      service: 'saas',
      euConsumerSales: 'customer_country',
    },
    outcome: {
      treatment: 'taxable',
      rate: 'customer_country',
      jurisdiction: 'customer',
      liableParty: 'seller',
      reasonCode: 'EU_CONSUMER_TAXED_AT_DESTINATION',
    },
    mentions: [ELECTRONIC_SERVICE],
    notices: ['KEEP_LOCATION_EVIDENCE'],
    legalReferences: [
      'directive-58-59c',
      'regulation-24b-24f',
      'cgi-259-d',
      'bofip-champ-20-50-40-20',
      'bofip-decla-20-20-60-10',
      'cibs-l211-146',
      'tedb',
    ],
  },
  {
    id: 'outside-eu-business',
    description: 'Business outside the EU: the service is not located in France.',
    effectiveFrom: SINCE_OSS,
    effectiveTo: null,
    when: { territory: 'outside_eu', customer: 'taxable' },
    outcome: { ...NO_VAT, reasonCode: 'OUTSIDE_EU' },
    mentions: [NOT_LOCATED_IN_FRANCE_BUSINESS],
    notices: ['FOREIGN_TAX_MAY_APPLY'],
    legalReferences: ['directive-44', 'cgi-259', 'bofip-champ-20-50-20', 'cibs-l211-92'],
  },
  {
    id: 'outside-eu-consumer',
    description: 'Consumer outside the EU: the electronic service is not located in France.',
    effectiveFrom: SINCE_OSS,
    effectiveTo: null,
    when: { territory: 'outside_eu', customer: 'non_taxable', service: 'saas' },
    outcome: { ...NO_VAT, reasonCode: 'OUTSIDE_EU' },
    mentions: [NOT_LOCATED_IN_FRANCE_CONSUMER],
    notices: ['KEEP_LOCATION_EVIDENCE', 'FOREIGN_TAX_MAY_APPLY'],
    legalReferences: ['directive-58-59c', 'cgi-259-b', 'bofip-champ-20-50-40-20', 'cibs-l211-146'],
  },
];

import { describe, expect, it } from 'vitest';
import {
  REPORTING_REFERENCES,
  REPORTING_RULES,
  type ReportingInput,
  routeSale,
} from '../../../src/reporting/index.ts';
import {
  type CustomerType,
  type DeterminedTaxDecision,
  resolveVat,
  type SellerTaxProfile,
} from '../../../src/tax/index.ts';

function decide(
  country: string,
  type: CustomerType,
  extra: {
    readonly postalCode?: string;
    readonly vatNumber?: string;
    readonly euConsumerSales?: SellerTaxProfile['euConsumerSales'];
    readonly vatStatus?: 'taxable' | 'non_taxable' | 'small_business_exemption';
    readonly date?: string;
  } = {},
): DeterminedTaxDecision {
  const { vatNumber, euConsumerSales } = extra;
  const decision = resolveVat({
    seller: { country: 'FR', vatStatus: 'taxable', ...(euConsumerSales && { euConsumerSales }) },
    customer: {
      type,
      vatStatus: extra.vatStatus,
      address: { country, postalCode: extra.postalCode },
      vatNumber,
      vatNumberValidation: vatNumber
        ? { status: 'valid', vatNumber, checkedAt: '2027-09-14T10:00:00Z', source: 'vies' }
        : undefined,
    },
    serviceType: 'saas',
    transactionDate: extra.date ?? '2026-12-29',
  });
  if (decision.status !== 'determined') throw new Error(decision.message);
  return decision;
}

const route = (
  decision: DeterminedTaxDecision,
  directory: ReportingInput['directory'] = undefined,
  seller: Partial<ReportingInput['seller']> = {},
) =>
  routeSale({
    decision,
    directory,
    seller: { companySize: 'small', vatDueOn: 'receipt', ...seller },
  });

const FR = { postalCode: '69001' };
const listed = 'reachable';

describe('routeSale', () => {
  it.each<[string, DeterminedTaxDecision, ReportingInput['directory'], object]>([
    [
      'a French business',
      decide('FR', 'company', FR),
      listed,
      { ruleId: 'fr-business', channel: 'electronic_invoice', payments: 'invoice_status' },
    ],
    [
      'a French business without a platform',
      decide('FR', 'company', FR),
      'no_platform',
      { ruleId: 'fr-business', channel: 'electronic_invoice' },
    ],
    [
      'a French business under the small business exemption',
      decide('FR', 'sole_trader', { ...FR, vatStatus: 'small_business_exemption' }),
      listed,
      { channel: 'electronic_invoice' },
    ],
    [
      'a French business missing from the directory',
      decide('FR', 'company', FR),
      'absent',
      {
        ruleId: 'fr-business-not-in-directory',
        channel: 'daily_totals',
        category: 'TPS1',
        payments: 'daily_totals',
      },
    ],
    ...(['GP', 'MQ', 'RE'] as const).map(
      (country): [string, DeterminedTaxDecision, ReportingInput['directory'], object] => [
        `a business in ${country}`,
        decide(country, 'company'),
        listed,
        { ruleId: 'fr-business', channel: 'electronic_invoice', payments: 'invoice_status' },
      ],
    ),
    ...(['GF', 'YT', 'NC', 'PF', 'MF'] as const).map(
      (country): [string, DeterminedTaxDecision, ReportingInput['directory'], object] => [
        `a business in ${country}`,
        decide(country, 'company'),
        undefined,
        {
          ruleId: 'overseas-export-business',
          channel: 'invoice_data',
          payments: 'none',
          basis: 'inferred',
        },
      ],
    ),
    [
      'a consumer in Mayotte',
      decide('YT', 'individual'),
      undefined,
      { channel: 'daily_totals', category: 'TNT1', payments: 'none', basis: 'inferred' },
    ],
    [
      'a French consumer',
      decide('FR', 'individual', FR),
      undefined,
      { ruleId: 'fr-non-taxable', channel: 'daily_totals', payments: 'daily_totals' },
    ],
    [
      'a non-taxable association',
      decide('FR', 'association', { ...FR, vatStatus: 'non_taxable' }),
      undefined,
      { ruleId: 'fr-non-taxable', channel: 'daily_totals', category: 'TPS1' },
    ],
    [
      'a consumer in Monaco',
      decide('MC', 'individual'),
      undefined,
      { ruleId: 'mc-non-taxable', category: 'TPS1', payments: 'daily_totals' },
    ],
    [
      'an EU business',
      decide('BE', 'company', { vatNumber: 'BE0123456789' }),
      undefined,
      { ruleId: 'foreign-business', channel: 'invoice_data', category: null, payments: 'none' },
    ],
    [
      'a business outside the EU',
      decide('US', 'company'),
      undefined,
      { ruleId: 'foreign-business', channel: 'invoice_data', payments: 'none' },
    ],
    [
      'an EU consumer taxed in France',
      decide('BE', 'individual', { euConsumerSales: { taxedIn: 'france' } }),
      undefined,
      { ruleId: 'eu-consumer-taxed-in-france', category: 'TPS1', payments: 'daily_totals' },
    ],
    [
      'a consumer outside the EU',
      decide('US', 'individual'),
      undefined,
      { ruleId: 'non-eu-consumer', category: 'TNT1', payments: 'none' },
    ],
  ])('routes a sale to %s', (_name, decision, directory, expected) => {
    expect(route(decision, directory)).toMatchObject({ status: 'determined', ...expected });
  });

  it.each<[string, DeterminedTaxDecision, ReportingInput['directory'], string]>([
    ['a business in Monaco', decide('MC', 'company'), undefined, 'MONACO_BUSINESS'],
    [
      'an EU consumer taxed at destination',
      decide('BE', 'individual', {
        euConsumerSales: { taxedIn: 'customer_country', collectedThrough: 'union_oss' },
      }),
      undefined,
      'EU_CONSUMER_TAXED_AT_DESTINATION',
    ],
    [
      'a public body',
      decide('FR', 'public_body', { ...FR, vatStatus: 'taxable' }),
      listed,
      'PUBLIC_BODY',
    ],
    [
      'an exempt sale',
      { ...decide('FR', 'company', FR), treatment: 'exempt' },
      listed,
      'TREATMENT_NOT_COVERED',
    ],
  ])('leaves %s to a human', (_name, decision, directory, reasonCode) => {
    const result = route(decision, directory);
    expect(result).toMatchObject({ status: 'manual_review', reasonCode });
    expect(result).not.toHaveProperty('channel');
  });

  it('asks for what it needs', () => {
    expect(route(decide('FR', 'company', FR))).toMatchObject({
      status: 'missing_information',
      missing: ['directory'],
    });
    const unknown = decide('FR', 'association', FR);
    expect(unknown.customerStatus).toBe('unknown');
    expect(route(unknown, listed)).toMatchObject({
      status: 'missing_information',
      missing: ['customer.vatStatus'],
    });
    // It could be a public body, which has rules of its own.
    const untyped = { ...decide('FR', 'company', FR), customerType: null };
    expect(route(untyped, listed)).toMatchObject({
      status: 'missing_information',
      missing: ['customer.type'],
    });
    expect(route({ ...unknown, customerType: null })).toMatchObject({
      missing: ['customer.type', 'customer.vatStatus'],
    });
  });

  it('reports no payment when the VAT is due on debits', () => {
    const debit = { vatDueOn: 'debit' } as const;
    expect(route(decide('FR', 'company', FR), listed, debit)).toMatchObject({ payments: 'none' });
    expect(route(decide('FR', 'individual', FR), undefined, debit)).toMatchObject({
      payments: 'none',
    });
  });

  it('knows when each company must start', () => {
    const on = (date: string, companySize: ReportingInput['seller']['companySize']) =>
      route(decide('FR', 'company', { ...FR, date }), listed, { companySize });
    expect(on('2026-08-31', 'large')).toMatchObject({ mandatory: false });
    expect(on('2026-09-01', 'large')).toMatchObject({ mandatory: true });
    expect(on('2026-09-01', 'mid_size')).toMatchObject({ mandatory: true });
    for (const size of ['small', 'micro'] as const) {
      expect(on('2027-08-31', size)).toMatchObject({
        mandatory: false,
        mandatoryFrom: '2027-09-01',
      });
      expect(on('2027-09-01', size)).toMatchObject({ mandatory: true });
    }
  });
});

describe('REPORTING_RULES', () => {
  it('has unique identifiers and known sources', () => {
    expect(new Set(REPORTING_RULES.map(({ id }) => id)).size).toBe(REPORTING_RULES.length);
    for (const { legalReferences } of REPORTING_RULES) {
      expect(legalReferences.length).toBeGreaterThan(0);
      for (const id of legalReferences) {
        expect(REPORTING_REFERENCES[id].url).toMatch(
          /^https:\/\/(www\.legifrance|bofip\.impots|www\.impots)\.gouv\.fr\//,
        );
      }
    }
  });
});

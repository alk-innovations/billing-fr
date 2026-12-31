import { describe, expect, it, vi } from 'vitest';
import {
  type DeterminedTaxDecision,
  LEGAL_REFERENCES,
  resolveVat,
  type SellerTaxProfile,
  TAX_RULES,
  type TaxCustomer,
  type TaxDecision,
  type TaxInput,
  TaxResolver,
  type VatNumberValidation,
} from '../../../src/tax/index.ts';

const seller: SellerTaxProfile = { country: 'FR', vatStatus: 'taxable' };
const oss: SellerTaxProfile = {
  ...seller,
  euConsumerSales: { taxedIn: 'customer_country', collectedThrough: 'union_oss' },
};
const today = '2026-12-29';
const nextYear = '2027-01-01';

function resolve(customer: TaxCustomer, overrides: Partial<TaxInput> = {}): TaxDecision {
  return resolveVat({
    seller,
    serviceType: 'saas',
    transactionDate: today,
    ...overrides,
    customer,
  });
}

function determined(decision: TaxDecision): DeterminedTaxDecision {
  expect(decision).toMatchObject({ status: 'determined' });
  return decision as DeterminedTaxDecision;
}

const at = (country: string, postalCode?: string) => ({ address: { country, postalCode } });
const checkedAt = '2026-12-29T10:00:00.000Z';
const valid = (vatNumber: string): VatNumberValidation => ({
  status: 'valid',
  vatNumber,
  checkedAt,
  source: 'vies',
  consultationNumber: 'WAPIAAAA',
});

describe('sales within the French Republic and Monaco', () => {
  const OUTSIDE = { treatment: 'outside_scope', rate: null, jurisdiction: null, liableParty: null };
  const taxed = (rate: number, jurisdiction: string) => ({
    treatment: 'taxable',
    rate,
    jurisdiction,
    liableParty: 'seller',
  });

  // Regression scenarios of the project brief: a SaaS seller of European France and a taxable business.
  describe.each([
    ['European France', 'FR', '75001', taxed(20, 'FR'), 'fr-european'],
    ['Corsica', 'FR', '20000', taxed(20, 'FR'), 'fr-european'],
    ['Monaco', 'MC', '98000', taxed(20, 'FR'), 'monaco'],
    ['Guadeloupe', 'GP', '97110', taxed(8.5, 'GP'), 'overseas-business'],
    ['Martinique', 'MQ', '97200', taxed(8.5, 'MQ'), 'overseas-business'],
    ['Réunion', 'RE', '97400', taxed(8.5, 'RE'), 'overseas-business'],
    ['French Guiana', 'GF', '97300', OUTSIDE, 'overseas-without-vat-business'],
    ['Mayotte', 'YT', '97600', OUTSIDE, 'overseas-without-vat-business'],
    ['Saint-Barthélemy', 'BL', '97133', OUTSIDE, 'overseas-autonomous-business'],
    ['Saint-Martin', 'MF', '97150', OUTSIDE, 'overseas-autonomous-business'],
    ['Saint-Pierre-et-Miquelon', 'PM', '97500', OUTSIDE, 'overseas-autonomous-business'],
    ['French Polynesia', 'PF', '98714', OUTSIDE, 'overseas-autonomous-business'],
    ['New Caledonia', 'NC', '98800', OUTSIDE, 'overseas-autonomous-business'],
    ['Wallis and Futuna', 'WF', '98600', OUTSIDE, 'overseas-autonomous-business'],
  ])('taxable business in %s', (_name, iso, postalCode, expected, ruleId) => {
    it.each([today, nextYear])(
      'is decided the same way whatever the address style on %s',
      (transactionDate) => {
        for (const country of [iso, 'FR']) {
          const decision = determined(
            resolve({ type: 'company', ...at(country, postalCode) }, { transactionDate }),
          );
          expect(decision).toMatchObject({ ...expected, ruleId, customerStatus: 'taxable' });
        }
      },
    );

    it('is not given a reverse charge', () => {
      const decision = determined(resolve({ type: 'company', ...at(iso, postalCode) }));
      expect(decision.invoiceMentions.map((mention) => mention.text)).not.toContain(
        'Autoliquidation',
      );
    });
  });

  describe('consumers', () => {
    it.each([
      ['FR', '75001', 20, 'FR', 'fr-european'],
      ['MC', '98000', 20, 'FR', 'monaco'],
      ['GP', '97110', 8.5, 'GP', 'overseas-consumer-local-rate'],
      ['MQ', '97200', 8.5, 'MQ', 'overseas-consumer-local-rate'],
      ['RE', '97400', 8.5, 'RE', 'overseas-consumer-local-rate'],
      ['GF', '97300', null, null, 'overseas-without-vat-consumer'],
      ['YT', '97600', null, null, 'overseas-without-vat-consumer'],
      ['NC', '98800', null, null, 'overseas-autonomous-consumer'],
    ])('are decided in %s', (country, postalCode, rate, jurisdiction, ruleId) => {
      expect(resolve({ type: 'individual', ...at(country, postalCode) })).toMatchObject({
        status: 'determined',
        rate,
        jurisdiction,
        ruleId,
      });
    });

    it('get the rate the seller chose overseas until the end of 2026, then the local rate', () => {
      const customer: TaxCustomer = { type: 'individual', ...at('RE') };
      const options = { seller: { ...seller, overseasConsumerRate: 'european_france' as const } };
      expect(resolve(customer, options)).toMatchObject({
        rate: 20,
        jurisdiction: 'FR',
        ruleId: 'overseas-consumer-european-rate',
        notices: [expect.objectContaining({ code: 'RATE_CHOSEN_BY_SELLER' })],
      });
      expect(resolve(customer, { ...options, transactionDate: nextYear })).toMatchObject({
        rate: 8.5,
        jurisdiction: 'RE',
        ruleId: 'overseas-consumer',
        notices: [],
      });
    });

    it('get the mention of electronic services, and only them', () => {
      const texts = (decision: TaxDecision) =>
        determined(decision).invoiceMentions.map((mention) => mention.text);
      const mention = ['Service fourni par voie électronique'];
      expect(texts(resolve({ type: 'individual', ...at('FR', '75001') }))).toEqual(mention);
      expect(texts(resolve({ type: 'company', ...at('FR', '75001') }))).toEqual([]);
      expect(
        texts(
          resolve(
            { type: 'individual', ...at('FR', '75001') },
            { serviceType: 'professional_service' },
          ),
        ),
      ).toEqual([]);
    });
  });
});

describe('customer status', () => {
  const association = (vatStatus?: TaxCustomer['vatStatus']): TaxCustomer => ({
    type: 'association',
    vatStatus,
    ...at('RE'),
  });

  it('accepts a non-taxable association, and a taxable one', () => {
    expect(resolve(association('non_taxable'))).toMatchObject({
      status: 'determined',
      customerStatus: 'non_taxable',
      ruleId: 'overseas-consumer-local-rate',
    });
    for (const status of ['taxable', 'exempt_activity', 'small_business_exemption'] as const) {
      expect(resolve(association(status))).toMatchObject({
        customerStatus: 'taxable',
        ruleId: 'overseas-business',
      });
    }
  });

  it('decides without the status when it changes nothing, and says so', () => {
    for (const [country, postalCode, rate] of [
      ['FR', '69001', 20],
      ['RE', '97400', 8.5],
      ['YT', '97600', null],
      ['US', undefined, null],
    ] as const) {
      const decision = determined(resolve({ type: 'association', ...at(country, postalCode) }));
      expect(decision).toMatchObject({ rate, customerStatus: 'unknown' });
      expect(decision.notices.map((notice) => notice.code)).toContain('CUSTOMER_STATUS_UNKNOWN');
    }
  });

  it('keeps what a consumer sale requires while the status is unknown', () => {
    const codes = (decision: DeterminedTaxDecision) =>
      decision.notices.map((notice) => notice.code);
    const texts = (decision: DeterminedTaxDecision) =>
      decision.invoiceMentions.map((mention) => mention.text);
    const paris = determined(resolve({ type: 'association', ...at('FR', '75001') }));
    expect(texts(paris)).toEqual(['Service fourni par voie électronique']);
    const reunion = determined(resolve(association()));
    expect(codes(reunion)).toEqual(['CUSTOMER_STATUS_UNKNOWN', 'RATE_CHOSEN_BY_SELLER']);
    const mayotte = determined(resolve({ type: 'association', ...at('YT') }));
    expect(codes(mayotte)).toContain('KEEP_LOCATION_EVIDENCE');
    expect(texts(mayotte)).toEqual(['TVA non applicable – art. 294, 1 du CGI']);
    const newYork = determined(resolve({ type: 'association', ...at('US') }));
    expect(texts(newYork)).toEqual(['TVA non applicable – art. 259-1 du CGI']);
    expect(codes(newYork).filter((code) => code === 'FOREIGN_TAX_MAY_APPLY')).toHaveLength(1);
  });

  it('does not read an empty or unknown value as a declaration', () => {
    for (const vatStatus of [null, 'unknown'] as never[]) {
      expect(resolve({ type: 'association', vatStatus, ...at('NC') })).toMatchObject({
        customerStatus: 'unknown',
      });
      expect(resolve({ type: 'individual', vatStatus, ...at('FR', '75001') })).toMatchObject({
        customerStatus: 'non_taxable',
      });
    }
    expect(resolve({ type: null, ...at('NC') })).toMatchObject({ customerStatus: 'unknown' });
  });

  it('refuses a choice of overseas rate it does not know, instead of blaming the date', () => {
    const resolveWith = (overseasConsumerRate: unknown) =>
      resolve(
        { type: 'individual', ...at('RE') },
        { seller: { ...seller, overseasConsumerRate } as unknown as typeof seller },
      );
    expect(() => resolveWith('continental')).toThrow(
      expect.objectContaining({ code: 'INVALID_CONFIGURATION' }),
    );
    // A column that was never filled in.
    expect(resolveWith(null)).toMatchObject({ status: 'determined', rate: 8.5 });
  });

  it('asks for the status when it changes the rate', () => {
    const decision = resolve(association(), {
      seller: { ...seller, overseasConsumerRate: 'european_france' },
    });
    expect(decision).toMatchObject({
      status: 'missing_information',
      reasonCode: 'CUSTOMER_STATUS_UNKNOWN',
      missing: ['customer.vatStatus'],
    });
  });

  it('never reads a missing VAT number as proof that the customer is a consumer', () => {
    for (const type of ['company', 'sole_trader'] as const) {
      expect(resolve({ type, ...at('BE') }, { seller: oss })).toMatchObject({
        status: 'missing_information',
        reasonCode: 'VAT_NUMBER_REQUIRED',
      });
    }
    expect(resolve({ type: 'public_body', ...at('BE') }, { seller: oss })).toMatchObject({
      status: 'missing_information',
      reasonCode: 'CUSTOMER_STATUS_UNKNOWN',
    });
  });

  it('reports facts that exclude each other', () => {
    for (const customer of [
      { type: 'individual', vatStatus: 'taxable', ...at('FR', '75001') },
      { type: 'individual', vatNumber: 'BE0123456789', ...at('BE') },
    ] as const) {
      expect(resolve(customer, { seller: oss })).toMatchObject({
        status: 'missing_information',
        reasonCode: 'CUSTOMER_STATUS_CONTRADICTORY',
      });
    }
  });
});

describe('businesses in other member states', () => {
  const german: TaxCustomer = { type: 'company', ...at('DE', '10115'), vatNumber: 'DE123456789' };

  it('get the reverse charge once their VAT number is confirmed', () => {
    const decision = determined(
      resolve({ ...german, vatNumberValidation: valid('DE 123 456 789') }),
    );
    expect(decision).toMatchObject({
      treatment: 'reverse_charge',
      rate: null,
      jurisdiction: 'DE',
      liableParty: 'customer',
      reasonCode: 'EU_REVERSE_CHARGE',
      invoiceMentions: [{ text: 'Autoliquidation', basis: 'required' }],
    });
    expect(decision.notices.map((notice) => notice.code)).toEqual([
      'BOTH_VAT_NUMBERS_ON_INVOICE',
      'EU_SERVICES_DECLARATION',
    ]);
    expect(decision.evidence).toContainEqual({
      type: 'vat_number_validation',
      status: 'valid',
      source: 'vies',
      checkedAt,
      consultationNumber: 'WAPIAAAA',
    });
  });

  it('count as taxable with a VAT number, even without economic activity', () => {
    const customer: TaxCustomer = {
      type: 'association',
      vatStatus: 'non_taxable',
      ...at('BE'),
      vatNumber: 'BE0123456789',
      vatNumberValidation: valid('BE0123456789'),
    };
    expect(resolve(customer)).toMatchObject({
      status: 'determined',
      treatment: 'reverse_charge',
      customerStatus: 'taxable',
    });
  });

  it('are not charged VAT before the number of an association is checked', () => {
    const customer: TaxCustomer = {
      type: 'association',
      vatStatus: 'non_taxable',
      ...at('BE'),
      vatNumber: 'BE0123456789',
    };
    expect(resolve(customer, { seller: oss })).toMatchObject({
      reasonCode: 'VAT_NUMBER_NOT_VALIDATED',
    });
    const refused = { ...valid('BE0123456789'), status: 'invalid' } as const;
    expect(resolve({ ...customer, vatNumberValidation: refused }, { seller: oss })).toMatchObject({
      status: 'determined',
      rate: 21,
      customerStatus: 'non_taxable',
    });
  });

  it('are matched by the EL prefix in Greece', () => {
    const customer: TaxCustomer = {
      type: 'company',
      ...at('GR', '10431'),
      vatNumber: 'EL123456789',
      vatNumberValidation: valid('EL123456789'),
    };
    expect(resolve(customer)).toMatchObject({ treatment: 'reverse_charge', jurisdiction: 'GR' });
  });

  it('wait for the validation, or for the service to be back', () => {
    expect(resolve(german)).toMatchObject({
      status: 'missing_information',
      reasonCode: 'VAT_NUMBER_NOT_VALIDATED',
      missing: ['customer.vatNumberValidation'],
    });
    const unavailable: VatNumberValidation = {
      status: 'unavailable',
      vatNumber: 'DE123456789',
      checkedAt,
      source: 'vies',
      reason: 'member_state_unavailable',
    };
    // Even a seller who charges VAT without a number must not do so during an outage.
    for (const euBusinessWithoutVatNumber of ['ask', 'charge_vat'] as const) {
      const decision = resolve(
        { ...german, vatNumberValidation: unavailable },
        { seller: { ...oss, euBusinessWithoutVatNumber } },
      );
      expect(decision).toMatchObject({
        status: 'missing_information',
        reasonCode: 'VAT_NUMBER_VALIDATION_UNAVAILABLE',
        evidence: expect.arrayContaining([
          expect.objectContaining({ status: 'unavailable', reason: 'member_state_unavailable' }),
        ]),
      });
    }
  });

  describe('when the seller accepts a number that the service could not check', () => {
    const accepting = { ...oss, euVatNumberCheckUnavailable: 'reverse_charge' as const };
    const unanswered = (vatNumber: string): VatNumberValidation => ({
      status: 'unavailable',
      vatNumber,
      checkedAt,
      source: 'vies',
      reason: 'member_state_unavailable',
    });

    it('get the reverse charge, and the decision says that nobody confirmed the number', () => {
      const decision = determined(
        resolve(
          { ...german, vatNumberValidation: unanswered('DE123456789') },
          { seller: accepting },
        ),
      );
      expect(decision).toMatchObject({
        treatment: 'reverse_charge',
        rate: null,
        jurisdiction: 'DE',
        customerStatus: 'taxable',
        reasonCode: 'EU_REVERSE_CHARGE',
      });
      expect(decision.notices.map((notice) => notice.code)).toEqual([
        'BOTH_VAT_NUMBERS_ON_INVOICE',
        'EU_SERVICES_DECLARATION',
        'VAT_NUMBER_NOT_CONFIRMED',
      ]);
      expect(decision.evidence).toContainEqual({
        type: 'vat_number_validation',
        status: 'unavailable',
        source: 'vies',
        checkedAt,
        consultationNumber: null,
        reason: 'member_state_unavailable',
      });
    });

    it.each([
      'service_unavailable',
      'member_state_unavailable',
      'rate_limited',
      'timeout',
      'network_error',
    ] as const)('get the reverse charge during an outage (%s)', (reason) => {
      const validation = { ...unanswered('DE123456789'), reason };
      expect(
        resolve({ ...german, vatNumberValidation: validation }, { seller: accepting }),
      ).toMatchObject({ status: 'determined', treatment: 'reverse_charge' });
    });

    // These last until somebody acts. Accepting them would switch the check off for every customer.
    it.each([
      'not_checked',
      'request_refused',
      'unexpected_response',
      'a_reason_of_your_own_validator' as 'not_checked',
    ] as const)('wait when it is not an outage (%s)', (reason) => {
      const validation = { ...unanswered('DE123456789'), reason };
      expect(
        resolve({ ...german, vatNumberValidation: validation }, { seller: accepting }),
      ).toMatchObject({
        status: 'missing_information',
        reasonCode: 'VAT_NUMBER_VALIDATION_UNAVAILABLE',
        // The only place where the caller of a resolver finds what to do.
        evidence: expect.arrayContaining([
          expect.objectContaining({ type: 'vat_number_validation', status: 'unavailable', reason }),
        ]),
        message: expect.not.stringContaining('Try again later'),
      });
    });

    it('count as taxable like with a confirmed number, whatever their legal form', () => {
      for (const customer of [
        { type: 'association' },
        { type: 'association', vatStatus: 'non_taxable' },
        { type: 'public_body' },
      ] as const) {
        const decision = determined(
          resolve(
            {
              ...customer,
              ...at('BE'),
              vatNumber: 'BE0123456789',
              vatNumberValidation: unanswered('BE0123456789'),
            },
            { seller: accepting },
          ),
        );
        expect(decision).toMatchObject({
          treatment: 'reverse_charge',
          customerStatus: 'taxable',
        });
        expect(decision.evidence).toContainEqual({
          type: 'customer_status',
          status: 'taxable',
          basis: 'vat_number',
        });
      }
    });

    it('still need a check to have been tried, on that very number', () => {
      for (const vatNumberValidation of [undefined, unanswered('DE999999999')]) {
        expect(resolve({ ...german, vatNumberValidation }, { seller: accepting })).toMatchObject({
          status: 'missing_information',
          reasonCode: 'VAT_NUMBER_NOT_VALIDATED',
        });
      }
    });

    it('are still refused with a number that the service or its format rules out', () => {
      const refused = { ...valid('DE123456789'), status: 'invalid' } as const;
      for (const customer of [
        { ...german, vatNumberValidation: refused },
        { ...german, vatNumber: 'DE12', vatNumberValidation: unanswered('DE12') },
      ]) {
        expect(resolve(customer, { seller: accepting })).toMatchObject({
          status: 'missing_information',
          reasonCode: 'VAT_NUMBER_INVALID',
        });
      }
    });

    it('are still left to a human when the number comes from another member state', () => {
      const customer: TaxCustomer = {
        type: 'company',
        ...at('BE'),
        vatNumber: 'DE123456789',
        vatNumberValidation: unanswered('DE123456789'),
      };
      expect(resolve(customer, { seller: accepting })).toMatchObject({
        status: 'manual_review',
        reasonCode: 'VAT_NUMBER_FROM_ANOTHER_COUNTRY',
      });
    });

    it('do not include a private individual', () => {
      expect(
        resolve(
          { ...german, type: 'individual', vatNumberValidation: unanswered('DE123456789') },
          { seller: accepting },
        ),
      ).toMatchObject({ reasonCode: 'CUSTOMER_STATUS_CONTRADICTORY' });
    });
  });

  it('cannot use the validation of another number, whatever it says', () => {
    for (const status of ['valid', 'invalid'] as const) {
      const vatNumberValidation = { ...valid('DE999999999'), status };
      for (const euBusinessWithoutVatNumber of ['ask', 'charge_vat'] as const) {
        const decision = resolve(
          { ...german, vatNumberValidation },
          { seller: { ...oss, euBusinessWithoutVatNumber } },
        );
        expect(decision).toMatchObject({ reasonCode: 'VAT_NUMBER_NOT_VALIDATED' });
        expect(decision.evidence.map(({ type }) => type)).not.toContain('vat_number_validation');
      }
    }
  });

  it('are left to a human when the number comes from another member state', () => {
    const customer: TaxCustomer = {
      type: 'company',
      ...at('BE'),
      vatNumber: 'DE123456789',
      vatNumberValidation: valid('DE123456789'),
    };
    expect(resolve(customer)).toMatchObject({
      status: 'manual_review',
      reasonCode: 'VAT_NUMBER_FROM_ANOTHER_COUNTRY',
    });
  });

  it.each([
    ['refused by the service', 'DE123456789', { ...valid('DE123456789'), status: 'invalid' }],
    ['malformed', 'DE12', undefined],
  ] as const)('are asked for another number when it is %s', (_name, vatNumber, validation) => {
    const customer: TaxCustomer = { ...german, vatNumber, vatNumberValidation: validation };
    expect(resolve(customer, { seller: oss })).toMatchObject({
      status: 'missing_information',
      reasonCode: 'VAT_NUMBER_INVALID',
      missing: ['customer.vatNumber'],
    });
    const charging = { ...oss, euBusinessWithoutVatNumber: 'charge_vat' as const };
    const decision = determined(resolve(customer, { seller: charging }));
    expect(decision).toMatchObject({ rate: 19, jurisdiction: 'DE', customerStatus: 'non_taxable' });
    expect(decision.notices.map((notice) => notice.code)).toContain('BUSINESS_TREATED_AS_CONSUMER');
    // Art. 18(2) of the regulation only covers electronic services.
    expect(
      resolve(customer, { seller: charging, serviceType: 'professional_service' }),
    ).toMatchObject({ reasonCode: 'VAT_NUMBER_INVALID' });
  });
});

describe('consumers in other member states', () => {
  const consumer = (country: string, postalCode?: string): TaxCustomer => ({
    type: 'individual',
    ...at(country, postalCode),
  });

  it('need the seller to say where these sales are taxed', () => {
    expect(resolve(consumer('BE'))).toMatchObject({
      status: 'missing_information',
      reasonCode: 'EU_CONSUMER_SALES_NOT_CONFIGURED',
      missing: ['seller.euConsumerSales'],
    });
  });

  it('pay French VAT to a seller under the threshold', () => {
    const small = { ...seller, euConsumerSales: { taxedIn: 'france' } as const };
    expect(resolve(consumer('BE'), { seller: small })).toMatchObject({
      status: 'determined',
      rate: 20,
      jurisdiction: 'FR',
      ruleId: 'eu-consumer-small-seller',
    });
  });

  it('pay the VAT of their country otherwise', () => {
    const decision = determined(resolve(consumer('BE'), { seller: oss }));
    expect(decision).toMatchObject({ rate: 21, jurisdiction: 'BE', liableParty: 'seller' });
    expect(decision.notices.map((notice) => notice.code)).toEqual([
      'KEEP_LOCATION_EVIDENCE',
      'VAT_RETURN_THROUGH_OSS',
    ]);
    const local = determined(
      resolve(consumer('BE'), {
        seller: {
          ...seller,
          euConsumerSales: {
            taxedIn: 'customer_country',
            collectedThrough: 'local_registration',
          },
        },
      }),
    );
    expect(local.notices.map((notice) => notice.code)).toContain('VAT_RETURN_IN_CUSTOMER_COUNTRY');
  });

  it.each([
    ['EE', '2023-12-31', 20],
    ['EE', '2024-01-01', 22],
    ['EE', '2025-06-30', 22],
    ['EE', '2025-07-01', 24],
    ['LU', '2022-12-31', 17],
    ['LU', '2023-01-01', 16],
    ['LU', '2024-01-01', 17],
    ['SK', '2024-12-31', 20],
    ['SK', '2025-01-01', 23],
    ['RO', '2025-07-31', 19],
    ['RO', '2025-08-01', 21],
  ])('in %s on %s pay %d%%', (country, transactionDate, rate) => {
    expect(resolve(consumer(country), { seller: oss, transactionDate })).toMatchObject({ rate });
  });

  it('are left to a human where a regional rate may apply', () => {
    for (const customer of [
      consumer('PT', '9000-012'),
      consumer('AT', 'A-6691'),
      consumer('GR', '81100'),
    ]) {
      expect(resolve(customer, { seller: oss })).toMatchObject({
        status: 'manual_review',
        reasonCode: 'REGIONAL_RATE_POSSIBLE',
      });
    }
    for (const customer of [
      consumer('PT'),
      consumer('PT', 'Funchal'),
      consumer('PT', 'Madeira 9000'),
      consumer('AT', '06691'),
    ]) {
      expect(resolve(customer, { seller: oss })).toMatchObject({
        status: 'missing_information',
        missing: ['customer.address.postalCode'],
      });
    }
    for (const postalCode of ['1000-001', '1000 001', '1000']) {
      expect(resolve(consumer('PT', postalCode), { seller: oss })).toMatchObject({ rate: 23 });
    }
    expect(resolve(consumer('AT', '1010'), { seller: oss })).toMatchObject({ rate: 20 });
  });

  it('are not covered for professional services', () => {
    expect(
      resolve(consumer('BE'), { seller: oss, serviceType: 'professional_service' }),
    ).toMatchObject({ status: 'unsupported', reasonCode: 'SERVICE_NOT_SUPPORTED_FOR_CUSTOMER' });
    expect(
      resolve(
        { type: 'association', ...at('GF') },
        { seller: oss, serviceType: 'professional_service' },
      ),
    ).toMatchObject({ status: 'missing_information', reasonCode: 'CUSTOMER_STATUS_UNKNOWN' });
  });
});

describe('customers outside the EU', () => {
  it.each([
    ['US', undefined],
    ['CH', undefined],
    ['GB', undefined],
    ['ES', '35001'],
    ['AX', undefined],
  ])('pay no French VAT in %s %s', (country, postalCode) => {
    for (const type of ['company', 'individual'] as const) {
      const decision = determined(resolve({ type, ...at(country, postalCode) }));
      expect(decision).toMatchObject({
        treatment: 'outside_scope',
        rate: null,
        jurisdiction: null,
        reasonCode: 'OUTSIDE_EU',
      });
      expect(decision.notices.map((notice) => notice.code)).toContain('FOREIGN_TAX_MAY_APPLY');
    }
  });
});

describe('location of consumers', () => {
  type Evidence = NonNullable<TaxCustomer['locationEvidence']>[number];
  const consumer = (
    country: string,
    postalCode: string | undefined,
    ...evidence: [Evidence['type'], string][]
  ): TaxCustomer => ({
    type: 'individual',
    ...at(country, postalCode),
    locationEvidence: evidence.map(([type, code]) => ({ type, country: code })),
  });

  it.each([
    ['an element that agrees', consumer('RE', '97400', ['ip_address', 'RE'])],
    ['a French IBAN overseas', consumer('RE', '97400', ['bank_details', 'FR'])],
    ['Spain for the Canary Islands', consumer('ES', '35001', ['ip_address', 'ES'])],
    ['Finland for Åland', consumer('AX', '22100', ['ip_address', 'FI'])],
    ['France for Monaco', consumer('MC', '98000', ['ip_address', 'FR'])],
    [
      'one that agrees, whatever the others say',
      consumer('FR', '75001', ['ip_address', 'US'], ['bank_details', 'fr']),
    ],
  ])('is accepted with %s', (_name, customer) => {
    expect(resolve(customer).status).toBe('determined');
  });

  it.each([
    ['another country', consumer('FR', '75001', ['ip_address', 'US'])],
    ['another special territory', consumer('ES', '35001', ['ip_address', 'AX'])],
    [
      'a connection from European France, with an address where no VAT is due',
      consumer('NC', '98800', ['ip_address', 'FR'], ['bank_details', 'FR']),
    ],
    [
      'everything but the billing address, which only repeats the address',
      consumer('NC', '98800', ['billing_address', 'NC'], ['ip_address', 'US']),
    ],
  ])('is left to a human when it is contradicted by %s', (_name, customer) => {
    expect(resolve(customer)).toMatchObject({
      status: 'manual_review',
      reasonCode: 'LOCATION_EVIDENCE_CONTRADICTORY',
    });
  });

  it('is also checked for a business charged like a consumer, and for an unknown status', () => {
    const locationEvidence = [{ type: 'ip_address', country: 'US' }] as const;
    expect(
      resolve(
        { type: 'company', ...at('BE'), locationEvidence },
        { seller: { ...oss, euBusinessWithoutVatNumber: 'charge_vat' } },
      ),
    ).toMatchObject({ status: 'manual_review', reasonCode: 'LOCATION_EVIDENCE_CONTRADICTORY' });
    expect(resolve({ type: 'association', ...at('YT'), locationEvidence })).toMatchObject({
      status: 'missing_information',
      reasonCode: 'CUSTOMER_STATUS_UNKNOWN',
    });
    expect(resolve({ type: 'company', ...at('YT'), locationEvidence }).status).toBe('determined');
  });
});

describe('addresses', () => {
  it.each([
    [{ country: 'FR' }, 'ADDRESS_INCOMPLETE', ['customer.address.postalCode']],
    [{ postalCode: '75001' }, 'ADDRESS_INCOMPLETE', ['customer.address.country']],
    [{ country: 'UK' }, 'ADDRESS_INVALID', ['customer.address.country']],
    [{ country: 'FR', postalCode: '7500' }, 'ADDRESS_INVALID', ['customer.address.postalCode']],
    [{ country: 'RE', postalCode: '75001' }, 'ADDRESS_CONTRADICTORY', ['customer.address']],
  ])('%j needs a correction', (address, reasonCode, missing) => {
    expect(resolve({ type: 'company', address })).toMatchObject({
      status: 'missing_information',
      reasonCode,
      missing,
      customerTerritory: null,
    });
  });
});

describe('limits', () => {
  it('refuses a seller it does not know the rules of', () => {
    for (const other of [
      { country: 'RE', vatStatus: 'taxable' },
      { country: 'FR', vatStatus: 'small_business_exemption' },
    ]) {
      expect(
        resolve({ type: 'company', ...at('FR', '75001') }, { seller: other as never }),
      ).toMatchObject({ status: 'unsupported', reasonCode: 'SELLER_NOT_SUPPORTED' });
    }
  });

  it('refuses a kind of sale it does not know', () => {
    for (const country of ['US', 'GP']) {
      expect(
        resolve({ type: 'company', ...at(country) }, { serviceType: 'goods' as never }),
      ).toMatchObject({ status: 'unsupported', reasonCode: 'SERVICE_NOT_SUPPORTED' });
    }
  });

  it('refuses dates before its rules', () => {
    expect(
      resolve({ type: 'company', ...at('FR', '75001') }, { transactionDate: '2013-12-31' }),
    ).toMatchObject({ status: 'unsupported', reasonCode: 'DATE_NOT_SUPPORTED' });
    expect(
      resolve({ type: 'association', ...at('US') }, { transactionDate: '2021-06-30' }),
    ).toMatchObject({ status: 'unsupported', reasonCode: 'DATE_NOT_SUPPORTED' });
  });

  it('never leaves a rate or a treatment on an undetermined decision', () => {
    const decision = resolve({ ...at('DE') });
    expect(decision).not.toHaveProperty('rate');
    expect(decision).not.toHaveProperty('treatment');
  });
});

describe('legal references', () => {
  const titles = (transactionDate: string) =>
    determined(
      resolve({ type: 'company', ...at('GP', '97110') }, { transactionDate }),
    ).legalReferences.map((reference) => reference.title);

  it('follow the move from the CGI to the CIBS on 1 January 2027', () => {
    expect(titles('2026-12-31')).toEqual(
      expect.arrayContaining(['CGI, art. 259', 'CGI, art. 296']),
    );
    expect(titles('2026-12-31').join()).not.toContain('CIBS');
    expect(titles('2027-01-01')).toEqual(
      expect.arrayContaining(['CIBS, art. L. 211-92', 'CIBS, art. L. 213-151']),
    );
    expect(titles('2027-01-01').join()).not.toContain('CGI');
  });

  it('stop citing the CGI on invoices after 30 June 2028', () => {
    const mentions = (transactionDate: string) =>
      determined(resolve({ type: 'company', ...at('US') }, { transactionDate })).invoiceMentions;
    expect(mentions('2028-06-30')).toHaveLength(1);
    expect(mentions('2028-07-01')).toEqual([]);
  });

  it('exist for every rule, on every date of its life', () => {
    for (const rule of TAX_RULES) {
      for (const date of [rule.effectiveFrom, rule.effectiveTo ?? '2027-06-01']) {
        const applicable = rule.legalReferences.filter((id) => {
          const reference = LEGAL_REFERENCES[id];
          return (
            (!reference.effectiveFrom || reference.effectiveFrom <= date) &&
            (!reference.effectiveTo || date <= reference.effectiveTo)
          );
        });
        expect(applicable.length, `${rule.id} on ${date}`).toBeGreaterThan(0);
      }
    }
  });

  it('come from official sites only', () => {
    const hosts = new Set(Object.values(LEGAL_REFERENCES).map(({ url }) => new URL(url).host));
    expect([...hosts].sort()).toEqual([
      'bofip.impots.gouv.fr',
      'ec.europa.eu',
      'eur-lex.europa.eu',
      'www.impots.gouv.fr',
      'www.legifrance.gouv.fr',
    ]);
  });
});

describe('rules', () => {
  it('have unique identifiers', () => {
    expect(new Set(TAX_RULES.map((rule) => rule.id)).size).toBe(TAX_RULES.length);
  });

  it('never overlap: each situation has at most one rule on a given date', () => {
    const key = (rule: (typeof TAX_RULES)[number]) => rule.when;
    for (const [index, a] of TAX_RULES.entries()) {
      for (const b of TAX_RULES.slice(index + 1)) {
        const fields = [
          'territory',
          'customer',
          'service',
          'euConsumerSales',
          'overseasConsumerRate',
        ] as const;
        const disjoint = fields.some(
          (field) => key(a)[field] && key(b)[field] && key(a)[field] !== key(b)[field],
        );
        const sameTime =
          a.effectiveFrom <= (b.effectiveTo ?? '9999') &&
          b.effectiveFrom <= (a.effectiveTo ?? '9999');
        expect(disjoint || !sameTime, `${a.id} and ${b.id}`).toBe(true);
      }
    }
  });

  it('are all reached by a test of this file', () => {
    // The table below is the coverage contract: a new rule must be added here with its test.
    expect(TAX_RULES.map((rule) => rule.id).sort()).toEqual([
      'eu-business',
      'eu-consumer-destination',
      'eu-consumer-small-seller',
      'fr-european',
      'monaco',
      'outside-eu-business',
      'outside-eu-consumer',
      'overseas-autonomous-business',
      'overseas-autonomous-consumer',
      'overseas-business',
      'overseas-consumer',
      'overseas-consumer-european-rate',
      'overseas-consumer-local-rate',
      'overseas-without-vat-business',
      'overseas-without-vat-consumer',
    ]);
  });
});

describe('TaxResolver', () => {
  const customer: TaxCustomer = { type: 'company', ...at('BE'), vatNumber: 'BE0123456789' };
  const input = { serviceType: 'saas', transactionDate: today } as const;

  it('validates the VAT number when the decision depends on it', async () => {
    const validate = vi.fn(async (vatNumber: string) => valid(vatNumber));
    const resolver = new TaxResolver({ seller, vatNumberValidator: { validate } });
    expect(await resolver.resolve({ ...input, customer })).toMatchObject({
      treatment: 'reverse_charge',
    });
    expect(validate).toHaveBeenCalledExactlyOnceWith('BE0123456789');
  });

  it('validates a corrected number despite the stored validation of the old one', async () => {
    const validate = vi.fn(async (vatNumber: string) => valid(vatNumber));
    const resolver = new TaxResolver({ seller, vatNumberValidator: { validate } });
    const corrected = { ...customer, vatNumberValidation: valid('BE0999999999') };
    expect(await resolver.resolve({ ...input, customer: corrected })).toMatchObject({
      treatment: 'reverse_charge',
    });
    expect(validate).toHaveBeenCalledOnce();
  });

  it('makes no request when the number changes nothing', async () => {
    const validate = vi.fn(async (vatNumber: string) => valid(vatNumber));
    const resolver = new TaxResolver({ seller, vatNumberValidator: { validate } });
    for (const other of [
      { type: 'company', ...at('FR', '75001'), vatNumber: 'FR11123456782' },
      { type: 'company', ...at('CH'), vatNumber: 'DE123456789' },
      { ...customer, vatNumberValidation: valid('BE0123456789') },
      { type: 'company', ...at('BE') },
    ] satisfies TaxCustomer[]) {
      await resolver.resolve({ ...input, customer: other });
    }
    expect(validate).not.toHaveBeenCalled();
  });

  it('asks again when the validation it was given has no answer', async () => {
    const unanswered: VatNumberValidation = {
      status: 'unavailable',
      vatNumber: 'BE0123456789',
      checkedAt,
      source: 'stripe',
      reason: 'service_unavailable',
    };
    for (const euVatNumberCheckUnavailable of ['ask', 'reverse_charge'] as const) {
      const validate = vi.fn(
        async (vatNumber: string): Promise<VatNumberValidation> => ({
          status: 'invalid',
          vatNumber,
          checkedAt,
          source: 'vies',
        }),
      );
      const resolver = new TaxResolver({
        seller: { ...seller, euVatNumberCheckUnavailable },
        vatNumberValidator: { validate },
      });
      const decision = await resolver.resolve({
        ...input,
        customer: { ...customer, vatNumberValidation: unanswered },
      });
      expect(decision).toMatchObject({ reasonCode: 'VAT_NUMBER_INVALID' });
      expect(validate).toHaveBeenCalledOnce();
    }
  });

  it('works without a validator', async () => {
    const resolver = new TaxResolver({ seller });
    expect(await resolver.resolve({ ...input, customer })).toMatchObject({
      reasonCode: 'VAT_NUMBER_NOT_VALIDATED',
    });
  });

  it('accepts a number during an outage, when the seller chose so', async () => {
    const validate = vi.fn(
      async (vatNumber: string): Promise<VatNumberValidation> => ({
        status: 'unavailable',
        vatNumber,
        checkedAt,
        source: 'vies',
        reason: 'timeout',
      }),
    );
    const resolver = new TaxResolver({
      seller: { ...seller, euVatNumberCheckUnavailable: 'reverse_charge' },
      vatNumberValidator: { validate },
    });
    const decision = await resolver.resolve({
      customer: { type: 'company', ...at('BE'), vatNumber: 'BE0123456789' },
      serviceType: 'saas',
      transactionDate: '2026-12-29',
    });
    expect(decision).toMatchObject({ status: 'determined', treatment: 'reverse_charge' });
    expect(validate).toHaveBeenCalledOnce();
  });
});

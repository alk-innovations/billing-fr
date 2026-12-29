import { describe, expect, it } from 'vitest';
import {
  type ElectronicInvoice,
  legalIdentifierOf,
  mapStripeDocument,
  validateInvoice,
} from '../../../src/invoicing/index.ts';
import { creditNoteDocument, invoiceDocument, options } from '../../support/stripe-documents.ts';

function sample(document = invoiceDocument()): ElectronicInvoice {
  const result = mapStripeDocument(document, options);
  if (result.status !== 'valid') throw new Error(JSON.stringify(result.issues));
  return result.invoice;
}

const base = sample();
const [line] = base.lines;
const [vat] = base.vatBreakdown;
if (!line || !vat) throw new Error('No line');

const check = (changes: Partial<ElectronicInvoice>) =>
  validateInvoice({ ...base, ...changes }).map(({ code, path }) => `${path}: ${code}`);
const withLine = (changes: Partial<typeof line>) => check({ lines: [{ ...line, ...changes }] });
const buyer = (changes: Partial<ElectronicInvoice['buyer']>) =>
  check({ buyer: { ...base.buyer, ...changes } });
const totals = (changes: Partial<ElectronicInvoice['totals']>) =>
  check({ totals: { ...base.totals, ...changes } });
const live = { ...base.source, livemode: true };

describe('validateInvoice', () => {
  it('finds nothing wrong in a valid invoice', () => {
    expect(check({})).toEqual([]);
    expect(check({ source: live })).toEqual([]);
  });

  it('needs an identifier for a business abroad or overseas', () => {
    const abroad = (country: string, changes: object = {}) =>
      check({
        scope: 'B2BINT',
        notes: base.notes.map((note) => (note.code === 'BAR' ? { ...note, text: 'B2BINT' } : note)),
        buyer: {
          name: 'Exemple Étranger SA',
          address: { ...base.buyer.address, country, postalCode: null },
          ...changes,
        },
      });
    const missing = ['buyer: BUYER_IDENTIFIER_REQUIRED'];
    expect(abroad('BE')).toEqual(missing);
    expect(abroad('BE', { vatNumber: 'BE0123456749' })).toEqual([]);
    expect(abroad('US')).toEqual([]);
    expect(abroad('YT')).toEqual(missing);
    expect(abroad('YT', { siren: '200000008' })).toEqual([]);
    expect(abroad('NC')).toEqual(missing);
    // Part of Germany is outside the VAT area, but the VAT number is enough to identify the buyer.
    expect(abroad('DE', { vatNumber: 'DE123456789' })).toEqual([]);
    expect(abroad('DE')).toEqual(missing);
    const ridet = { scheme: '0228', value: '123456789' };
    expect(abroad('NC', { localIdentifier: ridet })).toEqual([]);
  });

  it('says where the problem is and what to do', () => {
    expect(validateInvoice({ ...base, number: 'N° 1' })).toEqual([
      {
        code: 'INVOICE_NUMBER_INVALID',
        severity: 'error',
        path: 'number',
        message: expect.stringContaining('35 characters'),
        remediation: expect.stringContaining('prefix'),
      },
    ]);
  });

  it('checks the document', () => {
    expect(check({ number: 'A'.repeat(36) })).toEqual(['number: INVOICE_NUMBER_INVALID']);
    expect(check({ currency: 'USD' as never })).toEqual(['currency: CURRENCY_UNSUPPORTED']);
    expect(check({ issueDate: '2026-02-30' })).toContain('issueDate: DATE_INVALID');
    expect(check({ dueDate: 'demain' })).toEqual(['dueDate: DATE_INVALID']);
    expect(check({ dueDate: '2026-12-28' })).toEqual(['dueDate: DUE_DATE_BEFORE_ISSUE_DATE']);
    expect(check({ dueDate: null })).toEqual(['dueDate: REQUIRED']);
    expect(check({ dueDate: null, paymentTerms: 'À réception' })).toEqual([]);
    expect(check({ period: { start: '2027-01-29', end: '2026-12-29' } })).toEqual([
      'period: PERIOD_INVALID',
    ]);
    expect(check({ framework: 'S2' })).toEqual(['framework: FRAMEWORK_MISMATCH']);
    expect(check({ paymentMeans: { code: '58' } })).toEqual(['paymentMeans.iban: IBAN_REQUIRED']);
  });

  it('checks the seller', () => {
    const { seller } = base;
    expect(check({ seller: { ...seller, address: { country: 'GP' } } })).toEqual([
      'seller.address.country: SELLER_NOT_FRENCH',
    ]);
    expect(check({ seller: { ...seller, vatNumber: null } })).toEqual([
      'seller.vatNumber: REQUIRED',
    ]);
  });

  it('checks the identifiers of the buyer', () => {
    expect(buyer({ name: ' ' })).toEqual(['buyer.name: REQUIRED']);
    expect(buyer({ siren: null })).toEqual(['buyer.siren: SIREN_REQUIRED']);
    expect(buyer({ siren: '20000000' })).toContain('buyer.siren: SIREN_INVALID');
    expect(buyer({ siret: '10000000900017' })).toEqual(['buyer.siret: SIRET_INVALID']);
    expect(buyer({ siret: '2000' })).toEqual(['buyer.siret: SIRET_INVALID']);
    expect(buyer({ vatNumber: 'FR00200000008' })).toEqual(['buyer.vatNumber: VAT_NUMBER_INVALID']);
  });

  it('accepts the made-up companies of a sandbox in test mode only', () => {
    const fictional = {
      ...base.buyer,
      siren: '315143296',
      siret: '31514329600011',
      vatNumber: null,
      electronicAddress: { scheme: '0225', value: '315143296_42' },
    };
    const issues = validateInvoice({ ...base, buyer: fictional });
    expect(issues.map(({ code, severity }) => [code, severity])).toEqual([
      ['TEST_IDENTIFIER', 'warning'],
      ['TEST_IDENTIFIER', 'warning'],
    ]);
    expect(check({ buyer: fictional, source: live })).toEqual([
      'buyer.siren: SIREN_INVALID',
      'buyer.siret: SIRET_INVALID',
    ]);
  });

  it('checks the electronic address', () => {
    expect(buyer({ electronicAddress: null })).toEqual([
      'buyer.electronicAddress: ELECTRONIC_ADDRESS_REQUIRED',
    ]);
    for (const address of [
      { scheme: '0088', value: '200000008' },
      { scheme: '0225', value: '100000009' },
      { scheme: '0225', value: '200000008 A' },
      { scheme: '0225', value: `200000008_${'A'.repeat(120)}` },
    ]) {
      expect(buyer({ electronicAddress: address })).toEqual([
        'buyer.electronicAddress: ELECTRONIC_ADDRESS_INVALID',
      ]);
    }
    expect(buyer({ electronicAddress: { scheme: '0225', value: '200000008_ACHATS' } })).toEqual([]);
  });

  it('checks the sentences', () => {
    const without = (code: string) => base.notes.filter((note) => note.code !== code);
    expect(check({ notes: without('PMT') })).toEqual(['notes.PMT: NOTE_REQUIRED']);
    expect(check({ notes: [...base.notes, { code: 'PMD', text: 'Deux fois' }] })).toEqual([
      'notes.PMD: NOTE_REQUIRED',
    ]);
    expect(check({ notes: [...without('BAR'), { code: 'BAR', text: 'B2C' }] })).toEqual([
      'notes.BAR: SCOPE_NOTE_MISMATCH',
    ]);
  });

  it('checks references of a credit note', () => {
    const credit = sample(creditNoteDocument() as never);
    const codes = (precedingInvoices: ElectronicInvoice['precedingInvoices']) =>
      validateInvoice({ ...credit, precedingInvoices }).map(({ code, path }) => `${path}: ${code}`);
    expect(codes([])).toEqual(['precedingInvoices: PRECEDING_INVOICE_REQUIRED']);
    expect(codes([{ number: '', issueDate: '?' }])).toEqual([
      'precedingInvoices[0].number: REQUIRED',
      'precedingInvoices[0].issueDate: DATE_INVALID',
    ]);
  });

  it('checks the lines', () => {
    expect(withLine({ name: '' })).toEqual(['lines[0].name: REQUIRED']);
    expect(withLine({ quantity: '0' })).toEqual(['lines[0].quantity: QUANTITY_INVALID']);
    expect(withLine({ quantity: '1.23456' })).toEqual(['lines[0].quantity: QUANTITY_INVALID']);
    expect(withLine({ price: '-20' })).toEqual(['lines[0].price: PRICE_INVALID']);
    expect(withLine({ price: 'vingt' })).toEqual(['lines[0].price: PRICE_INVALID']);
    expect(withLine({ priceBaseQuantity: '0' })).toEqual(['lines[0].price: PRICE_INVALID']);
    expect(withLine({ price: '20.01' })).toEqual(['lines[0].netAmount: LINE_AMOUNT_MISMATCH']);
    expect(withLine({ discount: -100, price: '19.00' })).toEqual([
      'lines[0].discount: AMOUNT_NEGATIVE',
    ]);
    expect(withLine({ period: { start: '2027-01-29', end: '2026-12-29' } })).toEqual([
      'lines[0].period: PERIOD_INVALID',
    ]);
    expect(check({ lines: [] })).toContain('lines: REQUIRED');
  });

  it('checks the VAT', () => {
    const rate = (category: typeof vat.category, value: string) =>
      check({
        lines: [{ ...line, vat: { category, rate: value } }],
        vatBreakdown: [{ ...vat, category, rate: value, exemptionReason: 'Motif' }],
      });
    expect(rate('S', '0')).toContain('lines[0].vat.rate: VAT_RATE_INVALID');
    expect(rate('S', '21')).toContain('lines[0].vat.rate: VAT_RATE_INVALID');
    expect(rate('S', 'x')).toContain('lines[0].vat.rate: VAT_RATE_INVALID');
    expect(rate('E', '20')).toContain('lines[0].vat.rate: VAT_RATE_INVALID');
    expect(rate('E', '0')).toEqual(['vatBreakdown[0].taxAmount: VAT_BREAKDOWN_MISMATCH']);

    expect(check({ vatBreakdown: [{ ...vat, taxAmount: 402 }] })).toEqual([
      'vatBreakdown[0].taxAmount: VAT_BREAKDOWN_MISMATCH',
      'totals.vat: TOTALS_MISMATCH',
    ]);
    expect(check({ vatBreakdown: [{ ...vat, taxableAmount: 1999 }] })).toContain(
      'vatBreakdown[0].taxableAmount: VAT_BREAKDOWN_MISMATCH',
    );
    expect(check({ vatBreakdown: [] })).toContain('vatBreakdown: VAT_BREAKDOWN_MISMATCH');
  });

  it('asks for the reason and the VAT number of a reverse charge', () => {
    const free = { category: 'AE', rate: '0' } as const;
    const entry = { ...vat, ...free, taxAmount: 0, exemptionCode: null, exemptionReason: null };
    const issues = check({
      lines: [{ ...line, vat: free }],
      vatBreakdown: [entry],
      totals: { ...base.totals, vat: 0, includingVat: 2000, due: 2000 },
      buyer: { ...base.buyer, vatNumber: null },
    });
    expect(issues).toEqual([
      'vatBreakdown[0]: EXEMPTION_REASON_REQUIRED',
      'buyer.vatNumber: VAT_NUMBER_REQUIRED',
    ]);
  });

  it('checks the totals', () => {
    expect(totals({ excludingVat: 1999 })).toEqual([
      'totals.excludingVat: TOTALS_MISMATCH',
      'totals.includingVat: TOTALS_MISMATCH',
    ]);
    expect(totals({ paid: 1 })).toEqual(['totals.due: TOTALS_MISMATCH']);
    expect(totals({ paid: -1, due: 2401 })).toEqual(['totals.paid: AMOUNT_NEGATIVE']);
  });
});

describe('legalIdentifierOf', () => {
  it.each([
    ['FR', { siren: '200000008', vatNumber: 'FR37200000008' }, '0002', '200000008'],
    ['BE', { vatNumber: 'BE0123456749' }, '0223', 'BE0123456749'],
    // Country code, then the first 16 characters of the name.
    ['US', {}, '0227', 'USUn nom de société'],
    ['WF', {}, '0227', 'FRWFUn nom de socié'],
    ['PF', { localIdentifier: { scheme: '0229', value: 'A12345' } }, '0229', 'A12345'],
  ] as const)('identifies a business of %s', (country, known, scheme, value) => {
    const party = { name: 'Un nom de société très long', address: { country }, ...known };
    expect(legalIdentifierOf(party)).toEqual({ scheme, value: value.slice(0, 18) });
  });

  it.each(['XX', 'MC', 'FR'])('says nothing for %s', (country) => {
    expect(legalIdentifierOf({ name: 'Exemple', address: { country } })).toBeNull();
  });
});

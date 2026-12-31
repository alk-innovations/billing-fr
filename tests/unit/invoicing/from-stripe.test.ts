import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type ElectronicInvoice,
  type InvoiceMappingOptions,
  mapStripeDocument,
  type StripeCreditNoteDocument,
  type StripeInvoiceDocument,
} from '../../../src/invoicing/index.ts';
import {
  at,
  creditNoteDocument,
  decide,
  invoiceDocument,
  options,
  taxRate,
} from '../../support/stripe-documents.ts';

const map = (
  document: StripeInvoiceDocument | StripeCreditNoteDocument = invoiceDocument(),
  extra: Partial<InvoiceMappingOptions> = {},
) => mapStripeDocument(document, { ...options, ...extra });

function valid(...args: Parameters<typeof map>): ElectronicInvoice {
  const result = map(...args);
  if (result.status !== 'valid') throw new Error(JSON.stringify(result.issues, null, 2));
  return result.invoice;
}

const codes = (result: ReturnType<typeof map>) => result.issues.map(({ code }) => code);

const ZERO = taxRate(0, { country: null });

describe('an ordinary invoice', () => {
  it('keeps the number, the dates and the amounts of Stripe', () => {
    expect(valid()).toMatchObject({
      kind: 'invoice',
      number: 'EXEMPLE-0042',
      issueDate: '2026-12-29',
      dueDate: '2026-12-29',
      framework: 'S1',
      scope: 'B2B',
      currency: 'EUR',
      vatDueOn: 'receipt',
      period: { start: '2026-12-29', end: '2027-01-29' },
      precedingInvoices: [],
      lines: [
        {
          id: '1',
          name: '1 × Formule Pro (à 20,00 € / mois)',
          quantity: '1',
          price: '20.00',
          priceBaseQuantity: '1',
          discount: 0,
          netAmount: 2000,
          vat: { category: 'S', rate: '20' },
          sourceId: 'il_1',
        },
      ],
      vatBreakdown: [
        { category: 'S', rate: '20', taxableAmount: 2000, taxAmount: 400, exemptionCode: null },
      ],
      totals: { excludingVat: 2000, vat: 400, includingVat: 2400, paid: 0, due: 2400 },
      source: {
        stripeId: 'in_1',
        livemode: false,
        stripeAccount: null,
        finalizedAt: '2026-12-29T09:00:00.000Z',
      },
    });
  });

  it('writes the sentences required between businesses, and only there', () => {
    const notes = valid().notes.map(({ code, text }) => [code, text]);
    expect(notes).toEqual([
      ['REG', options.seller.legalInformation],
      [
        'PMT',
        'Indemnité forfaitaire pour frais de recouvrement en cas de retard de paiement : 40 €.',
      ],
      ['PMD', options.seller.terms.latePayment],
      ['AAB', options.seller.terms.earlyPayment],
      ['BAR', 'B2B'],
    ]);
    const { legalInformation: _, ...seller } = options.seller;
    const terms = { ...seller.terms, recoveryFee: '40 EUR' };
    expect(valid(undefined, { seller: { ...seller, terms } }).notes[0]?.text).toBe('40 EUR');
    expect(valid(undefined, { scope: 'B2C', seller }).notes).toEqual([
      { code: 'BAR', text: 'B2C' },
    ]);
  });

  it('does not copy the terms of the seller into the party', () => {
    expect(Object.keys(valid().seller).sort()).toEqual(
      ['address', 'electronicAddress', 'name', 'siren', 'siret', 'vatNumber'].sort(),
    );
  });

  it('keeps what the caller adds', () => {
    const paymentMeans = { code: '59', label: 'Prélèvement SEPA' };
    expect(valid(undefined, { paymentMeans, paymentTerms: 'À réception' })).toMatchObject({
      paymentMeans,
      paymentTerms: 'À réception',
    });
  });
});

describe('what is paid', () => {
  const paidAt = { finalized_at: at('2026-12-29'), paid_at: at('2026-12-30') };
  const settled = (overrides: Partial<StripeInvoiceDocument['invoice']>) => {
    const { framework, dueDate, totals } = valid(invoiceDocument(undefined, overrides));
    return [framework, dueDate, totals.paid, totals.due];
  };

  it('uses the framework of paid invoices, with the date of payment', () => {
    expect(settled({ amount_remaining: 0, status_transitions: paidAt })).toEqual([
      'S2',
      '2026-12-30',
      2400,
      0,
    ]);
  });

  it('counts a partial payment, or the credit balance of the customer', () => {
    expect(settled({ amount_remaining: 1400, due_date: at('2027-01-28') })).toEqual([
      'S1',
      '2027-01-28',
      1000,
      1400,
    ]);
    expect(settled({ amount_remaining: 1900, starting_balance: -500 })[2]).toBe(500);
  });

  it('does not take a carried over debt or a credit note for a payment', () => {
    // The customer owed 30 cents from before: Stripe asks for them with this invoice.
    expect(settled({ amount_remaining: 2430, starting_balance: 30 })[2]).toBe(0);
    // Too small to be charged: Stripe carries the amount over to the next invoice.
    expect(settled({ amount_remaining: 0, ending_balance: 2400 })).toEqual([
      'S1',
      '2026-12-29',
      0,
      2400,
    ]);
    expect(
      settled({
        amount_remaining: 1800,
        pre_payment_credit_notes_amount: 600,
        ending_balance: null,
      }),
    ).toEqual(['S1', '2026-12-29', 0, 2400]);
  });
});

describe('prices and quantities', () => {
  const line = (input: Parameters<typeof invoiceDocument>[0]) =>
    valid(invoiceDocument(input)).lines[0];

  it('never rounds a unit price', () => {
    expect(line([{ amount: 6000, quantity: 3 }])).toMatchObject({
      quantity: '3',
      price: '20.00',
      priceBaseQuantity: '1',
    });
    expect(line([{ amount: 10000, quantity: 3 }])).toMatchObject({
      quantity: '3',
      price: '100.00',
      priceBaseQuantity: '3',
    });
    expect(line([{ amount: 5, quantity: 4000 }])).toMatchObject({
      price: '0.05',
      priceBaseQuantity: '4000',
    });
    expect(line([{ amount: 5, quantity: 400 }])?.price).toBe('0.000125');
  });

  it('writes a discount before VAT, even on a price that contains it', () => {
    expect(line([{ amount: 10000, discount: 1000 }])).toMatchObject({
      price: '100.00',
      discount: 1000,
      netAmount: 9000,
    });
    const inclusive = taxRate(20, { inclusive: true });
    expect(line([{ amount: 12000, discount: 1200, rate: inclusive }])).toMatchObject({
      price: '100.00',
      discount: 1000,
      netAmount: 9000,
    });
  });

  it('writes a credited line with a negative quantity', () => {
    const invoice = valid(invoiceDocument([{ amount: 5000 }, { amount: -1234, quantity: 2 }]));
    expect(invoice.lines[1]).toMatchObject({
      quantity: '-2',
      price: '6.17',
      netAmount: -1234,
      discount: 0,
    });
    expect(invoice.totals.excludingVat).toBe(3766);
  });

  it('reads decimal quantities, and falls back to one unit', () => {
    expect(line([{ amount: 250, quantity: 2, quantityDecimal: '2.500' }])).toMatchObject({
      quantity: '2.5',
      price: '1.00',
    });
    for (const quantity of [{ quantity: null }, { quantity: 0 }, { quantityDecimal: '0.12345' }]) {
      expect(line([{ amount: 250, ...quantity }])).toMatchObject({ quantity: '1', price: '2.50' });
    }
  });

  it('keeps every total of Stripe, whatever the lines', async () => {
    const rates = [20, 8.5, 5.5].flatMap((percentage) => [
      taxRate(percentage),
      taxRate(percentage, { inclusive: true }),
    ]);
    await fc.assert(
      fc.property(
        fc.array(
          fc.record({
            // Small lines are where rounding goes wrong.
            amount: fc.oneof(
              fc.integer({ min: 1, max: 9 }),
              fc.integer({ min: 1, max: 5_000_000 }),
            ),
            quantity: fc.integer({ min: 1, max: 999 }),
            discountPercent: fc.integer({ min: 0, max: 100 }),
            rate: fc.constantFrom(...rates),
          }),
          { minLength: 1, maxLength: 8 },
        ),
        (inputs) => {
          const document = invoiceDocument(
            inputs.map(({ discountPercent, ...input }) => ({
              ...input,
              discount: Math.floor((input.amount * discountPercent) / 100),
            })),
          );
          fc.pre(document.invoice.total > 0);
          const { totals } = valid(document);
          expect(totals.includingVat).toBe(document.invoice.total);
        },
      ),
    );
  });
});

describe('rounding', () => {
  /** Stripe can round VAT once, on the total: the lines are then a cent off. */
  const rounded = (difference: number) => {
    const document = invoiceDocument([{ amount: 1000 }, { amount: 3000 }]);
    const [tax] = document.invoice.total_taxes ?? [];
    if (!tax) throw new Error('No tax');
    return {
      ...document,
      invoice: {
        ...document.invoice,
        total: document.invoice.total + difference,
        amount_remaining: document.invoice.total + difference,
        total_taxes: [{ ...tax, taxable_amount: Number(tax.taxable_amount) + difference }],
      },
    };
  };

  it('puts a difference of a cent on the largest line, and says so', () => {
    const result = map(rounded(1));
    expect(result.status).toBe('valid');
    expect(result.issues).toMatchObject([
      { code: 'ROUNDING_ADJUSTED', severity: 'warning', path: 'lines[1].netAmount' },
    ]);
    expect(result.invoice?.lines.map(({ netAmount }) => netAmount)).toEqual([1000, 3001]);
    expect(result.invoice?.totals.includingVat).toBe(4801);
  });

  describe('when the VAT of small lines rounds to nothing', () => {
    const inclusive = taxRate(20, { inclusive: true });
    const overseas = taxRate(8.5, { inclusive: true });

    it.each([
      [
        'with a price that contains the VAT',
        [{ amount: 1, rate: inclusive }, { amount: 2 }, { amount: 1 }],
      ],
      ['in another order', [{ amount: 1 }, { amount: 1, rate: inclusive }, { amount: 2 }]],
      [
        'on lines that cancel each other out',
        [{ amount: 1001 }, { amount: 1001 }, { amount: -1999 }, { amount: 1, rate: inclusive }],
      ],
      // 6 cents contain 0.47 cent of VAT, but 8.5% of 6 cents are 0.51 cent.
      ['at 8.5%, on a price that contains it', [{ amount: 6, rate: overseas }]],
    ])('keeps the total of Stripe, %s', (_, inputs) => {
      const document = invoiceDocument(inputs);
      const { lines, totals, vatBreakdown } = valid(document);
      expect(totals.includingVat).toBe(document.invoice.total);
      expect(lines.map(({ netAmount }) => netAmount)).toEqual(inputs.map(({ amount }) => amount));
      expect(vatBreakdown).toHaveLength(1);
      expect(vatBreakdown[0]?.category).toBe('S');
    });
  });

  it('refuses a larger one', () => {
    const result = map(rounded(50));
    expect(result.status).toBe('invalid');
    expect(codes(result)).toContain('TOTAL_DIFFERS_FROM_STRIPE');
  });

  it('works without the taxable amount', () => {
    const document = invoiceDocument([{ amount: 1000 }, { amount: 3000 }]);
    const total_taxes = (document.invoice.total_taxes ?? []).map((tax) => ({
      ...tax,
      taxable_amount: null,
    }));
    const invoice = { ...document.invoice, total_taxes };
    expect(valid({ ...document, invoice }).totals.excludingVat).toBe(4000);
  });
});

describe('VAT that is not charged', () => {
  const abroad = { customer_address: { country: 'BE' }, customer_tax_ids: [] };

  it('takes the reason from the tax decision', () => {
    const document = invoiceDocument([{ amount: 2000, rate: null }], {
      ...abroad,
      customer_tax_ids: [{ type: 'eu_vat', value: 'BE0123456789' }],
    });
    const taxDecision = decide('BE', 'BE0123456789');
    expect(valid(document, { scope: 'B2BINT', taxDecision })).toMatchObject({
      buyer: { vatNumber: 'BE0123456789', siren: null },
      vatBreakdown: [
        {
          category: 'AE',
          rate: '0',
          taxAmount: 0,
          exemptionCode: 'VATEX-EU-AE',
          exemptionReason: 'Autoliquidation',
        },
      ],
      totals: { vat: 0, includingVat: 2000 },
    });
  });

  it('takes it from the tax rates of this library, or from Stripe Tax', () => {
    const own = taxRate(0, { metadata: { billing_fr_treatment: 'outside_scope' } });
    const outside = map(invoiceDocument([{ amount: 2000, rate: own }], abroad), {
      scope: 'B2BINT',
    });
    expect(outside.invoice?.vatBreakdown).toMatchObject([
      { category: 'G', exemptionCode: 'VATEX-EU-G', exemptionReason: null },
    ]);
    const stripeTax = taxRate(21, { effective_percentage: 0, country: 'BE' });
    const reverse = invoiceDocument(
      [{ amount: 2000, rate: { ...stripeTax, percentage: 0 }, reason: 'reverse_charge' }],
      abroad,
    );
    expect(map(reverse, { scope: 'B2BINT' }).invoice?.vatBreakdown[0]?.category).toBe('AE');
    const exempted = invoiceDocument([{ amount: 2000, rate: null }], {
      ...abroad,
      customer_tax_exempt: 'reverse',
    });
    expect(map(exempted, { scope: 'B2BINT' }).invoice?.vatBreakdown[0]?.category).toBe('AE');
  });

  it('does not count a rate that Stripe did not apply', () => {
    const waived = (amount: number, reason: string, ...others: number[]) => {
      const inputs = [amount, ...others].map((value) => ({ amount: value, reason }));
      const total = amount + others.reduce((sum, value) => sum + value, 0);
      const document = invoiceDocument(inputs, {
        ...abroad,
        customer_tax_exempt: 'reverse',
        customer_tax_ids: [{ type: 'eu_vat', value: 'BE0123456789' }],
        total,
        amount_remaining: total,
      });
      const zero = <Tax extends { amount: number }>(tax: Tax) => ({ ...tax, amount: 0 });
      return {
        ...document,
        invoice: {
          ...document.invoice,
          total_taxes: (document.invoice.total_taxes ?? []).map(zero),
        },
        lines: document.lines.map((line) => ({ ...line, taxes: (line.taxes ?? []).map(zero) })),
      };
    };
    for (const reason of ['reverse_charge', 'customer_exempt']) {
      const result = map(waived(2000, reason), {
        scope: 'B2BINT',
        taxDecision: decide('BE', 'BE0123456789'),
      });
      expect(result).toMatchObject({
        status: 'valid',
        invoice: { vatBreakdown: [{ category: 'AE', rate: '0', taxAmount: 0 }] },
      });
    }
    // The line of a cent alone would not tell.
    const small = map(waived(2000, 'customer_exempt', 1), { scope: 'B2BINT' });
    expect(small.invoice?.vatBreakdown).toMatchObject([{ category: 'AE', taxableAmount: 2001 }]);
    // 20% of 2 cents is charged, and rounds to nothing.
    expect(map(waived(2, 'standard_rated'), { scope: 'B2C' }).invoice?.vatBreakdown).toMatchObject([
      { category: 'S', rate: '20', taxAmount: 0 },
    ]);
  });

  it('never guesses it', () => {
    for (const [rate, reason] of [
      [null, undefined],
      [ZERO, undefined],
      [ZERO, 'not_collecting'],
      [ZERO, 'customer_exempt'],
    ] as const) {
      const result = map(invoiceDocument([{ amount: 2000, rate, ...(reason && { reason }) }]));
      expect(result).toMatchObject({ status: 'invalid', invoice: null });
      expect(codes(result)).toEqual(['VAT_TREATMENT_UNKNOWN']);
    }
  });

  it('accepts the credit of an earlier sale, with the VAT of that sale', () => {
    const taxDecision = decide('GP');
    const now = { amount: 4000, rate: taxRate(8.5) };
    const moved = map(invoiceDocument([{ amount: -1000, proration: true }, now]), { taxDecision });
    expect(moved.invoice?.vatBreakdown).toMatchObject([
      { category: 'S', rate: '20', taxableAmount: -1000, taxAmount: -200 },
      { category: 'S', rate: '8.5', taxableAmount: 4000, taxAmount: 340 },
    ]);
    expect(moved.status).toBe('valid');

    const metadata = { billing_fr_treatment: 'reverse_charge' };
    const abroad = { amount: -1000, proration: true, rate: taxRate(0, { metadata }) };
    expect(
      map(invoiceDocument([abroad, now]), { taxDecision }).invoice?.vatBreakdown,
    ).toMatchObject([
      { category: 'AE', exemptionReason: 'Autoliquidation' },
      { category: 'S', rate: '8.5' },
    ]);
    // Stripe does not tax the sale of today. It tells nothing about a credit of a cent.
    const { invoice, ...document } = invoiceDocument([
      { amount: -1, proration: true },
      { amount: 2000 },
    ]);
    const zero = <Tax extends { amount: number }>(tax: Tax) => ({ ...tax, amount: 0 });
    const untaxed = {
      ...document,
      lines: document.lines.map((line) => ({ ...line, taxes: (line.taxes ?? []).map(zero) })),
      invoice: {
        ...invoice,
        customer_tax_exempt: 'exempt',
        total: 1999,
        amount_remaining: 1999,
        total_taxes: (invoice.total_taxes ?? []).map(zero),
      },
    };
    expect(map(untaxed, { taxDecision: decide('US') })).toMatchObject({
      status: 'valid',
      invoice: {
        lines: [
          { netAmount: -1, vat: { category: 'S', rate: '20' } },
          { netAmount: 2000, vat: { category: 'G' } },
        ],
      },
    });
    // Any other negative line, such as a discount, belongs to the sale of today.
    expect(codes(map(invoiceDocument([{ amount: -500 }, now]), { taxDecision }))).toEqual([
      'VAT_DIFFERS_FROM_DECISION',
    ]);
  });

  it('refuses an invoice that contradicts the decision', () => {
    const guadeloupe = decide('GP');
    const wrong = map(invoiceDocument([{ amount: 2000 }]), { taxDecision: guadeloupe });
    expect(codes(wrong)).toEqual(['VAT_DIFFERS_FROM_DECISION']);
    expect(wrong.issues[0]?.path).toBe('lines[0].vat');
    const charged = map(invoiceDocument([{ amount: 2000 }]), { taxDecision: decide('US') });
    expect(codes(charged)).toEqual(['VAT_DIFFERS_FROM_DECISION']);
    for (const line of [{ rate: null }, { rate: ZERO }, { rate: ZERO, reason: 'not_collecting' }]) {
      const notCharged = invoiceDocument([{ amount: 2000, ...line }]);
      expect(codes(map(notCharged, { taxDecision: decide('FR') }))).toEqual([
        'VAT_DIFFERS_FROM_DECISION',
      ]);
    }
    const right = invoiceDocument([{ amount: 2000, rate: taxRate(8.5) }]);
    expect(map(right, { taxDecision: guadeloupe }).status).toBe('valid');
  });

  it('gives a free line the VAT of the others', () => {
    const invoice = valid(invoiceDocument([{ amount: 0, rate: null }, { amount: 2000 }]));
    expect(invoice.lines[0]?.vat).toEqual({ category: 'S', rate: '20' });
    expect(invoice.vatBreakdown).toHaveLength(1);
  });
});

describe('credit notes', () => {
  it('refers to the invoice it corrects, with positive amounts', () => {
    expect(valid(creditNoteDocument())).toMatchObject({
      kind: 'credit_note',
      number: 'EXEMPLE-0042-CN-01',
      issueDate: '2026-12-30',
      dueDate: '2026-12-30',
      framework: 'S1',
      precedingInvoices: [{ number: 'EXEMPLE-0042', issueDate: '2026-12-29' }],
      lines: [{ quantity: '1', price: '5.00', netAmount: 500, period: null, sourceId: 'cnli_1' }],
      totals: { excludingVat: 500, vat: 100, includingVat: 600, paid: 0, due: 600 },
      source: { stripeId: 'cn_1' },
    });
    const dated = creditNoteDocument(undefined, { effective_at: at('2026-12-31') });
    expect(valid(dated).issueDate).toBe('2026-12-31');
  });

  it('turns a negative invoice into a credit note', () => {
    const downgrade = invoiceDocument([{ amount: -4000 }, { amount: 1000 }]);
    expect(codes(map(downgrade))).toEqual(['PRECEDING_INVOICE_REQUIRED']);
    const precedingInvoices = [{ number: 'EXEMPLE-0041', issueDate: '2026-12-01' }];
    expect(valid(downgrade, { precedingInvoices })).toMatchObject({
      kind: 'credit_note',
      precedingInvoices,
      lines: [
        { quantity: '1', netAmount: 4000 },
        { quantity: '-1', netAmount: -1000 },
      ],
      vatBreakdown: [{ taxableAmount: 3000, taxAmount: 600 }],
      totals: { includingVat: 3600, paid: 0, due: 3600 },
    });
  });

  it('refuses a void one, or one for an invoice without number', () => {
    expect(codes(map(creditNoteDocument(undefined, { status: 'void' })))).toEqual(['VOIDED']);
    const document = creditNoteDocument();
    const invoice = { ...document.invoice, number: null };
    expect(codes(map({ ...document, invoice }))).toEqual(['PRECEDING_INVOICE_REQUIRED']);
  });
});

describe('the buyer', () => {
  const buyer = (
    taxIds: [string, string | null][],
    country = 'FR',
    override: InvoiceMappingOptions['buyer'] = {},
  ) =>
    map(
      invoiceDocument(undefined, {
        customer_address: { country },
        customer_tax_ids: taxIds.map(([type, value]) => ({ type, value })),
      }),
      { buyer: override },
    ).invoice?.buyer;

  it('finds the SIREN in the tax IDs, or in the French VAT number', () => {
    expect(buyer([['fr_siren', '200 000 008']])?.siren).toBe('200000008');
    expect(buyer([['fr_siret', '20000000800017']])).toMatchObject({
      siren: '200000008',
      siret: '20000000800017',
    });
    expect(buyer([['eu_vat', 'FR37200000008']])).toMatchObject({
      siren: '200000008',
      vatNumber: 'FR37200000008',
    });
    expect(buyer([['eu_vat', null]])).toMatchObject({ siren: null, vatNumber: null });
  });

  it('does not invent one for Monaco, whose companies have none', () => {
    expect(buyer([['eu_vat', 'FR37200000008']], 'MC')?.siren).toBeNull();
    expect(buyer([['eu_vat', 'FR00000000001']])?.siren ?? null).toBeNull();
  });

  it('never guesses the electronic address, and lets the caller complete it', () => {
    expect(buyer([['fr_siren', '200000008']])?.electronicAddress).toBeNull();
    expect(buyer([], 'FR', { siren: '200000008', name: 'Autre' })).toMatchObject({
      siren: '200000008',
      name: 'Autre',
    });
  });

  it('reports a malformed VAT number instead of dropping it', () => {
    const document = invoiceDocument(undefined, {
      customer_tax_ids: [
        { type: 'fr_siren', value: '200000008' },
        { type: 'eu_vat', value: 'FR99 200000008' },
      ],
    });
    const result = map(document);
    expect(result.issues.map(({ code, path }) => [code, path])).toEqual([
      ['VAT_NUMBER_INVALID', 'buyer.vatNumber'],
    ]);
    expect(result.invoice?.buyer.vatNumber).toBe('FR99200000008');
  });

  it('keeps what Stripe knows when the caller knows nothing more', () => {
    const unknown = { siren: undefined, vatNumber: undefined } as never;
    expect(buyer([['eu_vat', 'FR37200000008']], 'FR', unknown)).toMatchObject({
      siren: '200000008',
      vatNumber: 'FR37200000008',
    });
    expect(buyer([['eu_vat', 'FR37200000008']], 'FR', { vatNumber: null })?.vatNumber).toBeNull();
  });

  it('reports what is missing instead of failing', () => {
    const document = invoiceDocument(undefined, {
      customer_name: null,
      customer_address: null,
      customer_tax_ids: null,
    });
    const result = map(document, { buyer: {} });
    expect(result.issues.map(({ path }) => path)).toEqual([
      'buyer.name',
      'buyer.address.country',
      'buyer.siren',
      'buyer.electronicAddress',
    ]);
  });
});

describe('documents that cannot be transmitted', () => {
  it.each([
    ['a draft', { number: null, status: 'draft' }, 'NOT_FINALIZED'],
    [
      'an invoice without date',
      { effective_at: null, status_transitions: { finalized_at: null, paid_at: null } },
      'NOT_FINALIZED',
    ],
    // Stripe lets you choose both on a draft.
    [
      'a draft that has a number and a date',
      { status: 'draft', status_transitions: { finalized_at: null, paid_at: null } },
      'NOT_FINALIZED',
    ],
    ['a void invoice', { status: 'void' }, 'VOIDED'],
    ['another currency', { currency: 'usd' }, 'CURRENCY_UNSUPPORTED'],
    ['shipping costs', { shipping_cost: { amount_total: 500 } }, 'SHIPPING_UNSUPPORTED'],
  ])('refuses %s', (_name, overrides, code) => {
    const result = map(invoiceDocument(undefined, overrides));
    expect(result).toMatchObject({ status: 'invalid', invoice: null });
    expect(codes(result)).toEqual([code]);
  });

  it('refuses a preview, which has no identifier', () => {
    const document = invoiceDocument();
    const { id: _, ...invoice } = document.invoice;
    expect(codes(map({ ...document, invoice }))).toEqual(['NOT_FINALIZED']);
  });

  it('refuses a free trial, several taxes on a line, and billing credits', () => {
    const trial = invoiceDocument([{ amount: 0, rate: null, description: 'Essai gratuit' }]);
    expect(codes(map(trial))).toContain('NOTHING_INVOICED');
    const document = invoiceDocument();
    const [line] = document.lines;
    if (!line) throw new Error('No line');
    const taxes = [...(line.taxes ?? []), ...(line.taxes ?? [])];
    expect(codes(map({ ...document, lines: [{ ...line, taxes }] }))).toEqual([
      'MULTIPLE_TAXES_ON_LINE',
    ]);
    const pretax_credit_amounts = [{ amount: 100, type: 'credit_balance_transaction' }];
    expect(codes(map({ ...document, lines: [{ ...line, pretax_credit_amounts }] }))).toEqual([
      'BILLING_CREDITS_UNSUPPORTED',
    ]);
  });
});

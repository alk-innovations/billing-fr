import { describe, expect, it } from 'vitest';
import {
  type InvoiceMappingOptions,
  mapStripeDocument,
  type StripeCreditNoteDocument,
  type StripeInvoiceDocument,
  toCii,
} from '../../../src/invoicing/index.ts';
import {
  at,
  creditNoteDocument,
  decide,
  invoiceDocument,
  options,
  taxRate,
} from '../../support/stripe-documents.ts';

function cii(
  document: StripeInvoiceDocument | StripeCreditNoteDocument,
  extra: Partial<InvoiceMappingOptions> = {},
): string {
  const result = mapStripeDocument(document, { ...options, ...extra });
  if (result.status !== 'valid') throw new Error(JSON.stringify(result.issues, null, 2));
  return toCii(result.invoice);
}

/**
 * The files in tests/fixtures/cii passed the CII schema, the EN 16931 rules and the French rules
 * (version 1.4.0.04 of the FNFE-MPE). When one changes, run `pnpm validate:cii` before you commit.
 */
describe('toCii', () => {
  it.each<[string, () => string]>([
    ['invoice-to-pay', () => cii(invoiceDocument())],
    [
      'invoice-paid-overseas',
      () =>
        cii(
          invoiceDocument([{ amount: 4900, rate: taxRate(8.5) }], {
            amount_remaining: 0,
            status_transitions: { finalized_at: at('2026-12-29'), paid_at: at('2026-12-30') },
            customer_address: {
              line1: '3 rue du Modèle',
              postal_code: '97110',
              city: 'Pointe-à-Pitre',
              country: 'GP',
            },
          }),
          { paymentMeans: { code: '48', label: 'Carte bancaire' } },
        ),
    ],
    [
      'invoice-mixed',
      () =>
        cii(
          invoiceDocument([
            { amount: 10000, quantity: 3, discount: 1000 },
            { amount: -1234, description: 'Temps non utilisé sur Formule Pro' },
            { amount: 999, rate: taxRate(5.5), description: 'Livre numérique' },
            { amount: 0, rate: null, description: 'Option offerte' },
          ]),
          {
            seller: { ...options.seller, vatDueOn: 'debit' },
            paymentTerms: 'Paiement à 30 jours',
            paymentMeans: { code: '58', iban: 'FR7630006000011234567890189' },
          },
        ),
    ],
    ['credit-note', () => cii(creditNoteDocument())],
    [
      'invoice-abroad',
      () =>
        cii(
          invoiceDocument([{ amount: 2000, rate: taxRate(0) }], {
            customer_address: {
              line1: '1 rue du Modèle',
              postal_code: '1000',
              city: 'Bruxelles',
              country: 'BE',
            },
            customer_tax_ids: [{ type: 'eu_vat', value: 'BE0123456749' }],
          }),
          { scope: 'B2BINT', taxDecision: decide('BE', 'BE0123456749'), buyer: {} },
        ),
    ],
  ])('writes %s', async (name, write) => {
    await expect(write()).toMatchFileSnapshot(`../../fixtures/cii/${name}.xml`);
  });

  it('escapes text, and drops characters XML forbids', () => {
    const description = 'A & B <c> "d"\u0000\u000b';
    const xml = cii(invoiceDocument([{ amount: 2000, description }]));
    expect(xml).toContain('<ram:Name>A &amp; B &lt;c&gt; &quot;d&quot;</ram:Name>');
  });

  it('writes no rate outside the scope of VAT', () => {
    const { invoice } = mapStripeDocument(invoiceDocument(), options);
    if (!invoice) throw new Error('No invoice');
    const vat = { category: 'O', rate: '0' } as const;
    const [line] = invoice.lines;
    const [entry] = invoice.vatBreakdown;
    if (!line || !entry) throw new Error('No line');
    const xml = toCii({
      ...invoice,
      lines: [{ ...line, vat }],
      vatBreakdown: [{ ...entry, ...vat, exemptionCode: 'VATEX-EU-O' }],
    });
    expect(xml).not.toContain('RateApplicablePercent');
    expect(xml).toContain('<ram:ExemptionReasonCode>VATEX-EU-O</ram:ExemptionReasonCode>');
  });
});

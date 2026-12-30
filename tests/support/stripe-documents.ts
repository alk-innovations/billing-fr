import { taxInInclusiveAmount, taxOnExclusiveAmount } from '../../src/core/money.ts';
import type {
  InvoiceMappingOptions,
  StripeCreditNoteDocument,
  StripeInvoiceDocument,
  StripeInvoiceLike,
  StripeInvoiceLineLike,
  StripeTaxAmountLike,
} from '../../src/invoicing/index.ts';
import type { StripeTaxRateLike } from '../../src/stripe/index.ts';
import { type DeterminedTaxDecision, resolveVat } from '../../src/tax/index.ts';

/** Every identifier here is synthetic: the numbers pass the checksums, the companies do not exist. */
export const options: InvoiceMappingOptions = {
  seller: {
    name: 'Exemple SaaS SAS',
    siren: '100000009',
    siret: '10000000900017',
    vatNumber: 'FR88100000009',
    address: { line1: '1 rue de l’Exemple', postalCode: '75001', city: 'Paris', country: 'FR' },
    electronicAddress: { scheme: '0225', value: '100000009' },
    vatDueOn: 'receipt',
    legalInformation: 'SAS au capital de 1 000 EUR – RCS Paris 100 000 009',
    terms: {
      latePayment: 'Pénalités de retard : trois fois le taux d’intérêt légal, dès l’échéance.',
      earlyPayment: 'Pas d’escompte pour paiement anticipé.',
    },
  },
  scope: 'B2B',
  buyer: { electronicAddress: { scheme: '0225', value: '200000008' } },
};

export const at = (date: string) => Date.parse(`${date}T10:00:00+01:00`) / 1000;

export interface LineInput {
  readonly amount: number;
  readonly description?: string;
  readonly quantity?: number | null;
  readonly quantityDecimal?: string;
  readonly discount?: number;
  /** Tax rate of the line, or `null` for a line without tax. */
  readonly rate?: StripeTaxRateLike | null;
  readonly reason?: string;
  readonly period?: readonly [string, string];
  /** Gives back, or charges, a part of a period. */
  readonly proration?: boolean;
}

export function taxRate(
  percentage: number,
  overrides: Partial<StripeTaxRateLike> = {},
): StripeTaxRateLike {
  return {
    id: `txr_${percentage}_${overrides.inclusive ? 'inclusive' : 'exclusive'}`,
    active: true,
    percentage,
    inclusive: false,
    country: 'FR',
    metadata: {},
    ...overrides,
  };
}

const VAT_20 = taxRate(20);

function lineOf(input: LineInput, index: number): StripeInvoiceLineLike {
  const { amount, discount = 0, rate = VAT_20, reason = 'not_available' } = input;
  const discounted = amount - discount;
  const tax = !rate
    ? 0
    : rate.inclusive
      ? taxInInclusiveAmount(discounted, rate.percentage)
      : taxOnExclusiveAmount(discounted, rate.percentage);
  const [start, end] = input.period ?? ['2026-12-29', '2027-01-29'];
  return {
    id: `il_${index + 1}`,
    amount,
    description: input.description ?? '1 × Formule Pro (à 20,00 € / mois)',
    quantity: input.quantity === undefined ? 1 : input.quantity,
    ...(input.quantityDecimal && { quantity_decimal: input.quantityDecimal }),
    discount_amounts: discount === 0 ? [] : [{ amount: discount }],
    period: { start: at(start), end: at(end) },
    parent: { subscription_item_details: { proration: input.proration ?? false } },
    taxes: rate
      ? [
          {
            amount: tax,
            tax_behavior: rate.inclusive ? 'inclusive' : 'exclusive',
            tax_rate_details: { tax_rate: rate.id },
            taxability_reason: reason,
            taxable_amount: rate.inclusive ? discounted - tax : discounted,
          },
        ]
      : [],
  };
}

/** Adds the taxes of the lines up, as Stripe does for the document. */
function totalTaxes(lines: readonly StripeInvoiceLineLike[]): StripeTaxAmountLike[] {
  const totals = new Map<string, StripeTaxAmountLike>();
  for (const tax of lines.flatMap((line) => line.taxes ?? [])) {
    const key = `${tax.tax_rate_details?.tax_rate}:${tax.taxability_reason}`;
    const before = totals.get(key);
    totals.set(key, {
      ...tax,
      amount: tax.amount + (before?.amount ?? 0),
      taxable_amount: (tax.taxable_amount ?? 0) + (before?.taxable_amount ?? 0),
    });
  }
  return [...totals.values()];
}

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

function totalOf(lines: readonly StripeInvoiceLineLike[]): number {
  return sum(
    lines.flatMap((line) => [
      line.amount,
      ...(line.discount_amounts ?? []).map(({ amount }) => -amount),
      ...(line.taxes ?? []).flatMap((tax) => (tax.tax_behavior === 'exclusive' ? tax.amount : [])),
    ]),
  );
}

const ratesOf = (inputs: readonly LineInput[]) => [
  ...new Map(
    inputs.flatMap(({ rate = VAT_20 }) => (rate ? [[rate.id, rate] as const] : [])),
  ).values(),
];

export function invoiceDocument(
  inputs: readonly LineInput[] = [{ amount: 2000 }],
  overrides: Partial<StripeInvoiceLike> = {},
): StripeInvoiceDocument {
  const lines = inputs.map(lineOf);
  const total = totalOf(lines);
  return {
    type: 'invoice',
    stripeAccount: null,
    lines,
    taxRates: ratesOf(inputs),
    invoice: {
      id: 'in_1',
      number: 'EXEMPLE-0042',
      status: 'open',
      livemode: false,
      currency: 'eur',
      total,
      amount_remaining: Math.max(0, total),
      starting_balance: 0,
      ending_balance: 0,
      pre_payment_credit_notes_amount: 0,
      due_date: null,
      effective_at: at('2026-12-29'),
      status_transitions: { finalized_at: at('2026-12-29'), paid_at: null },
      customer_name: 'Cliente Exemple SARL',
      customer_tax_exempt: 'none',
      customer_address: {
        line1: '2 avenue du Modèle',
        line2: null,
        postal_code: '69001',
        city: 'Lyon',
        country: 'FR',
      },
      customer_tax_ids: [{ type: 'eu_vat', value: 'FR37 200 000 008' }],
      shipping_cost: null,
      total_taxes: totalTaxes(lines),
      ...overrides,
    },
  };
}

export function creditNoteDocument(
  inputs: readonly LineInput[] = [{ amount: 500, description: 'Geste commercial' }],
  overrides: Partial<StripeCreditNoteDocument['creditNote']> = {},
): StripeCreditNoteDocument {
  const lines = inputs.map(lineOf);
  return {
    type: 'credit_note',
    stripeAccount: null,
    invoice: invoiceDocument().invoice,
    lines: lines.map(({ period: _, ...line }) => ({
      ...line,
      id: line.id.replace('il_', 'cnli_'),
      discount_amounts: line.discount_amounts ?? [],
    })),
    taxRates: ratesOf(inputs),
    creditNote: {
      id: 'cn_1',
      number: 'EXEMPLE-0042-CN-01',
      status: 'issued',
      livemode: false,
      currency: 'eur',
      created: at('2026-12-30'),
      effective_at: null,
      total: totalOf(lines),
      invoice: 'in_1',
      shipping_cost: null,
      total_taxes: totalTaxes(lines),
      ...overrides,
    },
  };
}

/** Tax decision for a business of this country. */
export function decide(country: string, vatNumber?: string): DeterminedTaxDecision {
  const decision = resolveVat({
    seller: { country: 'FR', vatStatus: 'taxable' },
    customer: {
      type: 'company',
      address: { country, postalCode: country === 'FR' ? '69001' : undefined },
      vatNumber,
      vatNumberValidation: vatNumber
        ? { status: 'valid', vatNumber, checkedAt: '2026-12-29T10:00:00Z', source: 'vies' }
        : undefined,
    },
    serviceType: 'saas',
    transactionDate: '2026-12-29',
  });
  if (decision.status !== 'determined') throw new Error(decision.message);
  return decision;
}

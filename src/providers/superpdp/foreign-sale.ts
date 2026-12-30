import {
  divideRoundHalfUp,
  formatDecimal,
  multiplyDecimals,
  parseDecimal,
  pow10,
} from '../../core/decimal.ts';
import { currencyExponent, formatAmount, type MinorUnits } from '../../core/money.ts';
import { legalIdentifierOf } from '../../invoicing/legal-identifier.ts';
import type { ElectronicInvoice, InvoiceLine, InvoiceParty } from '../../invoicing/model.ts';
import { resolveTerritory } from '../../tax/territories/territories.ts';

/** Profile of a declaration that does not come from an electronic invoice: rule S1.12. */
const PROFILE = 'urn.cpro.gouv.fr:1p0:ereporting';
const PRICE_DECIMALS = 6;

/**
 * Country of a party. Stripe also writes French Guiana as `FR` with the postal code 97300, and that
 * sale would then look like one to a business in European France.
 */
function countryOf({ address: { country, postalCode } }: InvoiceParty): string {
  const territory = resolveTerritory({ country, postalCode });
  if (territory.status !== 'resolved' || territory.territory.kind !== 'french') return country;
  // Corsica has a longer code, `FR-20R`.
  return territory.territory.code.slice(0, 2);
}

function party(value: InvoiceParty) {
  const legal = legalIdentifierOf(value);
  // Rule G2.33: next to a SIREN, a VAT number is mandatory. A business of French Guiana has none:
  // another identifier takes its place.
  const taxId = value.vatNumber ?? (legal?.scheme === '0002' ? legal.value : undefined);
  return {
    country: countryOf(value),
    ...(legal && { company_id: legal.value, company_id_scheme_id: legal.scheme }),
    ...(taxId && { tax_registration_id: taxId, tax_registration_id_qualifying_id: 'VAT' }),
  };
}

/**
 * A declaration has no field for the number of units a price is for, so the price of one is rounded.
 * When that changes the amount of the line, such as 1 EUR for ten million tokens, it is declared as
 * one unit at the full price.
 */
function quantityAndPrice(line: InvoiceLine, currency: string) {
  const quantity = parseDecimal(line.quantity);
  const amount = parseDecimal(line.price);
  const base = parseDecimal(line.priceBaseQuantity);
  const units = divideRoundHalfUp(
    amount.units * pow10(PRICE_DECIMALS + base.scale),
    base.units * pow10(amount.scale),
  );
  const price = { units, scale: PRICE_DECIMALS };
  const gross = line.netAmount + line.discount;
  const product = multiplyDecimals(quantity, price);
  const declared = divideRoundHalfUp(
    product.units * pow10(currencyExponent(currency)),
    pow10(product.scale),
  );
  if (declared === BigInt(gross)) {
    return { quantity: line.quantity, price: formatDecimal(price, 2) };
  }
  return { quantity: gross < 0 ? '-1' : '1', price: formatAmount(Math.abs(gross), currency) };
}

/** Writes a sale to a business abroad the way the administration wants it declared. */
export function toForeignSale(invoice: ElectronicInvoice, externalId: string) {
  const amount = (minor: MinorUnits) => formatAmount(minor, invoice.currency);
  const { period, totals } = invoice;
  return {
    external_id: externalId,
    direction: 'out',
    number: invoice.number,
    issue_date: invoice.issueDate,
    ...(invoice.dueDate && { due_date: invoice.dueDate }),
    type_code: invoice.kind === 'invoice' ? '380' : '381',
    currency_code: invoice.currency,
    // UNTDID 2475: VAT due on the date of the invoice. Only stated by sellers who opted for it.
    ...(invoice.vatDueOn === 'debit' && { tax_due_date_type_code: '5' }),
    business_process: { id: invoice.framework, type_id: PROFILE },
    notes: invoice.notes.map(({ code, text }) => ({ subject: code, content: text })),
    references: invoice.precedingInvoices.map(({ number, issueDate }) => ({
      ref_id: number,
      issue_date: issueDate,
    })),
    seller: party(invoice.seller),
    buyer: party(invoice.buyer),
    deliveries: [{ location: { country_id: countryOf(invoice.buyer) } }],
    ...(period && { invoice_period: period }),
    total: {
      tax_exclusive_amount: amount(totals.excludingVat),
      tax_amount: amount(totals.vat),
      currency_code: invoice.currency,
    },
    tax_subtotals: invoice.vatBreakdown.map((vat) => ({
      taxable_amount: amount(vat.taxableAmount),
      tax_amount: amount(vat.taxAmount),
      tax_category: {
        code: vat.category,
        percent: vat.rate,
        ...(vat.exemptionReason && { exemption_reason: vat.exemptionReason }),
        ...(vat.exemptionCode && { exemption_reason_code: vat.exemptionCode }),
      },
    })),
    lines: invoice.lines.map((line) => {
      const { quantity, price } = quantityAndPrice(line, invoice.currency);
      return {
        product_name: line.name,
        billed_quantity: quantity,
        billed_quantity_unit_code: 'C62',
        price: { amount: price },
        ...(line.discount > 0 && {
          allowance_or_charges: [{ charge_indicator: false, amount: amount(line.discount) }],
        }),
        ...(line.period && { invoice_period: line.period }),
      };
    }),
  };
}

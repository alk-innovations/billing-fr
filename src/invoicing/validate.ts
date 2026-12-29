import { type CalendarDate, toCalendarDate } from '../core/dates.ts';
import { divideRoundHalfUp, type ExactDecimal, parseDecimal, pow10 } from '../core/decimal.ts';
import { type MinorUnits, sumAmounts, taxOnExclusiveAmount } from '../core/money.ts';
import { isValidSiren, isValidSiret, parseVatNumber } from '../tax/validation/identifiers.ts';
import { type InvoiceIssue, type InvoiceIssueCode, invoiceIssue } from './issues.ts';
import { legalIdentifierOf } from './legal-identifier.ts';
import type { ElectronicInvoice, InvoiceLine, InvoiceParty, LineVat } from './model.ts';

/** Rates French platforms accept, past ones included (rule BR-FR-16 of the FNFE-MPE). */
const FRENCH_RATES = new Set([0.9, 1.05, 1.75, 2.1, 5.5, 7, 8.5, 9.2, 9.6, 10, 13, 19.6, 20, 20.6]);

type Report = (code: InvoiceIssueCode, path: string) => void;

const isDate = (value: CalendarDate): boolean => {
  try {
    return toCalendarDate(value) === value;
  } catch {
    return false;
  }
};

function decimalOf(value: string, maxScale: number): ExactDecimal | undefined {
  try {
    const decimal = parseDecimal(value);
    return decimal.scale <= maxScale ? decimal : undefined;
  } catch {
    return undefined;
  }
}

function checkParty(
  party: InvoiceParty,
  path: 'seller' | 'buyer',
  { isB2B, livemode }: { readonly isB2B: boolean; readonly livemode: boolean },
  report: Report,
) {
  const { siren, siret, vatNumber, electronicAddress } = party;
  if (!party.name.trim()) report('REQUIRED', `${path}.name`);
  if (!party.address.country) report('REQUIRED', `${path}.address.country`);
  if (!siren) {
    if (isB2B) report('SIREN_REQUIRED', `${path}.siren`);
  } else if (!/^\d{9}$/.test(siren)) report('SIREN_INVALID', `${path}.siren`);
  else if (!isValidSiren(siren)) {
    report(livemode ? 'SIREN_INVALID' : 'TEST_IDENTIFIER', `${path}.siren`);
  }
  if (siret && !(/^\d{14}$/.test(siret) && siret.slice(0, 9) === siren)) {
    report('SIRET_INVALID', `${path}.siret`);
  } else if (siret && !isValidSiret(siret)) {
    report(livemode ? 'SIRET_INVALID' : 'TEST_IDENTIFIER', `${path}.siret`);
  }
  if (vatNumber && !parseVatNumber(vatNumber)) report('VAT_NUMBER_INVALID', `${path}.vatNumber`);
  if (!isB2B) return;
  if (!electronicAddress?.value) {
    report('ELECTRONIC_ADDRESS_REQUIRED', `${path}.electronicAddress`);
  } else if (
    electronicAddress.scheme !== '0225' ||
    !/^\d{9}(_[A-Za-z0-9._-]+)?$/.test(electronicAddress.value) ||
    electronicAddress.value.length > 125 ||
    !electronicAddress.value.startsWith(siren ?? '')
  ) {
    report('ELECTRONIC_ADDRESS_INVALID', `${path}.electronicAddress`);
  }
}

function rateFits({ category, rate }: LineVat, isB2B: boolean): boolean {
  const value = decimalOf(rate, 2);
  if (!value || value.units < 0n) return false;
  if (category !== 'S') return value.units === 0n;
  return value.units > 0n && (!isB2B || FRENCH_RATES.has(Number(rate)));
}

function checkLine(line: InvoiceLine, path: string, isB2B: boolean, report: Report) {
  if (!line.name.trim()) report('REQUIRED', `${path}.name`);
  if (line.discount < 0) report('AMOUNT_NEGATIVE', `${path}.discount`);
  if (line.period && line.period.end < line.period.start)
    report('PERIOD_INVALID', `${path}.period`);
  if (!rateFits(line.vat, isB2B)) report('VAT_RATE_INVALID', `${path}.vat.rate`);

  const quantity = decimalOf(line.quantity, 4);
  const price = decimalOf(line.price, 6);
  const base = decimalOf(line.priceBaseQuantity, 4);
  if (!quantity || quantity.units === 0n) report('QUANTITY_INVALID', `${path}.quantity`);
  if (!price || price.units < 0n || !base || base.units <= 0n) {
    report('PRICE_INVALID', `${path}.price`);
    return;
  }
  if (!quantity?.units) return;
  // quantity * price / base, in cents.
  const gross = divideRoundHalfUp(
    quantity.units * price.units * 100n * pow10(base.scale),
    base.units * pow10(quantity.scale + price.scale),
  );
  if (gross - BigInt(line.discount) !== BigInt(line.netAmount)) {
    report('LINE_AMOUNT_MISMATCH', `${path}.netAmount`);
  }
}

function checkVat(invoice: ElectronicInvoice, report: Report) {
  const keyOf = (vat: LineVat) => `${vat.category}:${Number(vat.rate)}`;
  const nets = new Map<string, MinorUnits[]>();
  for (const line of invoice.lines) {
    nets.set(keyOf(line.vat), [...(nets.get(keyOf(line.vat)) ?? []), line.netAmount]);
  }
  if (nets.size !== invoice.vatBreakdown.length) report('VAT_BREAKDOWN_MISMATCH', 'vatBreakdown');
  invoice.vatBreakdown.forEach((item, index) => {
    const path = `vatBreakdown[${index}]`;
    const amounts = nets.get(keyOf(item));
    if (!amounts || sumAmounts(amounts) !== item.taxableAmount) {
      report('VAT_BREAKDOWN_MISMATCH', `${path}.taxableAmount`);
    }
    if (item.category === 'S') {
      if (!decimalOf(item.rate, 2)) return;
      // VAT may be rounded on each line, or once on the total.
      const tolerance = Math.max(1, amounts?.length ?? 1);
      const expected = taxOnExclusiveAmount(item.taxableAmount, item.rate);
      if (Math.abs(expected - item.taxAmount) > tolerance) {
        report('VAT_BREAKDOWN_MISMATCH', `${path}.taxAmount`);
      }
      return;
    }
    if (item.taxAmount !== 0) report('VAT_BREAKDOWN_MISMATCH', `${path}.taxAmount`);
    if (item.category !== 'Z' && !item.exemptionCode && !item.exemptionReason) {
      report('EXEMPTION_REASON_REQUIRED', path);
    }
  });
  if (invoice.vatBreakdown.some(({ category }) => category === 'AE') && !invoice.buyer.vatNumber) {
    report('VAT_NUMBER_REQUIRED', 'buyer.vatNumber');
  }
}

function checkTotals(
  { totals, lines, vatBreakdown, ...invoice }: ElectronicInvoice,
  report: Report,
) {
  const { excludingVat, vat, includingVat, paid, due } = totals;
  for (const [name, amount] of Object.entries(totals)) {
    if (amount < 0) report('AMOUNT_NEGATIVE', `totals.${name}`);
  }
  if (excludingVat !== sumAmounts(lines.map((line) => line.netAmount))) {
    report('TOTALS_MISMATCH', 'totals.excludingVat');
  }
  if (vat !== sumAmounts(vatBreakdown.map((item) => item.taxAmount))) {
    report('TOTALS_MISMATCH', 'totals.vat');
  }
  if (includingVat !== excludingVat + vat) report('TOTALS_MISMATCH', 'totals.includingVat');
  if (due !== includingVat - paid) report('TOTALS_MISMATCH', 'totals.due');
  if (invoice.framework === 'S2' && (due !== 0 || !invoice.dueDate)) {
    report('FRAMEWORK_MISMATCH', 'framework');
  }
  if (due > 0 && !invoice.dueDate && !invoice.paymentTerms) report('REQUIRED', 'dueDate');
}

function checkNotes({ notes, scope }: ElectronicInvoice, report: Report) {
  const textsOf = (code: string) =>
    notes.filter((note) => note.code === code).map((note) => note.text.trim());
  if (scope === 'B2B') {
    for (const code of ['PMT', 'PMD', 'AAB']) {
      const texts = textsOf(code);
      if (texts.length !== 1 || !texts[0]) report('NOTE_REQUIRED', `notes.${code}`);
    }
  }
  const scopes = textsOf('BAR');
  if (scopes.length !== 1 || scopes[0] !== scope) report('SCOPE_NOTE_MISMATCH', 'notes.BAR');
}

/**
 * Checks an invoice against the rules French platforms apply: mandatory fields, identifiers,
 * amounts and the French rules of the FNFE-MPE. Makes no network call.
 *
 * An empty list does not mean the platform will accept the invoice: only the platform knows whether
 * the buyer exists in the directory, for example.
 */
export function validateInvoice(invoice: ElectronicInvoice): InvoiceIssue[] {
  const issues: InvoiceIssue[] = [];
  const report: Report = (code, path) => issues.push(invoiceIssue(code, path));
  const isB2B = invoice.scope === 'B2B';

  if (!/^[A-Za-z0-9+_/-]{1,35}$/.test(invoice.number)) report('INVOICE_NUMBER_INVALID', 'number');
  if (invoice.currency !== 'EUR') report('CURRENCY_UNSUPPORTED', 'currency');
  if (!isDate(invoice.issueDate)) report('DATE_INVALID', 'issueDate');
  if (invoice.dueDate !== null) {
    if (!isDate(invoice.dueDate)) report('DATE_INVALID', 'dueDate');
    else if (invoice.framework !== 'S2' && invoice.dueDate < invoice.issueDate) {
      report('DUE_DATE_BEFORE_ISSUE_DATE', 'dueDate');
    }
  }
  if (invoice.seller.address.country !== 'FR') {
    report('SELLER_NOT_FRENCH', 'seller.address.country');
  }
  // The seller is always identified. Nothing is reported about a consumer, so nothing is needed.
  const { livemode } = invoice.source;
  checkParty(invoice.seller, 'seller', { isB2B: true, livemode }, report);
  if (isB2B || invoice.scope === 'B2BINT') {
    checkParty(invoice.buyer, 'buyer', { isB2B, livemode }, report);
  }
  if (invoice.scope === 'B2BINT' && !legalIdentifierOf(invoice.buyer)) {
    report('BUYER_IDENTIFIER_REQUIRED', 'buyer');
  }
  if (!invoice.seller.vatNumber) report('REQUIRED', 'seller.vatNumber');

  if (invoice.kind === 'credit_note' && invoice.precedingInvoices.length === 0) {
    report('PRECEDING_INVOICE_REQUIRED', 'precedingInvoices');
  }
  invoice.precedingInvoices.forEach((reference, index) => {
    const path = `precedingInvoices[${index}]`;
    if (!reference.number.trim()) report('REQUIRED', `${path}.number`);
    if (!isDate(reference.issueDate)) report('DATE_INVALID', `${path}.issueDate`);
  });
  if (invoice.period && invoice.period.end < invoice.period.start) {
    report('PERIOD_INVALID', 'period');
  }
  checkNotes(invoice, report);
  if (invoice.lines.length === 0) report('REQUIRED', 'lines');
  invoice.lines.forEach((line, index) => {
    checkLine(line, `lines[${index}]`, isB2B, report);
  });
  checkVat(invoice, report);
  checkTotals(invoice, report);
  const { paymentMeans } = invoice;
  if (paymentMeans && ['30', '58'].includes(paymentMeans.code) && !paymentMeans.iban) {
    report('IBAN_REQUIRED', 'paymentMeans.iban');
  }
  return issues;
}

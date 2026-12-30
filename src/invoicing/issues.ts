import type { Issue } from '../core/issues.ts';

/** `[severity, message, remediation]` of each code. */
export const ISSUES = {
  NOT_FINALIZED: [
    'error',
    'The invoice is a draft: it has no number yet.',
    'Wait for the invoice.finalized event.',
  ],
  VOIDED: [
    'error',
    'The document is void.',
    'Do not transmit it. If it was transmitted before, issue a credit note for the original.',
  ],
  NOTHING_INVOICED: [
    'error',
    'Every line is free, for example during a trial.',
    'Nothing was sold, so there is nothing to transmit.',
  ],
  CURRENCY_UNSUPPORTED: [
    'error',
    'Only invoices in EUR are supported.',
    'Invoice in EUR, or build the document yourself with the VAT amount in EUR.',
  ],
  SHIPPING_UNSUPPORTED: [
    'error',
    'Shipping costs are not supported: this library covers services.',
    'Bill the shipping as an invoice line.',
  ],
  MULTIPLE_TAXES_ON_LINE: [
    'error',
    'The line has several taxes. An invoice line has a single VAT rate.',
    'Apply one tax rate per line in Stripe.',
  ],
  BILLING_CREDITS_UNSUPPORTED: [
    'error',
    'Billing credits were applied to the line. Whether they are a discount or a prepayment that was already taxed depends on how they were granted.',
    'Decide with your accountant, then build the document yourself.',
  ],
  VAT_TREATMENT_UNKNOWN: [
    'error',
    'No VAT is charged on the line, and nothing says why.',
    'Pass the tax decision in taxDecision, or use the tax rates created by StripeTaxRates.',
  ],
  VAT_DIFFERS_FROM_DECISION: [
    'error',
    'Stripe did not charge the VAT of the tax decision.',
    'If the invoice is wrong, correct it with a credit note and a new invoice. Fix the tax rates of the subscription first.',
  ],
  TOTAL_DIFFERS_FROM_STRIPE: [
    'error',
    'The lines and the VAT do not add up to the total of Stripe.',
    'Report the case with the structure of the invoice, without customer data.',
  ],
  ROUNDING_ADJUSTED: [
    'warning',
    'The amount of the line was changed by a few cents, because Stripe rounds VAT on the total.',
    'Nothing to do: the totals are the ones of Stripe.',
  ],
  REQUIRED: ['error', 'The value is missing.', 'Provide it.'],
  SELLER_NOT_FRENCH: [
    'error',
    'The seller must be in mainland France or Corsica.',
    'Other sellers are not supported.',
  ],
  INVOICE_NUMBER_INVALID: [
    'error',
    'French platforms accept numbers of 35 characters at most, made of letters, digits, "-", "+", "_" and "/".',
    'Change the invoice prefix in Stripe for the next invoices.',
  ],
  DATE_INVALID: ['error', 'Expected a calendar date.', 'Pass a date such as "2026-09-01".'],
  DUE_DATE_BEFORE_ISSUE_DATE: [
    'error',
    'The due date is before the issue date.',
    'Check the effective date of the invoice.',
  ],
  SIREN_REQUIRED: [
    'error',
    'The SIREN is missing. It identifies a French business on the invoice and in the directory.',
    'Ask the customer, or look it up on https://annuaire-entreprises.data.gouv.fr.',
  ],
  SIREN_INVALID: [
    'error',
    'Expected a SIREN of nine digits with a valid checksum.',
    'Ask the customer, or look it up on https://annuaire-entreprises.data.gouv.fr.',
  ],
  TEST_IDENTIFIER: [
    'warning',
    'The number has a wrong checksum. It is accepted because the document comes from a Stripe test mode: the companies of a provider sandbox are made up.',
    'Nothing to do in a sandbox. The same number is an error in live mode.',
  ],
  SIRET_INVALID: [
    'error',
    'Expected a SIRET of fourteen digits that starts with the SIREN.',
    'Correct it, or leave it out: it is optional.',
  ],
  BUYER_IDENTIFIER_REQUIRED: [
    'error',
    'The administration needs an identifier for a business customer established abroad or overseas.',
    'Provide the VAT number in the European Union, the SIREN in the French territories that use it, and localIdentifier in New Caledonia and French Polynesia.',
  ],
  VAT_NUMBER_INVALID: [
    'error',
    'The VAT number is malformed.',
    'Correct it, with its country prefix.',
  ],
  VAT_NUMBER_REQUIRED: [
    'error',
    'A reverse charge needs the VAT number of the buyer on the invoice.',
    'Collect it, and check it with VIES.',
  ],
  ELECTRONIC_ADDRESS_REQUIRED: [
    'error',
    'The electronic address on the invoicing network is missing.',
    'Look it up in the directory with your provider. Many companies use their SIREN with scheme 0225, but that is not a rule.',
  ],
  ELECTRONIC_ADDRESS_INVALID: [
    'error',
    'The electronic address is not in the French format.',
    'Use scheme 0225, and a value that starts with the SIREN of the company.',
  ],
  NOTE_REQUIRED: [
    'error',
    'A sentence required on invoices between businesses is missing, or appears twice.',
    'Provide PMT (recovery fee), PMD (late payment) and AAB (early payment discount), once each.',
  ],
  SCOPE_NOTE_MISMATCH: [
    'error',
    'The BAR note must appear once and hold the scope of the document.',
    'Set it to the value of scope.',
  ],
  PRECEDING_INVOICE_REQUIRED: [
    'error',
    'A credit note must refer to the invoice it corrects.',
    'Pass its number and issue date in precedingInvoices.',
  ],
  QUANTITY_INVALID: [
    'error',
    'Expected a quantity other than zero, with four decimals at most.',
    'Correct the quantity.',
  ],
  PRICE_INVALID: [
    'error',
    'Expected a price that is not negative, with six decimals at most, and a base quantity above zero.',
    'Express the price for several units with priceBaseQuantity.',
  ],
  AMOUNT_NEGATIVE: [
    'error',
    'The amount must not be negative.',
    'Use a credit note, whose amounts are positive.',
  ],
  LINE_AMOUNT_MISMATCH: [
    'error',
    'Quantity, price and discount do not give the amount of the line.',
    'Correct one of them.',
  ],
  PERIOD_INVALID: ['error', 'The period ends before it starts.', 'Correct the dates.'],
  VAT_RATE_INVALID: [
    'error',
    'The rate does not match the VAT category, or is not a French rate.',
    'Use a rate above zero for category S, and 0 for the others.',
  ],
  VAT_BREAKDOWN_MISMATCH: [
    'error',
    'The VAT breakdown does not match the lines.',
    'Give one entry per VAT category and rate, with the sum of the lines and their VAT.',
  ],
  EXEMPTION_REASON_REQUIRED: [
    'error',
    'No VAT is charged and the reason is missing.',
    'Provide exemptionCode or exemptionReason.',
  ],
  TOTALS_MISMATCH: ['error', 'The totals do not add up.', 'Recalculate them from the breakdown.'],
  FRAMEWORK_MISMATCH: [
    'error',
    'Framework S2 is for invoices already paid in full, and S1 for the others.',
    'With S2, nothing is due and dueDate is the date of payment.',
  ],
  IBAN_REQUIRED: [
    'error',
    'Payment by credit transfer needs the IBAN to pay to.',
    'Provide paymentMeans.iban.',
  ],
} as const satisfies Record<string, readonly [Issue['severity'], string, string]>;

/** Code of a problem found in an invoice. */
export type InvoiceIssueCode = keyof typeof ISSUES;

/** A problem found in an invoice. */
export type InvoiceIssue = Issue<InvoiceIssueCode>;

export function invoiceIssue(code: InvoiceIssueCode, path: string): InvoiceIssue {
  const [severity, message, remediation] = ISSUES[code];
  return { code, severity, path, message, remediation };
}

export const hasErrors = (issues: readonly Issue[]): boolean =>
  issues.some((issue) => issue.severity === 'error');

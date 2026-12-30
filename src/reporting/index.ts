/**
 * What the French reform requires for each sale, and the data to report.
 *
 * @module reporting
 */

export { type ReportingPeriod, reportingPeriod, type VatRegime } from './periods.ts';
export type { ReportingProvider } from './provider.ts';
export {
  type ReportedTransaction,
  type ReportedVat,
  reverseRecord,
  toReportedTransaction,
} from './records.ts';
export { REPORTING_REFERENCES, type ReportingReferenceId } from './references.ts';
export {
  type DeterminedRoute,
  type PaymentReporting,
  type ReportingInput,
  type ReportingRoute,
  routeSale,
} from './route.ts';
export {
  type CompanySize,
  RECEIVING_MANDATORY_FROM,
  REPORTING_RULES,
  REPORTING_RULES_VERSION,
  type ReportingOutcome,
  type ReportingReviewCode,
  type ReportingRule,
  SENDING_MANDATORY_FROM,
  type TransactionCategory,
} from './rules.ts';
export {
  type DailyPayments,
  type DailyTransactions,
  totalPaymentsByDay,
  totalTransactionsByDay,
} from './totals.ts';
export {
  euConsumerTurnover,
  FRENCH_RETURN_FORM,
  type FrenchReturnBox,
  type FrenchReturnLine,
  type OneStopShopCorrection,
  type OneStopShopSales,
  OSS_DUE_ON_SUPPLY_FROM,
  totalVatReturn,
  type VatDueOptions,
  type VatEntry,
  type VatMoney,
  type VatReturn,
  type VatSale,
  type VatSalePart,
  type VatTotal,
  vatEntriesOf,
} from './vat-return.ts';

/**
 * Electronic invoices made from Stripe documents: mapping, checks and submission.
 *
 * @module invoicing
 */

export type { CalendarDate } from '../core/dates.ts';
export type { Issue } from '../core/issues.ts';
export { toCii } from './cii.ts';
export { documentId } from './document-id.ts';
export {
  type InvoiceMappingOptions,
  type InvoiceMappingResult,
  type InvoiceSeller,
  mapStripeDocument,
} from './from-stripe.ts';
export type { InvoiceIssue, InvoiceIssueCode } from './issues.ts';
export { legalIdentifierOf } from './legal-identifier.ts';
export type {
  ElectronicAddress,
  ElectronicInvoice,
  InvoiceLine,
  InvoiceNote,
  InvoiceParty,
  InvoiceReference,
  InvoiceScope,
  InvoiceSource,
  InvoiceTotals,
  LineVat,
  PaymentMeans,
  PostalAddress,
  ServicePeriod,
  VatBreakdown,
  VatCategory,
} from './model.ts';
export {
  loadStripePayments,
  type PaymentInput,
  type ReportedPayment,
  type StripeInvoicePaymentLike,
  type StripePayment,
  type StripePaymentsClient,
  type StripeRefundLike,
  toReportedPayment,
} from './payments.ts';
export {
  type DirectoryLookup,
  type ElectronicInvoicingProvider,
  type InvoiceEvent,
  type InvoiceEventPage,
  type InvoiceStatus,
  wasDiscarded,
} from './provider.ts';
export {
  type LoadStripeDocumentOptions,
  loadStripeCreditNote,
  loadStripeInvoice,
  type StripeAmountLike,
  type StripeCreditNoteClient,
  type StripeCreditNoteDocument,
  type StripeCreditNoteLike,
  type StripeCreditNoteLineLike,
  type StripeInvoiceClient,
  type StripeInvoiceDocument,
  type StripeInvoiceLike,
  type StripeInvoiceLineLike,
  type StripeLineParentLike,
  type StripeTaxAmountLike,
} from './stripe-documents.ts';
export type { SubmissionOutcome, SubmissionStart, SubmissionStore } from './submission-store.ts';
export { InMemorySubmissionStore } from './submission-store.ts';
export {
  InvoiceSubmitter,
  type InvoiceSubmitterOptions,
  type PaymentReportResult,
  type SubmissionResult,
} from './submitter.ts';
export { validateInvoice } from './validate.ts';

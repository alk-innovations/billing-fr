/**
 * The whole library, configured once for one seller and one Stripe account.
 *
 * @module billing-fr
 */

export {
  BillingFR,
  type BillingFRInvoices,
  type BillingFROptions,
  type BillingFRStripeClient,
  type BillingFRWebhooks,
  type PreparedInvoice,
  type PrepareInvoiceOptions,
  type TaxDecider,
  type TaxSystem,
} from './billing-fr.ts';
export {
  BILLING_FR_ERROR_CODES,
  BillingFRError,
  type BillingFRErrorCode,
  type BillingFRErrorOptions,
  type ErrorDetails,
  isBillingFRError,
} from './core/errors.ts';

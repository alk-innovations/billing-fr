/**
 * The whole library, configured once for one seller and one Stripe account.
 *
 * @module stripe-france
 */

export {
  type ErrorDetails,
  isStripeFranceError,
  STRIPE_FRANCE_ERROR_CODES,
  StripeFranceError,
  type StripeFranceErrorCode,
  type StripeFranceErrorOptions,
} from './core/errors.ts';
export {
  type PreparedInvoice,
  type PrepareInvoiceOptions,
  StripeFrance,
  type StripeFranceClient,
  type StripeFranceInvoices,
  type StripeFranceOptions,
  type StripeFranceWebhooks,
  type TaxDecider,
  type TaxSystem,
} from './stripe-france.ts';

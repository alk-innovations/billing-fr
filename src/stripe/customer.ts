import { BillingFRError } from '../core/errors.ts';
import type { TaxCustomer } from '../tax/decision.ts';
import { parseVatNumber } from '../tax/validation/identifiers.ts';
import type { VatNumberValidation } from '../tax/validation/vat-number-validator.ts';
import type { StripeCustomerLike, StripeTaxIdLike } from './types.ts';

/** What your application knows about a customer and Stripe does not. */
export type CustomerTaxFacts = Omit<TaxCustomer, 'address'> & {
  /**
   * Trust the check Stripe makes with VIES when a VAT number is added. Stripe does not repeat it,
   * and gives neither its date nor a consultation number, so your own check is better evidence.
   * Defaults to `false`.
   */
  readonly useStripeVerification?: boolean;
};

const normalized = (vatNumber: string) => parseVatNumber(vatNumber)?.normalized ?? vatNumber;

/** Reads Stripe's own check of a VAT number. */
function stripeValidation(taxId: StripeTaxIdLike): VatNumberValidation {
  // Stripe does not say when it checked the number.
  const common = { vatNumber: taxId.value, checkedAt: null, source: 'stripe' };
  switch (taxId.verification?.status) {
    case 'verified':
      return { ...common, status: 'valid' };
    case 'unverified':
      return { ...common, status: 'invalid' };
    case 'unavailable':
      return { ...common, status: 'unavailable', reason: 'service_unavailable' };
    default:
      return { ...common, status: 'unavailable', reason: 'not_checked' };
  }
}

/**
 * Turns a Stripe customer into the customer `resolveVat` expects.
 *
 * Stripe knows the billing address and the tax IDs. It does not know the legal form of the customer
 * nor its VAT status: pass them in `facts`, or the decision may ask for them.
 *
 * Retrieve the customer with `expand: ['tax_ids']`. Otherwise the function throws
 * `STRIPE_OBJECT_NOT_EXPANDED`, because it could not tell a customer without a VAT number from a
 * customer whose number was not loaded.
 *
 * @example
 * ```ts
 * const customer = await stripe.customers.retrieve('cus_123', { expand: ['tax_ids'] });
 * if (customer.deleted) throw new Error('This customer was deleted.');
 * const taxCustomer = toTaxCustomer(customer, { type: 'association', vatStatus: 'non_taxable' });
 * ```
 */
export function toTaxCustomer(
  customer: StripeCustomerLike,
  facts: CustomerTaxFacts = {},
): TaxCustomer {
  const { useStripeVerification = false, ...known } = facts;
  const address = {
    country: customer.address?.country,
    postalCode: customer.address?.postal_code,
  };
  if (known.vatNumber !== undefined) return { ...known, address };
  if (!customer.tax_ids) {
    throw new BillingFRError(
      'STRIPE_OBJECT_NOT_EXPANDED',
      'The tax IDs of the customer are not loaded.',
      { remediation: "Retrieve the customer with expand: ['tax_ids']." },
    );
  }
  const vatNumbers = customer.tax_ids.data.filter((taxId) => taxId.type === 'eu_vat');
  const checked = known.vatNumberValidation && normalized(known.vatNumberValidation.vatNumber);
  // The number you checked comes first. A business registered in several member states then uses the
  // one of its own country, and a number Stripe could verify wins over one with a typing mistake.
  const inCountry = vatNumbers.filter(
    ({ value }) => parseVatNumber(value)?.country === address.country,
  );
  const candidates = inCountry.length > 0 ? inCountry : vatNumbers;
  const taxId =
    vatNumbers.find(({ value }) => normalized(value) === checked) ??
    candidates.find(({ verification }) => verification?.status === 'verified') ??
    candidates[0];
  if (!taxId) return { ...known, address };
  return {
    ...known,
    address,
    vatNumber: taxId.value,
    vatNumberValidation:
      known.vatNumberValidation ?? (useStripeVerification ? stripeValidation(taxId) : undefined),
  };
}

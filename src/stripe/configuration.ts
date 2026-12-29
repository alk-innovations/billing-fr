import { StripeFranceError } from '../core/errors.ts';
import type { StripeSubscriptionLike } from './types.ts';

/**
 * Who calculates the tax of a Stripe object.
 *
 * - `stripe_tax`: Stripe Tax (`automatic_tax`).
 * - `tax_rates`: tax rates chosen by you or by this library.
 * - `none`: nobody. No tax is charged.
 */
export type TaxManagement = 'stripe_tax' | 'tax_rates' | 'none';

/** Tells who calculates the tax of a subscription. */
export function taxManagementOf(
  subscription: Pick<StripeSubscriptionLike, 'automatic_tax' | 'default_tax_rates' | 'items'>,
): TaxManagement {
  if (subscription.automatic_tax.enabled) return 'stripe_tax';
  const hasRates =
    (subscription.default_tax_rates?.length ?? 0) > 0 ||
    subscription.items.data.some((item) => (item.tax_rates?.length ?? 0) > 0);
  return hasRates ? 'tax_rates' : 'none';
}

/** Names of the parameters that carry tax rates, at any depth of a Stripe request. */
const TAX_RATE_FIELDS = ['tax_rates', 'default_tax_rates', 'dynamic_tax_rates'];

function firstTaxRatePath(value: unknown, path = ''): string | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  for (const [key, child] of Object.entries(value)) {
    const childPath = Array.isArray(value) ? `${path}[${key}]` : path ? `${path}.${key}` : key;
    if (TAX_RATE_FIELDS.includes(key) && Array.isArray(child) && child.length > 0) return childPath;
    const nested = firstTaxRatePath(child, childPath);
    if (nested) return nested;
  }
  return undefined;
}

/**
 * Checks that the parameters of a Checkout Session, a subscription or an invoice do not mix Stripe
 * Tax and tax rates, and returns them unchanged. Throws `INCOMPATIBLE_TAX_CONFIGURATION` before
 * the request is sent.
 *
 * @example
 * ```ts
 * await stripe.checkout.sessions.create(
 *   assertOneTaxSystem({
 *     mode: 'subscription',
 *     customer: 'cus_123',
 *     line_items: [{ price: 'price_123', quantity: 1 }],
 *     subscription_data: { default_tax_rates: [taxRate.id] },
 *     success_url: 'https://example.com/done',
 *   }),
 * );
 * ```
 */
export function assertOneTaxSystem<Params extends object>(params: Params): Params {
  const { automatic_tax: automaticTax } = params as {
    readonly automatic_tax?: { readonly enabled?: boolean };
  };
  const path = automaticTax?.enabled ? firstTaxRatePath(params) : undefined;
  if (path) {
    throw new StripeFranceError(
      'INCOMPATIBLE_TAX_CONFIGURATION',
      'Stripe Tax and tax rates cannot be used together.',
      {
        remediation: 'Remove automatic_tax to use tax rates, or remove the tax rates.',
        details: { path },
      },
    );
  }
  return params;
}

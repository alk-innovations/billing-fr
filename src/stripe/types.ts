/**
 * The parts of the Stripe objects this library reads. Objects of any supported version of the
 * Stripe SDK can be passed as they are. See decisions/0004-structural-stripe-types.md.
 */

/** A postal address. */
export interface StripeAddressLike {
  readonly line1?: string | null;
  readonly line2?: string | null;
  readonly city?: string | null;
  readonly postal_code?: string | null;
  readonly state?: string | null;
  readonly country?: string | null;
}

/** A tax ID of a customer. */
export interface StripeTaxIdLike {
  /** For example `eu_vat` or `fr_siren`. */
  readonly type: string;
  readonly value: string;
  readonly verification?: { readonly status: string | null } | null;
}

/** A customer. */
export interface StripeCustomerLike {
  readonly id: string;
  readonly address?: StripeAddressLike | null;
  /** Only present when expanded. */
  readonly tax_ids?: { readonly data: readonly StripeTaxIdLike[] };
  /** `exempt` and `reverse` make Stripe charge no tax, whatever the tax rates. */
  readonly tax_exempt?: string | null;
}

/** A tax rate. */
export interface StripeTaxRateLike {
  readonly id: string;
  readonly active: boolean;
  readonly percentage: number;
  /** Rate Stripe Tax really applied, which is 0 when it does not collect tax in the country. */
  readonly effective_percentage?: number | null;
  readonly inclusive: boolean;
  readonly country: string | null;
  readonly metadata: Readonly<Record<string, string>> | null;
}

/** An item of a subscription. */
export interface StripeSubscriptionItemLike {
  readonly id: string;
  readonly price: { readonly tax_behavior?: string | null };
  readonly tax_rates?: readonly StripeTaxRateLike[] | null;
}

/** A subscription. */
export interface StripeSubscriptionLike {
  readonly id: string;
  readonly status: string;
  readonly customer: string | { readonly id: string; readonly tax_exempt?: string | null };
  readonly automatic_tax: { readonly enabled: boolean };
  readonly default_tax_rates?: readonly StripeTaxRateLike[] | null;
  readonly schedule?: string | object | null;
  readonly items: {
    readonly data: readonly StripeSubscriptionItemLike[];
    readonly has_more: boolean;
  };
}

/** Options of a request to Stripe. */
export interface StripeRequestOptionsLike {
  readonly idempotencyKey?: string;
  readonly stripeAccount?: string;
}

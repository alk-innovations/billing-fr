import { BillingFRError } from '../core/errors.ts';
import type { TaxCustomer } from '../tax/decision.ts';
import { type CustomerTaxFacts, toTaxCustomer } from './customer.ts';
import { DraftInvoiceTax, type DraftInvoiceTaxClient } from './draft-invoice-tax.ts';
import { SubscriptionTax, type SubscriptionTaxClient } from './subscription-tax.ts';
import {
  StripeTaxRates,
  type StripeTaxRatesClient,
  type StripeTaxRatesOptions,
} from './tax-rates.ts';
import type {
  StripeCustomerLike,
  StripeRequestOptionsLike,
  StripeSubscriptionLike,
} from './types.ts';

/** The part of the Stripe client that reads customers. */
export interface StripeCustomersClient {
  readonly customers: {
    retrieve(
      id: string,
      params?: { expand?: string[] },
      options?: StripeRequestOptionsLike,
    ): Promise<StripeCustomerLike | { readonly id: string; readonly deleted: true }>;
  };
}

/** The part of the Stripe client used by {@link StripeAdapter}. Pass your `Stripe` instance. */
export type StripeAdapterClient<
  Subscription extends StripeSubscriptionLike = StripeSubscriptionLike,
> = SubscriptionTaxClient<Subscription> &
  DraftInvoiceTaxClient &
  StripeTaxRatesClient &
  StripeCustomersClient;

/** Options of {@link StripeAdapter}. */
export interface StripeAdapterOptions<
  Subscription extends StripeSubscriptionLike = StripeSubscriptionLike,
> {
  readonly stripe: StripeAdapterClient<Subscription>;
  /** Connected account to work on. Defaults to the account of the API key. */
  readonly stripeAccount?: string;
  /** Label of the tax rates on invoices. See {@link StripeTaxRatesOptions}. */
  readonly taxRateName?: StripeTaxRatesOptions['displayName'];
}

/**
 * Connects VAT decisions to one Stripe account: reads the customers, writes the tax rates, and
 * changes the subscriptions. Creating an instance makes no request.
 *
 * @example
 * ```ts
 * const adapter = new StripeAdapter({ stripe });
 * const decision = resolveVat({
 *   seller: { country: 'FR', vatStatus: 'taxable' },
 *   customer: await adapter.customer('cus_123', { type: 'company' }),
 *   serviceType: 'saas',
 *   transactionDate: new Date(),
 * });
 * const plan = await adapter.subscriptions.plan('sub_123', decision);
 * if (plan.status === 'change') await adapter.subscriptions.apply(plan);
 * ```
 */
export class StripeAdapter<Subscription extends StripeSubscriptionLike = StripeSubscriptionLike> {
  /** Finds and creates tax rates. */
  readonly taxRates: StripeTaxRates;
  /** Reviews and changes the VAT of subscriptions. */
  readonly subscriptions: SubscriptionTax<Subscription>;
  /** Reviews and changes the VAT of invoices before they are issued. */
  readonly draftInvoices: DraftInvoiceTax;
  readonly #stripe: StripeCustomersClient;
  readonly #requestOptions: StripeRequestOptionsLike | undefined;

  constructor(options: StripeAdapterOptions<Subscription>) {
    const { stripe, stripeAccount, taxRateName } = options;
    const account = stripeAccount ? { stripeAccount } : {};
    this.#stripe = stripe;
    this.#requestOptions = stripeAccount ? { stripeAccount } : undefined;
    this.taxRates = new StripeTaxRates({
      stripe,
      ...account,
      ...(taxRateName && { displayName: taxRateName }),
    });
    this.subscriptions = new SubscriptionTax<Subscription>({
      stripe,
      taxRates: this.taxRates,
      ...account,
    });
    this.draftInvoices = new DraftInvoiceTax({ stripe, taxRates: this.taxRates, ...account });
  }

  /**
   * Reads a customer (`cus_…`) the way `resolveVat` expects it. Writes nothing.
   *
   * @param facts - What Stripe does not know, such as the legal form. See {@link toTaxCustomer}.
   */
  async customer(customerId: string, facts: CustomerTaxFacts = {}): Promise<TaxCustomer> {
    const customer = await this.#stripe.customers.retrieve(
      customerId,
      { expand: ['tax_ids'] },
      this.#requestOptions,
    );
    if ('deleted' in customer && customer.deleted) {
      throw new BillingFRError('STRIPE_OBJECT_UNSUPPORTED', 'This Stripe customer was deleted.', {
        remediation: 'Decide from the address and the VAT number printed on the invoice.',
        details: { customer: customerId },
      });
    }
    return toTaxCustomer(customer, facts);
  }
}

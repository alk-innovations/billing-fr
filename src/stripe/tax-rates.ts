import { createHash } from 'node:crypto';
import { StripeFranceError } from '../core/errors.ts';
import type { DeterminedTaxDecision, TaxTreatment } from '../tax/decision.ts';
import { FRENCH_TERRITORIES } from '../tax/territories/territories.ts';
import type { StripeRequestOptionsLike, StripeTaxRateLike } from './types.ts';

/** Whether prices contain the VAT (`inclusive`) or the VAT is added to them (`exclusive`). */
export type TaxBehavior = 'inclusive' | 'exclusive';

/** Parameters of a new Stripe tax rate. */
export interface TaxRateParams {
  readonly display_name: string;
  readonly percentage: number;
  readonly inclusive: boolean;
  readonly country?: string;
  readonly jurisdiction?: string;
  readonly tax_type: 'vat';
  readonly metadata: Record<string, string>;
}

/** The part of the Stripe client used by {@link StripeTaxRates}. */
export interface StripeTaxRatesClient {
  readonly taxRates: {
    list(
      params: { limit: number },
      options?: StripeRequestOptionsLike,
    ): AsyncIterable<StripeTaxRateLike>;
    create(params: TaxRateParams, options?: StripeRequestOptionsLike): Promise<StripeTaxRateLike>;
  };
}

/** Metadata key that identifies the tax rates made by this library. */
export const TAX_RATE_METADATA_KEY = 'stripe_france_rate';
/** Metadata key that keeps the treatment, which a 0% rate alone would lose. */
export const TAX_TREATMENT_METADATA_KEY = 'stripe_france_treatment';

const DISPLAY_NAMES: Readonly<Record<TaxTreatment, string>> = {
  taxable: 'TVA',
  reverse_charge: 'Autoliquidation',
  outside_scope: 'TVA non applicable',
  exempt: 'Exonération de TVA',
  zero_rated: 'TVA',
};

/** Options of {@link StripeTaxRates}. */
export interface StripeTaxRatesOptions {
  readonly stripe: StripeTaxRatesClient;
  /** Connected account to work on. Defaults to the account of the API key. */
  readonly stripeAccount?: string;
  /**
   * Label shown to customers on invoices, 50 characters at most. In French by default: `TVA`,
   * `Autoliquidation` or `TVA non applicable`. "Autoliquidation" is the wording French law
   * requires, so keep it for reverse charges.
   */
  readonly displayName?: (decision: DeterminedTaxDecision) => string;
}

/** A tax rate that exists, or the parameters it would be created with. */
export type TaxRateLookup =
  | { readonly status: 'found'; readonly taxRate: StripeTaxRateLike }
  | { readonly status: 'to_create'; readonly params: TaxRateParams };

/** Whether a Stripe tax rate is the one a decision calls for. */
export function isTaxRateFor(
  taxRate: StripeTaxRateLike,
  decision: DeterminedTaxDecision,
  behavior: TaxBehavior,
): boolean {
  const { key, percentage, country, jurisdiction } = describe(decision, behavior);
  if (taxRate.percentage !== percentage || taxRate.inclusive !== (behavior === 'inclusive')) {
    return false;
  }
  const ownKey = taxRate.metadata?.[TAX_RATE_METADATA_KEY];
  if (ownKey) return ownKey === key;
  // A rate you made yourself charges the same VAT. Only a 0% rate needs ours, to keep the reason.
  return (
    decision.treatment === 'taxable' &&
    (!taxRate.country || taxRate.country === country || taxRate.country === jurisdiction)
  );
}

function describe(decision: DeterminedTaxDecision, behavior: TaxBehavior) {
  // The type already says so, but JavaScript callers may pass any decision.
  if (decision.status !== 'determined') {
    throw new StripeFranceError(
      'TAX_DECISION_NOT_APPLICABLE',
      'Only a determined tax decision can be applied in Stripe.',
      { remediation: 'Handle the other statuses first: see reasonCode and message.' },
    );
  }
  const percentage = decision.rate ?? 0;
  if (decision.treatment === 'taxable' && !(percentage > 0 && decision.jurisdiction)) {
    throw new StripeFranceError(
      'TAX_DECISION_NOT_APPLICABLE',
      'A taxable decision needs a rate above zero and a jurisdiction.',
    );
  }
  // Without VAT there is one rate per reason, whatever the country.
  const jurisdiction = decision.treatment === 'taxable' ? decision.jurisdiction : null;
  const french = jurisdiction !== null && jurisdiction in FRENCH_TERRITORIES;
  return {
    key: ['v1', decision.treatment, jurisdiction ?? '-', percentage, behavior].join(':'),
    percentage,
    jurisdiction,
    // Overseas departments are part of France: their own code goes in `jurisdiction` only.
    country: french ? 'FR' : jurisdiction,
  };
}

const regionNames = () => new Intl.DisplayNames(['fr'], { type: 'region' });

/**
 * Finds or creates the Stripe tax rate a decision calls for.
 *
 * Rates are recognized by their metadata, so the same rate is reused by every customer, process and
 * deployment. The percentage of a Stripe tax rate cannot change: a new percentage gives a new rate,
 * and past invoices keep theirs.
 */
export class StripeTaxRates {
  readonly #options: StripeTaxRatesOptions;
  readonly #known = new Map<string, Promise<StripeTaxRateLike>>();

  constructor(options: StripeTaxRatesOptions) {
    this.#options = options;
  }

  /** Looks for the tax rate without creating it. */
  async find(decision: DeterminedTaxDecision, behavior: TaxBehavior): Promise<TaxRateLookup> {
    const { active, params } = await this.#search(decision, behavior);
    return active ? { status: 'found', taxRate: active } : { status: 'to_create', params };
  }

  /**
   * Returns the tax rate, and creates it in Stripe if it does not exist.
   *
   * @example
   * ```ts
   * const taxRate = await taxRates.ensure(decision, 'exclusive');
   * await stripe.subscriptions.create({
   *   customer: 'cus_123',
   *   items: [{ price: 'price_123' }],
   *   default_tax_rates: [taxRate.id],
   * });
   * ```
   */
  async ensure(decision: DeterminedTaxDecision, behavior: TaxBehavior): Promise<StripeTaxRateLike> {
    const { key } = describe(decision, behavior);
    const known = this.#known.get(key);
    if (known) return known;
    const created = this.#ensure(decision, behavior);
    this.#known.set(key, created);
    // A failure must not be remembered.
    created.catch(() => this.#known.delete(key));
    return created;
  }

  async #ensure(
    decision: DeterminedTaxDecision,
    behavior: TaxBehavior,
  ): Promise<StripeTaxRateLike> {
    const { active, archived, params } = await this.#search(decision, behavior);
    if (active) return active;
    // Two processes that create the same rate at once send the same key, and get the same rate. The
    // number of archived rates is part of it, or Stripe would return the archived one again.
    const content = JSON.stringify([params, archived]);
    const hash = createHash('sha256').update(content).digest('hex').slice(0, 32);
    return this.#options.stripe.taxRates.create(params, {
      ...this.#requestOptions(),
      idempotencyKey: `stripe-france-tax-rate-${hash}`,
    });
  }

  async #search(decision: DeterminedTaxDecision, behavior: TaxBehavior) {
    const { key, percentage, jurisdiction, country } = describe(decision, behavior);
    const { stripe, displayName } = this.#options;
    let archived = 0;
    let active: StripeTaxRateLike | undefined;
    for await (const taxRate of stripe.taxRates.list({ limit: 100 }, this.#requestOptions())) {
      if (taxRate.metadata?.[TAX_RATE_METADATA_KEY] !== key) continue;
      if (taxRate.active) {
        active = taxRate;
        break;
      }
      archived += 1;
    }
    const params: TaxRateParams = {
      display_name: displayName?.(decision) ?? DISPLAY_NAMES[decision.treatment],
      percentage,
      inclusive: behavior === 'inclusive',
      ...(country && { country }),
      ...(jurisdiction && { jurisdiction: regionNames().of(jurisdiction) ?? jurisdiction }),
      tax_type: 'vat',
      metadata: {
        [TAX_RATE_METADATA_KEY]: key,
        [TAX_TREATMENT_METADATA_KEY]: decision.treatment,
      },
    };
    return { active, archived, params };
  }

  #requestOptions(): StripeRequestOptionsLike {
    const { stripeAccount } = this.#options;
    return stripeAccount ? { stripeAccount } : {};
  }
}

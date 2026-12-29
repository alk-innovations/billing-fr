import { StripeFranceError } from '../core/errors.ts';
import type { Issue } from '../core/issues.ts';
import type { DeterminedTaxDecision, TaxDecision } from '../tax/decision.ts';
import { type TaxManagement, taxManagementOf } from './configuration.ts';
import {
  isTaxRateFor,
  type StripeTaxRates,
  type TaxBehavior,
  type TaxRateLookup,
} from './tax-rates.ts';
import type {
  StripeRequestOptionsLike,
  StripeSubscriptionItemLike,
  StripeSubscriptionLike,
  StripeTaxRateLike,
} from './types.ts';

/** Parameters of the request that applies a plan. */
export interface SubscriptionTaxUpdateParams {
  readonly default_tax_rates: string[];
  readonly proration_behavior: 'none';
  readonly automatic_tax?: { enabled: false };
  readonly items?: { id: string; tax_rates: '' }[];
}

/** The part of the Stripe client used by {@link SubscriptionTax}. */
export interface SubscriptionTaxClient<
  Subscription extends StripeSubscriptionLike = StripeSubscriptionLike,
> {
  readonly subscriptions: {
    retrieve(
      id: string,
      params?: { expand?: string[] },
      options?: StripeRequestOptionsLike,
    ): Promise<Subscription>;
    update(
      id: string,
      params: SubscriptionTaxUpdateParams,
      options?: StripeRequestOptionsLike,
    ): Promise<Subscription>;
    list(
      params: { limit: number; expand?: string[] },
      options?: StripeRequestOptionsLike,
    ): AsyncIterable<Subscription>;
  };
  readonly subscriptionItems: {
    list(
      params: { subscription: string; limit: number },
      options?: StripeRequestOptionsLike,
    ): AsyncIterable<StripeSubscriptionItemLike>;
  };
}

/** Why a plan cannot be applied as it is. */
export type SubscriptionTaxIssueCode =
  | 'TAX_NOT_DETERMINED'
  | 'SUBSCRIPTION_ENDED'
  | 'SUBSCRIPTION_HAS_SCHEDULE'
  | 'STRIPE_TAX_ENABLED'
  | 'ITEM_TAX_RATES_WOULD_BE_REPLACED'
  | 'PRICE_TAX_BEHAVIOR_UNKNOWN'
  | 'PRICE_TAX_BEHAVIOR_MIXED';

/** Choices the library never makes for you. */
export interface PlanSubscriptionTaxOptions {
  /**
   * Whether the prices contain the VAT. Read from `price.tax_behavior` by default, then from the
   * tax rates in use. Needed when neither says it.
   */
  readonly taxBehavior?: TaxBehavior;
  /** Turn Stripe Tax off on the subscription. Defaults to `false`: the plan is then blocked. */
  readonly replaceStripeTax?: boolean;
  /**
   * Remove tax rates set on single items, which win over the rate of the subscription. Defaults to
   * `false`: the plan is then blocked, since an item may have its own rate for a good reason.
   */
  readonly replaceItemTaxRates?: boolean;
}

/** What would change on a subscription. Nothing is written until `apply`. */
export interface SubscriptionTaxPlan {
  /**
   * - `up_to_date`: the subscription already charges the right VAT.
   * - `change`: call `apply` to change it.
   * - `blocked`: see `issues`.
   */
  readonly status: 'up_to_date' | 'change' | 'blocked';
  readonly subscriptionId: string;
  readonly customerId: string;
  readonly decision: TaxDecision;
  readonly taxBehavior: TaxBehavior | null;
  readonly current: {
    readonly managedBy: TaxManagement;
    /** Rates in use, as percentages. Empty when Stripe Tax decides. */
    readonly percentages: readonly number[];
  };
  /** Tax rate to use, or `null` when the plan is blocked before that. */
  readonly taxRate: TaxRateLookup | null;
  /** Items whose own tax rates would be removed. */
  readonly itemsToClear: readonly string[];
  readonly issues: readonly Issue<SubscriptionTaxIssueCode>[];
  /** State the plan was made from. `apply` refuses to run if it changed. */
  readonly basedOn: string;
}

/** Options of {@link SubscriptionTax}. */
export interface SubscriptionTaxOptions<Subscription extends StripeSubscriptionLike> {
  readonly stripe: SubscriptionTaxClient<Subscription>;
  readonly taxRates: StripeTaxRates;
  /** Connected account to work on. Defaults to the account of the API key. */
  readonly stripeAccount?: string;
}

const MESSAGES: Readonly<Record<SubscriptionTaxIssueCode, readonly [string, string, string]>> = {
  TAX_NOT_DETERMINED: [
    'decision',
    'The tax decision is not determined.',
    'Complete the information the decision asks for, then plan again.',
  ],
  SUBSCRIPTION_ENDED: [
    'status',
    'The subscription has ended.',
    'Nothing to do: it creates no more invoices.',
  ],
  SUBSCRIPTION_HAS_SCHEDULE: [
    'schedule',
    'A subscription schedule sets the tax rates of each phase and would overwrite the change.',
    'Change default_tax_rates in the phases of the schedule, or release the schedule first.',
  ],
  STRIPE_TAX_ENABLED: [
    'automatic_tax.enabled',
    'Stripe Tax calculates the tax of this subscription.',
    'Pass replaceStripeTax: true to turn it off and use a tax rate.',
  ],
  ITEM_TAX_RATES_WOULD_BE_REPLACED: [
    'items',
    'Some items have their own tax rates, different from the decision.',
    'Check why, then pass replaceItemTaxRates: true to use one rate for the whole subscription.',
  ],
  PRICE_TAX_BEHAVIOR_UNKNOWN: [
    'items',
    'The prices do not say whether they contain the VAT.',
    "Pass taxBehavior: 'inclusive' or 'exclusive', or set tax_behavior on the prices.",
  ],
  PRICE_TAX_BEHAVIOR_MIXED: [
    'items',
    'Some prices contain the VAT and others do not: one tax rate cannot serve both.',
    'Set tax rates on each item yourself, or move to prices with the same tax_behavior.',
  ],
};

function issue(code: SubscriptionTaxIssueCode): Issue<SubscriptionTaxIssueCode> {
  const [path, message, remediation] = MESSAGES[code];
  return { code, severity: 'error', path, message, remediation };
}

const idsOf = (rates: readonly StripeTaxRateLike[] | null | undefined) =>
  (rates ?? []).map((rate) => rate.id);

/**
 * Reviews and changes the VAT of existing subscriptions.
 *
 * Every change is made in two steps. `plan` reads and explains, `apply` writes. An address that
 * changes never changes a subscription by itself.
 */
export class SubscriptionTax<Subscription extends StripeSubscriptionLike = StripeSubscriptionLike> {
  readonly #stripe: SubscriptionTaxClient<Subscription>;
  readonly #taxRates: StripeTaxRates;
  readonly #requestOptions: StripeRequestOptionsLike;

  constructor(options: SubscriptionTaxOptions<Subscription>) {
    this.#stripe = options.stripe;
    this.#taxRates = options.taxRates;
    this.#requestOptions = options.stripeAccount ? { stripeAccount: options.stripeAccount } : {};
  }

  /**
   * Compares a subscription with a tax decision, without writing anything.
   *
   * @example
   * ```ts
   * const plan = await subscriptions.plan('sub_123', decision, { replaceStripeTax: true });
   * if (plan.status === 'change') await subscriptions.apply(plan);
   * ```
   */
  async plan(
    subscription: string | Subscription,
    decision: TaxDecision,
    options: PlanSubscriptionTaxOptions = {},
  ): Promise<SubscriptionTaxPlan> {
    const current =
      typeof subscription === 'string'
        ? await this.#stripe.subscriptions.retrieve(subscription, {}, this.#requestOptions)
        : subscription;
    const items = await this.#items(current);
    const defaultRates = current.default_tax_rates ?? [];
    const managedBy = taxManagementOf({ ...current, items: { data: items, has_more: false } });
    const ratesOf = (item: StripeSubscriptionItemLike) =>
      item.tax_rates && item.tax_rates.length > 0 ? item.tax_rates : defaultRates;

    const issues: Issue<SubscriptionTaxIssueCode>[] = [];
    const behaviors = new Set(
      items.map(
        (item): TaxBehavior | undefined =>
          options.taxBehavior ?? priceTaxBehavior(item) ?? rateTaxBehavior(ratesOf(item)),
      ),
    );
    const taxBehavior = behaviors.size === 1 ? ([...behaviors][0] ?? null) : null;

    if (current.status === 'canceled' || current.status === 'incomplete_expired') {
      issues.push(issue('SUBSCRIPTION_ENDED'));
    }
    if (current.schedule) issues.push(issue('SUBSCRIPTION_HAS_SCHEDULE'));
    if (managedBy === 'stripe_tax' && !options.replaceStripeTax) {
      issues.push(issue('STRIPE_TAX_ENABLED'));
    }
    if (behaviors.has(undefined) || behaviors.size === 0) {
      issues.push(issue('PRICE_TAX_BEHAVIOR_UNKNOWN'));
    } else if (behaviors.size > 1) {
      issues.push(issue('PRICE_TAX_BEHAVIOR_MIXED'));
    }

    let taxRate: TaxRateLookup | null = null;
    let itemsToClear: string[] = [];
    let isCurrent = false;
    if (decision.status !== 'determined') {
      issues.push(issue('TAX_NOT_DETERMINED'));
    } else if (taxBehavior) {
      const fits = (rates: readonly StripeTaxRateLike[]) =>
        rates.length === 1 && rates.every((rate) => isTaxRateFor(rate, decision, taxBehavior));
      isCurrent = managedBy === 'tax_rates' && items.every((item) => fits(ratesOf(item)));
      if (!isCurrent) {
        itemsToClear = items
          .filter((item) => (item.tax_rates?.length ?? 0) > 0 && !fits(item.tax_rates ?? []))
          .map((item) => item.id);
        if (itemsToClear.length > 0 && !options.replaceItemTaxRates) {
          issues.push(issue('ITEM_TAX_RATES_WOULD_BE_REPLACED'));
        }
        taxRate = await this.#taxRates.find(decision, taxBehavior);
      }
    }

    // A subscription that has ended, or already charges the right VAT, needs no change.
    const status = issues.length > 0 ? 'blocked' : isCurrent ? 'up_to_date' : 'change';
    return {
      status,
      subscriptionId: current.id,
      customerId: typeof current.customer === 'string' ? current.customer : current.customer.id,
      decision,
      taxBehavior,
      current: {
        managedBy,
        percentages:
          managedBy === 'tax_rates'
            ? [...new Set(items.flatMap((item) => ratesOf(item).map((rate) => rate.percentage)))]
            : [],
      },
      taxRate,
      itemsToClear,
      issues,
      basedOn: fingerprint(current, items),
    };
  }

  /**
   * Plans every subscription that has not ended, one after the other. Use it to review a migration:
   * nothing is written.
   *
   * `decide` receives each subscription with its customer and the tax IDs expanded.
   *
   * @example
   * ```ts
   * for await (const plan of subscriptions.planAll(decide, { replaceStripeTax: true })) {
   *   console.log(plan.subscriptionId, plan.status, plan.current.percentages);
   * }
   * ```
   */
  async *planAll(
    decide: (subscription: Subscription) => TaxDecision | Promise<TaxDecision>,
    options: PlanSubscriptionTaxOptions = {},
  ): AsyncGenerator<SubscriptionTaxPlan, void, undefined> {
    const subscriptions = this.#stripe.subscriptions.list(
      { limit: 100, expand: ['data.customer.tax_ids'] },
      this.#requestOptions,
    );
    for await (const subscription of subscriptions) {
      yield this.plan(subscription, await decide(subscription), options);
    }
  }

  /**
   * Applies a plan. The next invoices use the new tax rate. Invoices that exist, drafts included,
   * keep theirs, and no proration is created.
   *
   * Throws `TAX_PLAN_STALE` if the tax settings of the subscription changed since the plan was
   * made, and `TAX_DECISION_NOT_APPLICABLE` if the plan is blocked. Does nothing when the plan is
   * `up_to_date`.
   */
  async apply(plan: SubscriptionTaxPlan): Promise<{ readonly changed: boolean }> {
    if (plan.status === 'up_to_date') return { changed: false };
    if (
      plan.status === 'blocked' ||
      plan.decision.status !== 'determined' ||
      plan.taxBehavior === null
    ) {
      throw new StripeFranceError('TAX_DECISION_NOT_APPLICABLE', 'This plan is blocked.', {
        remediation: 'Solve the issues of the plan, then plan again.',
        details: { issues: plan.issues.map(({ code }) => code).join(', ') },
      });
    }
    const current = await this.#stripe.subscriptions.retrieve(
      plan.subscriptionId,
      {},
      this.#requestOptions,
    );
    if (fingerprint(current, await this.#items(current)) !== plan.basedOn) {
      throw new StripeFranceError(
        'TAX_PLAN_STALE',
        'The tax settings of the subscription changed since the plan was made.',
        { remediation: 'Plan again and review the new plan.' },
      );
    }
    const decision: DeterminedTaxDecision = plan.decision;
    const taxRate = await this.#taxRates.ensure(decision, plan.taxBehavior);
    await this.#stripe.subscriptions.update(
      plan.subscriptionId,
      {
        default_tax_rates: [taxRate.id],
        proration_behavior: 'none',
        ...(plan.current.managedBy === 'stripe_tax' && { automatic_tax: { enabled: false } }),
        ...(plan.itemsToClear.length > 0 && {
          items: plan.itemsToClear.map((id) => ({ id, tax_rates: '' as const })),
        }),
      },
      this.#requestOptions,
    );
    return { changed: true };
  }

  async #items(subscription: Subscription): Promise<readonly StripeSubscriptionItemLike[]> {
    if (!subscription.items.has_more) return subscription.items.data;
    const items: StripeSubscriptionItemLike[] = [];
    const params = { subscription: subscription.id, limit: 100 };
    for await (const item of this.#stripe.subscriptionItems.list(params, this.#requestOptions)) {
      items.push(item);
    }
    return items;
  }
}

function priceTaxBehavior({ price }: StripeSubscriptionItemLike): TaxBehavior | undefined {
  const behavior = price.tax_behavior;
  return behavior === 'inclusive' || behavior === 'exclusive' ? behavior : undefined;
}

function rateTaxBehavior(rates: readonly StripeTaxRateLike[]): TaxBehavior | undefined {
  const [first] = rates;
  if (!first || rates.some((rate) => rate.inclusive !== first.inclusive)) return undefined;
  return first.inclusive ? 'inclusive' : 'exclusive';
}

/** The settings a plan depends on, in a form that can be compared and stored. */
function fingerprint(
  subscription: StripeSubscriptionLike,
  items: readonly StripeSubscriptionItemLike[],
): string {
  return JSON.stringify([
    subscription.status === 'canceled' || subscription.status === 'incomplete_expired',
    subscription.automatic_tax.enabled,
    Boolean(subscription.schedule),
    idsOf(subscription.default_tax_rates),
    items
      .map((item) => [item.id, item.price.tax_behavior ?? null, idsOf(item.tax_rates)])
      .sort(([a], [b]) => String(a).localeCompare(String(b))),
  ]);
}

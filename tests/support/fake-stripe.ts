import type {
  StripeRequestOptionsLike,
  StripeSubscriptionItemLike,
  StripeSubscriptionLike,
  StripeTaxRateLike,
  SubscriptionTaxClient,
  SubscriptionTaxUpdateParams,
  TaxRateParams,
} from '../../src/stripe/index.ts';

export interface FakeSubscription extends StripeSubscriptionLike {
  readonly id: string;
}

type Mutable<T> = { -readonly [Key in keyof T]: T[Key] };

async function* iterate<T>(values: Iterable<T>): AsyncGenerator<T> {
  yield* values;
}

/**
 * The behavior of Stripe the adapters rely on: pagination, immutable percentages, and idempotency
 * keys that replay the first answer. It is a test double, not proof that Stripe agrees: see
 * tests/stripe-mock for the shape of the requests.
 */
export class FakeStripe implements SubscriptionTaxClient<FakeSubscription> {
  readonly rates = new Map<string, Mutable<StripeTaxRateLike> & { params: TaxRateParams }>();
  readonly store = new Map<string, FakeSubscription>();
  readonly writes: string[] = [];
  readonly requestOptions: (StripeRequestOptionsLike | undefined)[] = [];
  readonly #replays = new Map<string, StripeTaxRateLike>();
  /** Items of subscriptions whose list is longer than what Stripe embeds. */
  readonly allItems = new Map<string, readonly StripeSubscriptionItemLike[]>();
  /** Like Stripe, saves the error under the idempotency key and replays it. */
  failNextWrite = false;
  readonly #failures = new Set<string>();

  readonly taxRates = {
    list: (_params: { limit: number }, options?: StripeRequestOptionsLike) => {
      this.requestOptions.push(options);
      return iterate<StripeTaxRateLike>([...this.rates.values()]);
    },
    create: async (params: TaxRateParams, options?: StripeRequestOptionsLike) => {
      this.requestOptions.push(options);
      const key = options?.idempotencyKey ?? '';
      if (this.failNextWrite || this.#failures.has(key)) {
        this.failNextWrite = false;
        this.#failures.add(key);
        throw Object.assign(new Error('Stripe is down'), { statusCode: 500 });
      }
      const replay = this.#replays.get(key);
      if (replay) return replay;
      this.writes.push('taxRates.create');
      const rate = {
        id: `txr_${this.rates.size + 1}`,
        active: true,
        percentage: params.percentage,
        inclusive: params.inclusive,
        country: params.country ?? null,
        metadata: params.metadata,
        params,
      };
      this.rates.set(rate.id, rate);
      if (options?.idempotencyKey) this.#replays.set(options.idempotencyKey, { ...rate });
      return rate;
    },
  };

  readonly subscriptions = {
    retrieve: async (id: string, _params?: object, options?: StripeRequestOptionsLike) => {
      this.requestOptions.push(options);
      const subscription = this.store.get(id);
      if (!subscription) throw new Error(`No such subscription: ${id}`);
      return subscription;
    },
    update: async (
      id: string,
      params: SubscriptionTaxUpdateParams,
      options?: StripeRequestOptionsLike,
    ) => {
      this.requestOptions.push(options);
      this.writes.push('subscriptions.update');
      const before = await this.subscriptions.retrieve(id);
      const cleared = new Set((params.items ?? []).map((item) => item.id));
      const after: FakeSubscription = {
        ...before,
        automatic_tax: params.automatic_tax ?? before.automatic_tax,
        default_tax_rates: params.default_tax_rates.map((rateId) => {
          const rate = this.rates.get(rateId);
          if (!rate) throw new Error(`No such tax rate: ${rateId}`);
          return rate;
        }),
        items: {
          ...before.items,
          data: before.items.data.map((item) =>
            cleared.has(item.id) ? { ...item, tax_rates: [] } : item,
          ),
        },
      };
      this.store.set(id, after);
      return after;
    },
    list: (_params: { limit: number }, options?: StripeRequestOptionsLike) => {
      this.requestOptions.push(options);
      return iterate([...this.store.values()]);
    },
  };

  readonly subscriptionItems = {
    list: ({ subscription }: { subscription: string }) =>
      iterate(this.allItems.get(subscription) ?? []),
  };

  add(overrides: Partial<FakeSubscription> = {}): FakeSubscription {
    const subscription: FakeSubscription = {
      id: `sub_${this.store.size + 1}`,
      status: 'active',
      customer: { id: 'cus_1', tax_exempt: 'none' },
      automatic_tax: { enabled: false },
      default_tax_rates: [],
      schedule: null,
      items: { data: [item('si_1')], has_more: false },
      ...overrides,
    };
    this.store.set(subscription.id, subscription);
    return subscription;
  }
}

export function item(
  id: string,
  taxBehavior: string | null = 'exclusive',
  taxRates: readonly StripeTaxRateLike[] = [],
): StripeSubscriptionItemLike {
  return { id, price: { tax_behavior: taxBehavior }, tax_rates: taxRates };
}

export function manualRate(overrides: Partial<StripeTaxRateLike> = {}): StripeTaxRateLike {
  return {
    id: 'txr_manual',
    active: true,
    percentage: 20,
    inclusive: false,
    country: 'FR',
    metadata: {},
    ...overrides,
  };
}

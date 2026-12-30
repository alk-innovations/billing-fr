import type {
  DraftInvoiceTaxClient,
  StripeDraftInvoiceLike,
  StripeDraftInvoiceLineLike,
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

export interface FakeInvoice extends StripeDraftInvoiceLike {
  readonly id: string;
  /** `rates` are the rates of the line itself: without them, it follows the invoice. */
  readonly lines: readonly FakeInvoiceLine[];
}

export interface FakeInvoiceLine {
  readonly id: string;
  readonly amount: number;
  readonly rates?: readonly StripeTaxRateLike[];
  readonly proration?: boolean;
  /** What Stripe Tax answers. */
  readonly automatic?: StripeTaxRateLike;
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
export class FakeStripe implements SubscriptionTaxClient<FakeSubscription>, DraftInvoiceTaxClient {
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
    retrieve: async (id: string) => this.#rate(id),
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
      if (before.status === 'paused' && 'proration_behavior' in params) {
        throw new Error('`proration_behavior` is not supported on a paused subscription.');
      }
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

  readonly invoiceStore = new Map<string, FakeInvoice>();
  failNextUpdateLines = false;
  readonly knownRates = new Map<string, StripeTaxRateLike>();

  readonly invoices = {
    retrieve: async (id: string, _params?: object, options?: StripeRequestOptionsLike) => {
      this.requestOptions.push(options);
      return this.#invoice(id);
    },
    listLineItems: (id: string, _params?: object, options?: StripeRequestOptionsLike) => {
      this.requestOptions.push(options);
      const invoice = this.#invoice(id);
      return iterate(
        invoice.lines.map((line): StripeDraftInvoiceLineLike => {
          const own = line.rates?.length ? line.rates : invoice.default_tax_rates;
          // Stripe hides the rates of a customer it exempts.
          const exempt = invoice.customer_tax_exempt !== 'none';
          const applied = exempt
            ? []
            : invoice.automatic_tax.enabled
              ? [line.automatic ?? []].flat()
              : own;
          return {
            id: line.id,
            amount: line.amount,
            parent: { subscription_item_details: { proration: line.proration ?? false } },
            taxes: applied.map((rate) => ({
              amount: Math.round((line.amount * rate.percentage) / 100),
              tax_behavior: rate.inclusive ? 'inclusive' : 'exclusive',
              tax_rate_details: { tax_rate: rate.id },
              taxability_reason: 'not_available',
              taxable_amount: line.amount,
            })),
          };
        }),
      );
    },
    update: async (
      id: string,
      params: { default_tax_rates: string[]; automatic_tax?: { enabled: false } },
      options?: StripeRequestOptionsLike,
    ) => {
      this.requestOptions.push(options);
      this.writes.push('invoices.update');
      const before = this.#invoice(id);
      this.invoiceStore.set(id, {
        ...before,
        automatic_tax: params.automatic_tax ?? before.automatic_tax,
        default_tax_rates: params.default_tax_rates.map((rateId) => this.#rate(rateId)),
      });
    },
    updateLines: async (
      id: string,
      params: { lines: { id: string; tax_rates: string[] }[] },
      options?: StripeRequestOptionsLike,
    ) => {
      this.requestOptions.push(options);
      if (params.lines.length > 50) throw new Error('Array lines exceeded maximum 50 elements.');
      this.writes.push(`invoices.updateLines ${params.lines.length}`);
      const before = this.#invoice(id);
      if (this.failNextUpdateLines) {
        this.failNextUpdateLines = false;
        throw new Error('Stripe is down');
      }
      const changed = new Map(params.lines.map((line) => [line.id, line.tax_rates]));
      this.invoiceStore.set(id, {
        ...before,
        lines: before.lines.map((line) => {
          const ids = changed.get(line.id);
          return ids ? { ...line, rates: ids.map((rateId) => this.#rate(rateId)) } : line;
        }),
      });
    },
  };

  #invoice(id: string): FakeInvoice {
    const invoice = this.invoiceStore.get(id);
    if (!invoice) throw new Error(`No such invoice: ${id}`);
    return invoice;
  }

  #rate(id: string): StripeTaxRateLike {
    const rate = this.rates.get(id) ?? this.knownRates.get(id);
    if (!rate) throw new Error(`No such tax rate: ${id}`);
    return rate;
  }

  addInvoice(overrides: Partial<FakeInvoice> = {}): FakeInvoice {
    const invoice: FakeInvoice = {
      id: `in_${this.invoiceStore.size + 1}`,
      status: 'draft',
      automatic_tax: { enabled: false },
      customer_tax_exempt: 'none',
      default_tax_rates: [],
      lines: [{ id: 'il_1', amount: 1000 }],
      ...overrides,
    };
    this.invoiceStore.set(invoice.id, invoice);
    const rates = invoice.lines.flatMap((line) => [...(line.rates ?? []), line.automatic ?? []]);
    for (const rate of [...invoice.default_tax_rates, ...rates.flat()]) {
      this.knownRates.set(rate.id, rate);
    }
    return invoice;
  }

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

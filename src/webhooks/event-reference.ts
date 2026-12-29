/**
 * The part of a Stripe event this library reads. Every version of the Stripe SDK returns events of
 * this shape.
 */
export interface StripeEventLike {
  readonly id: string;
  readonly type: string;
  readonly account?: string;
  readonly livemode: boolean;
  readonly created: number;
  readonly data: { readonly object: object; readonly previous_attributes?: object };
}

/**
 * What the inbox keeps of a Stripe event: enough to find the object again, and nothing about the
 * customer.
 *
 * Stripe does not deliver events in order, so the state carried by an event may already be stale
 * when it is processed. Handlers must read the current object from Stripe, using `objectId` and,
 * for a connected account, `account`.
 */
export interface StripeEventReference {
  /** Unique across accounts and modes. Use it as an idempotency key. */
  readonly key: string;
  /** `evt_...` */
  readonly eventId: string;
  /** Event type, for example `invoice.finalized`. */
  readonly type: string;
  /** Connected account the event comes from, or `null` for your own account. */
  readonly account: string | null;
  readonly livemode: boolean;
  /** Creation time in Stripe, in seconds since the epoch. Not a processing order. */
  readonly created: number;
  /** Type of the object, for example `invoice`. */
  readonly objectType: string;
  /** Identifier of the object, when it has one. */
  readonly objectId: string | null;
  /** Paths of the fields an `*.updated` event says have changed, without their values. */
  readonly changedFields: readonly string[];
}

function paths(value: unknown, prefix = ''): string[] {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return [prefix];
  const entries = Object.entries(value);
  if (entries.length === 0) return prefix ? [prefix] : [];
  return entries.flatMap(([key, child]) => paths(child, prefix ? `${prefix}.${key}` : key));
}

/** Reduces a verified Stripe event to its reference. */
export function toEventReference(event: StripeEventLike): StripeEventReference {
  const account = event.account ?? null;
  const object = event.data.object as { readonly object?: unknown; readonly id?: unknown };
  return {
    key: `${account ?? 'own'}:${event.livemode ? 'live' : 'test'}:${event.id}`,
    eventId: event.id,
    type: event.type,
    account,
    livemode: event.livemode,
    created: event.created,
    objectType: typeof object.object === 'string' ? object.object : 'unknown',
    objectId: typeof object.id === 'string' ? object.id : null,
    changedFields: paths(event.data.previous_attributes ?? {}),
  };
}

const TAX_FIELDS = ['address', 'tax_exempt', 'tax_ids', 'tax', 'shipping.address'];

/**
 * Whether a `customer.updated` event touches something the VAT decision depends on. It only tells
 * that the decision must be computed again: it never changes a subscription.
 *
 * Tax IDs also have their own events: `customer.tax_id.created`, `.updated` and `.deleted`.
 */
export function mayAffectTax(event: StripeEventReference): boolean {
  if (event.type.startsWith('customer.tax_id.')) return true;
  return (
    event.type === 'customer.updated' &&
    event.changedFields.some((field) =>
      TAX_FIELDS.some((taxField) => field === taxField || field.startsWith(`${taxField}.`)),
    )
  );
}

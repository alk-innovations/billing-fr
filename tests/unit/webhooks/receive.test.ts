import { Stripe } from 'stripe';
import { describe, expect, it, vi } from 'vitest';
import {
  InMemoryWebhookInbox,
  mayAffectTax,
  receiveStripeWebhook,
  toEventReference,
  verifyStripeWebhook,
} from '../../../src/webhooks/index.ts';
import { stripeEvent } from '../../support/stripe-events.ts';

// Signatures are computed locally with this made-up key: no request is ever sent.
const stripe = new Stripe('sk_test_synthetic');
const secret = 'whsec_synthetic_current';
const oldSecret = 'whsec_synthetic_previous';

function signed(event: Stripe.Event, signingSecret = secret, timestamp?: number) {
  const payload = JSON.stringify(event);
  const signature = stripe.webhooks.generateTestHeaderString({
    payload,
    secret: signingSecret,
    ...(timestamp !== undefined && { timestamp }),
  });
  return { payload, signature };
}

const invoiceFinalized = () => stripeEvent('invoice.finalized', { object: 'invoice', id: 'in_1' });

describe('verifyStripeWebhook', () => {
  it('accepts a signed payload, as text or as bytes', () => {
    const { payload, signature } = signed(invoiceFinalized());
    const options = { stripe, signature, secret };
    expect(verifyStripeWebhook({ ...options, payload }).type).toBe('invoice.finalized');
    const bytes = new TextEncoder().encode(payload);
    expect(verifyStripeWebhook({ ...options, payload: bytes }).type).toBe('invoice.finalized');
    expect(verifyStripeWebhook({ ...options, payload: Buffer.from(payload) }).type).toBe(
      'invoice.finalized',
    );
  });

  it('accepts either secret during a rotation', () => {
    const { payload, signature } = signed(invoiceFinalized(), oldSecret);
    const event = verifyStripeWebhook({ stripe, payload, signature, secret: [secret, oldSecret] });
    expect(event.type).toBe('invoice.finalized');
  });

  it('refuses a payload that was changed, or parsed and serialized again', () => {
    const { payload, signature } = signed(invoiceFinalized());
    const reserialized = JSON.stringify(JSON.parse(payload), null, 2);
    expect(() =>
      verifyStripeWebhook({ stripe, payload: reserialized, signature, secret }),
    ).toThrowError(expect.objectContaining({ code: 'WEBHOOK_SIGNATURE_INVALID' }));
  });

  it('explains how to get the raw body when it receives a parsed one', () => {
    const { payload, signature } = signed(invoiceFinalized());
    const parsed = JSON.parse(payload) as string;
    expect(() => verifyStripeWebhook({ stripe, payload: parsed, signature, secret })).toThrowError(
      expect.objectContaining({
        code: 'WEBHOOK_SIGNATURE_INVALID',
        remediation: expect.stringContaining('express.raw()'),
      }),
    );
  });

  it('refuses an old signature and a missing one', () => {
    const { payload, signature } = signed(invoiceFinalized(), secret, 1_600_000_000);
    expect(() => verifyStripeWebhook({ stripe, payload, signature, secret })).toThrow();
    expect(() => verifyStripeWebhook({ stripe, payload, signature: null, secret })).toThrow();
  });

  it('does not leak the payload in the error', () => {
    const { payload } = signed(
      stripeEvent('customer.updated', { object: 'customer', email: 'jane@example.com' }),
    );
    try {
      verifyStripeWebhook({ stripe, payload, signature: 't=1,v1=00', secret });
      expect.unreachable();
    } catch (error) {
      expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain('jane');
      expect((error as Error).cause).toBeUndefined();
    }
  });

  it('refuses an empty secret instead of verifying against nothing', () => {
    const { payload, signature } = signed(invoiceFinalized());
    for (const empty of ['', []]) {
      expect(() => verifyStripeWebhook({ stripe, payload, signature, secret: empty })).toThrowError(
        expect.objectContaining({ code: 'INVALID_CONFIGURATION' }),
      );
    }
  });

  it('keeps test events out of a live endpoint, and unknown accounts out of everything', () => {
    const test = signed(invoiceFinalized());
    expect(() =>
      verifyStripeWebhook({ stripe, ...test, secret, expectedMode: 'live' }),
    ).toThrowError(expect.objectContaining({ code: 'WEBHOOK_MODE_MISMATCH' }));
    const connected = signed(
      stripeEvent('invoice.finalized', { object: 'invoice', id: 'in_2' }, { account: 'acct_2' }),
    );
    expect(() =>
      verifyStripeWebhook({ stripe, ...connected, secret, allowedAccounts: ['acct_1'] }),
    ).toThrowError(expect.objectContaining({ code: 'WEBHOOK_ACCOUNT_MISMATCH' }));
    expect(
      verifyStripeWebhook({
        stripe,
        ...connected,
        secret,
        expectedMode: 'test',
        allowedAccounts: ['acct_2'],
      }).account,
    ).toBe('acct_2');
  });
});

describe('toEventReference', () => {
  it('keeps identifiers and field names, never values', () => {
    const event = stripeEvent(
      'customer.updated',
      { object: 'customer', id: 'cus_1', email: 'jane@example.com', name: 'Jane' },
      {
        id: 'evt_1',
        account: 'acct_1',
        livemode: true,
        previous_attributes: { address: { postal_code: '75001', city: 'Paris' }, name: 'J' },
      },
    );
    const reference = toEventReference(event);
    expect(reference).toEqual({
      key: 'acct_1:live:evt_1',
      eventId: 'evt_1',
      type: 'customer.updated',
      account: 'acct_1',
      livemode: true,
      created: event.created,
      objectType: 'customer',
      objectId: 'cus_1',
      changedFields: ['address.postal_code', 'address.city', 'name'],
    });
    expect(JSON.stringify(reference)).not.toMatch(/jane|75001|Paris/i);
  });

  it('separates the same event identifier across accounts and modes', () => {
    const keys = [
      stripeEvent('invoice.paid', {}, { id: 'evt_1' }),
      stripeEvent('invoice.paid', {}, { id: 'evt_1', livemode: true }),
      stripeEvent('invoice.paid', {}, { id: 'evt_1', account: 'acct_1' }),
    ].map((event) => toEventReference(event).key);
    expect(new Set(keys).size).toBe(3);
  });

  it('copes with an object that has no identifier', () => {
    expect(toEventReference(stripeEvent('balance.available', {}))).toMatchObject({
      objectId: null,
      objectType: 'unknown',
      changedFields: [],
    });
  });
});

describe('mayAffectTax', () => {
  const updated = (previous_attributes: Record<string, unknown>) =>
    toEventReference(
      stripeEvent('customer.updated', { object: 'customer' }, { previous_attributes }),
    );

  it('spots changes of address, exemption and tax identifiers', () => {
    expect(mayAffectTax(updated({ address: { country: 'FR' } }))).toBe(true);
    expect(mayAffectTax(updated({ address: null }))).toBe(true);
    expect(mayAffectTax(updated({ tax_exempt: 'none' }))).toBe(true);
    expect(mayAffectTax(toEventReference(stripeEvent('customer.tax_id.updated', {})))).toBe(true);
  });

  it('ignores the rest', () => {
    expect(mayAffectTax(updated({ name: 'x', metadata: { address: 'x' } }))).toBe(false);
    expect(mayAffectTax(toEventReference(invoiceFinalized()))).toBe(false);
  });
});

describe('receiveStripeWebhook', () => {
  it('records an event once, however many times Stripe delivers it', async () => {
    const inbox = new InMemoryWebhookInbox();
    const { payload, signature } = signed(invoiceFinalized());
    const deliver = () => receiveStripeWebhook({ stripe, payload, signature, secret, inbox });
    const results = await Promise.all([deliver(), deliver(), deliver()]);
    expect(results.map((result) => result.status).sort()).toEqual([
      'duplicate',
      'duplicate',
      'stored',
    ]);
  });

  it('rejects when the inbox is down, so that Stripe delivers the event again', async () => {
    const inbox = new InMemoryWebhookInbox();
    vi.spyOn(inbox, 'store').mockRejectedValue(new Error('database down'));
    const { payload, signature } = signed(invoiceFinalized());
    await expect(
      receiveStripeWebhook({ stripe, payload, signature, secret, inbox }),
    ).rejects.toThrow('database down');
  });
});

import { describe, expect, it } from 'vitest';
import { StripeAdapter, type StripeAdapterClient } from '../../../src/stripe/index.ts';
import { resolveVat } from '../../../src/tax/index.ts';

async function* nothing() {}

function setup(customer: object) {
  const requests: unknown[][] = [];
  const stripe = {
    customers: {
      retrieve: async (...request: unknown[]) => {
        requests.push(request);
        return customer;
      },
    },
    taxRates: { list: nothing, create: async () => customer },
    subscriptions: { retrieve: nothing, update: nothing, list: nothing },
    subscriptionItems: { list: nothing },
  } as unknown as StripeAdapterClient;
  return { stripe, requests };
}

describe('StripeAdapter', () => {
  it('reads a customer the way the VAT engine expects it', async () => {
    const { stripe, requests } = setup({
      id: 'cus_1',
      address: { country: 'FR', postal_code: '97110' },
      tax_ids: { data: [] },
    });
    const adapter = new StripeAdapter({ stripe });

    const decision = resolveVat({
      seller: { country: 'FR', vatStatus: 'taxable' },
      customer: await adapter.customer('cus_1', { type: 'company' }),
      serviceType: 'saas',
      transactionDate: '2026-12-29',
    });

    expect(decision).toMatchObject({ status: 'determined', rate: 8.5 });
    expect(requests).toEqual([['cus_1', { expand: ['tax_ids'] }, undefined]]);
  });

  it('asks for the facts Stripe does not know', async () => {
    const { stripe } = setup({ id: 'cus_1', address: { country: 'FR' }, tax_ids: { data: [] } });

    expect(await new StripeAdapter({ stripe }).customer('cus_1')).not.toHaveProperty('type');
  });

  it('works on a connected account', async () => {
    const { stripe, requests } = setup({ id: 'cus_1', tax_ids: { data: [] } });

    await new StripeAdapter({ stripe, stripeAccount: 'acct_1' }).customer('cus_1');

    expect(requests[0]?.[2]).toEqual({ stripeAccount: 'acct_1' });
  });

  it('refuses a deleted customer', async () => {
    const { stripe } = setup({ id: 'cus_1', deleted: true });

    await expect(new StripeAdapter({ stripe }).customer('cus_1')).rejects.toMatchObject({
      code: 'STRIPE_OBJECT_UNSUPPORTED',
      details: { customer: 'cus_1' },
    });
  });
});

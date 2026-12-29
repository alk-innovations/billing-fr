# Tests

Use invented data, and the test runner of the project. These use Vitest.

## VAT

```ts
import { resolveTax, type TaxCustomer } from '@alk-innovations/stripe-france/tax';
import { describe, expect, it } from 'vitest';

const decideFor = (customer: TaxCustomer) =>
  resolveTax({
    seller: { country: 'FR', vatStatus: 'taxable' },
    customer,
    serviceType: 'saas',
    transactionDate: '2026-12-29',
  });

describe('VAT of our customers', () => {
  it('charges 8.5% in Guadeloupe, even when the address says France', () => {
    const address = { country: 'FR', postalCode: '97110' };
    expect(decideFor({ type: 'company', address })).toMatchObject({
      status: 'determined',
      rate: 8.5,
      jurisdiction: 'GP',
    });
  });

  it('charges 20% in Monaco, without reverse charge', () => {
    expect(decideFor({ type: 'company', address: { country: 'MC' } })).toMatchObject({
      status: 'determined',
      treatment: 'taxable',
      rate: 20,
    });
  });

  it('asks for the VAT status of an association in Belgium', () => {
    expect(decideFor({ type: 'association', address: { country: 'BE' } }).status).toBe(
      'missing_information',
    );
  });
});
```

## Webhooks

`InMemoryWebhookInbox` is made for tests. The Stripe SDK signs test events, without any request:

```ts
import { InMemoryWebhookInbox, receiveStripeWebhook } from '@alk-innovations/stripe-france/webhooks';
import Stripe from 'stripe';
import { expect, it } from 'vitest';

it('stores an event delivered twice only once', async () => {
  const secret = 'whsec_test';
  const payload = JSON.stringify({
    id: 'evt_test_1',
    object: 'event',
    type: 'customer.updated',
    created: 1_798_502_400,
    livemode: false,
    data: { object: { id: 'cus_test_1', object: 'customer' } },
  });
  const stripe = new Stripe('sk_test_unused');
  const signature = stripe.webhooks.generateTestHeaderString({ payload, secret });
  const inbox = new InMemoryWebhookInbox();
  const options = { stripe, payload, signature, secret, inbox };

  expect((await receiveStripeWebhook(options)).status).toBe('stored');
  expect((await receiveStripeWebhook(options)).status).toBe('duplicate');
});
```

## In Stripe test mode

With a key that starts with `sk_test_` only: create a customer in Guadeloupe, subscribe, and read the
draft invoice. Its VAT must be 8.5%. Then run the plan of step 6 and check that it says `up_to_date`.

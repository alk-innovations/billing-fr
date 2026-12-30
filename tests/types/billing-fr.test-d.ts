import type { Stripe } from 'stripe';
import { expectTypeOf, test } from 'vitest';
import { BillingFR, type PreparedInvoice } from '../../src/index.ts';
import { loadStripePayments } from '../../src/invoicing/index.ts';
import { loadStripeVatReturn } from '../../src/stripe/index.ts';

declare const stripe: Stripe;
declare const prepared: PreparedInvoice;
declare const billing: BillingFR;

test('the client of the Stripe SDK is accepted, and its types are kept', () => {
  const typed = new BillingFR({
    stripe,
    seller: { country: 'FR', vatStatus: 'taxable' },
    tax: { managedBy: 'library' },
  });
  expectTypeOf(typed.subscriptions.planAll)
    .parameter(0)
    .parameter(0)
    .toEqualTypeOf<Stripe.Subscription>();
  expectTypeOf(loadStripePayments).toBeCallableWith(stripe, 'in_1');
  const january = { start: '2027-01-01', end: '2027-01-31' } as const;
  expectTypeOf(typed.vatReturn).toBeCallableWith(january);
  expectTypeOf(loadStripeVatReturn).toBeCallableWith(stripe, { ...january, vatDueOn: 'receipt' });
});

test('an external tax engine must be given', () => {
  new BillingFR({
    stripe,
    seller: { country: 'FR', vatStatus: 'taxable' },
    // @ts-expect-error The decider is missing.
    tax: { managedBy: 'external' },
  });
});

test('only a ready invoice can be submitted', () => {
  if (prepared.status === 'ready') {
    expectTypeOf(billing.invoices.submit).toBeCallableWith(prepared);
  }
  // @ts-expect-error It may be invalid.
  billing.invoices.submit(prepared);
});

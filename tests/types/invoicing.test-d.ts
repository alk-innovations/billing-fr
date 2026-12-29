import type { Stripe } from 'stripe';
import { expectTypeOf, test } from 'vitest';
import {
  type InvoiceMappingResult,
  loadStripeCreditNote,
  loadStripeInvoice,
  type StripeInvoiceLike,
  type SubmissionResult,
} from '../../src/invoicing/index.ts';

declare const stripe: Stripe;
declare const result: InvoiceMappingResult;
declare const submission: SubmissionResult;

test('the client and the objects of the Stripe SDK are accepted', () => {
  expectTypeOf(loadStripeInvoice).toBeCallableWith(stripe, 'in_1');
  expectTypeOf(loadStripeCreditNote).toBeCallableWith(stripe, 'cn_1', { stripeAccount: 'acct_1' });
  expectTypeOf<Stripe.Invoice>().toExtend<StripeInvoiceLike>();
});

test('a valid mapping has an invoice', () => {
  if (result.status === 'valid') expectTypeOf(result.invoice).not.toBeNullable();
});

test('only a submitted invoice has a reference', () => {
  if (submission.status === 'submitted') {
    expectTypeOf(submission.providerReference).toBeString();
  } else {
    expectTypeOf(submission).not.toHaveProperty('providerReference');
  }
});

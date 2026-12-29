import { describe, expect, it, vi } from 'vitest';
import {
  loadStripeCreditNote,
  loadStripeInvoice,
  type StripeCreditNoteClient,
} from '../../../src/invoicing/index.ts';
import { creditNoteDocument, invoiceDocument, taxRate } from '../../support/stripe-documents.ts';

async function* iterate<Item>(items: readonly Item[]) {
  yield* items;
}

/** A Stripe client that holds one invoice, one credit note and their tax rates. */
function client() {
  const reduced = taxRate(5.5);
  const invoice = invoiceDocument([
    { amount: 2000 },
    { amount: 1000 },
    { amount: 500, rate: reduced },
    { amount: 0, rate: null },
  ]);
  const creditNote = creditNoteDocument();
  const rates = [...invoice.taxRates, ...creditNote.taxRates];
  const stripe = {
    invoices: {
      retrieve: vi.fn(async () => invoice.invoice),
      listLineItems: vi.fn(() => iterate(invoice.lines)),
    },
    creditNotes: {
      retrieve: vi.fn(async () => creditNote.creditNote),
      listLineItems: vi.fn(() => iterate(creditNote.lines)),
    },
    taxRates: {
      retrieve: vi.fn(async (id: string) => {
        const rate = rates.find((candidate) => candidate.id === id);
        if (!rate) throw new Error(`Unknown rate ${id}`);
        return rate;
      }),
    },
  } satisfies StripeCreditNoteClient;
  return { stripe, invoice, creditNote };
}

describe('loaders', () => {
  it('reads every line, and each tax rate once', async () => {
    const { stripe, invoice } = client();
    const loaded = await loadStripeInvoice(stripe, 'in_1');
    expect(loaded.lines).toHaveLength(4);
    expect(loaded.invoice).toBe(invoice.invoice);
    expect(loaded.stripeAccount).toBeNull();
    expect(stripe.taxRates.retrieve.mock.calls.map(([id]) => id)).toEqual([
      'txr_20_exclusive',
      'txr_5.5_exclusive',
    ]);
    expect(stripe.invoices.listLineItems).toHaveBeenCalledWith('in_1', { limit: 100 }, {});
  });

  it('reads the invoice of a credit note, expanded or not', async () => {
    const { stripe, creditNote } = client();
    await loadStripeCreditNote(stripe, 'cn_1');
    expect(stripe.invoices.retrieve).toHaveBeenLastCalledWith('in_1', {}, {});
    stripe.creditNotes.retrieve.mockResolvedValue({
      ...creditNote.creditNote,
      invoice: { id: 'in_2' },
    });
    await loadStripeCreditNote(stripe, 'cn_1');
    expect(stripe.invoices.retrieve).toHaveBeenLastCalledWith('in_2', {}, {});
  });

  it('reads everything from the connected account', async () => {
    const { stripe } = client();
    const loaded = await loadStripeCreditNote(stripe, 'cn_1', { stripeAccount: 'acct_1' });
    expect(loaded.stripeAccount).toBe('acct_1');
    const calls = [
      ...stripe.creditNotes.retrieve.mock.calls,
      ...stripe.creditNotes.listLineItems.mock.calls,
      ...stripe.invoices.retrieve.mock.calls,
      ...stripe.taxRates.retrieve.mock.calls,
    ] as unknown[][];
    expect(calls).toHaveLength(4);
    for (const call of calls) expect(call.at(-1)).toEqual({ stripeAccount: 'acct_1' });
  });
});

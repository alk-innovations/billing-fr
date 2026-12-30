import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BillingFRError } from '../../../src/core/errors.ts';
import {
  documentId,
  type ElectronicInvoice,
  type ElectronicInvoicingProvider,
  InMemorySubmissionStore,
  type InvoiceStatus,
  InvoiceSubmitter,
  mapStripeDocument,
  toReportedPayment,
} from '../../../src/invoicing/index.ts';
import { at, invoiceDocument, options } from '../../support/stripe-documents.ts';

function map(
  overrides: Parameters<typeof invoiceDocument>[1] = {},
  lines?: Parameters<typeof invoiceDocument>[0],
): ElectronicInvoice {
  const result = mapStripeDocument(invoiceDocument(lines, overrides), options);
  if (!result.invoice) throw new Error(JSON.stringify(result.issues));
  return result.invoice;
}

const invoice = map();
let now = 0;
let store: InMemorySubmissionStore;
const provider = {
  name: 'fake',
  environment: 'sandbox',
  submitInvoice: vi.fn<ElectronicInvoicingProvider['submitInvoice']>(),
  findInvoice: vi.fn<ElectronicInvoicingProvider['findInvoice']>(),
  getInvoiceEvents: vi.fn<ElectronicInvoicingProvider['getInvoiceEvents']>(),
  listInvoiceEvents: vi.fn<ElectronicInvoicingProvider['listInvoiceEvents']>(),
  lookupCompany: vi.fn<ElectronicInvoicingProvider['lookupCompany']>(),
  reportInvoicePayment: vi.fn<ElectronicInvoicingProvider['reportInvoicePayment']>(),
  findInvoicePayment: vi.fn<ElectronicInvoicingProvider['findInvoicePayment']>(),
} satisfies ElectronicInvoicingProvider;
let submitter: InvoiceSubmitter;

beforeEach(() => {
  vi.resetAllMocks();
  provider.submitInvoice.mockResolvedValue({ providerReference: '7' });
  provider.findInvoice.mockResolvedValue(null);
  store = new InMemorySubmissionStore({ now: () => now });
  submitter = new InvoiceSubmitter({ provider, store });
});

const unknown = () => new BillingFRError('SUBMISSION_OUTCOME_UNKNOWN', 'Unknown');
const sent = { status: 'submitted', providerReference: '7' };

describe('submit', () => {
  it('sends an invoice once', async () => {
    expect(await submitter.submit(invoice)).toEqual({ ...sent, sentNow: true });
    expect(await submitter.submit(invoice)).toEqual({ ...sent, sentNow: false });
    expect(provider.submitInvoice).toHaveBeenCalledExactlyOnceWith(invoice, {
      externalId: 'own:test:in_1',
      beforeSending: expect.any(Function),
    });
  });

  it('sends it once when several workers try together', async () => {
    const results = await Promise.all(Array.from({ length: 10 }, () => submitter.submit(invoice)));
    expect(results.filter(({ status }) => status === 'submitted')).toHaveLength(1);
    expect(results.filter(({ status }) => status === 'in_progress')).toHaveLength(9);
    expect(provider.submitInvoice).toHaveBeenCalledOnce();
  });

  it('recognizes an invoice that was paid in the meantime', async () => {
    await submitter.submit(invoice);
    const paid = map({
      amount_remaining: 0,
      status_transitions: { finalized_at: at('2026-12-29'), paid_at: at('2026-12-30') },
    });
    expect(paid.framework).toBe('S2');
    expect(await submitter.submit(paid)).toEqual({ ...sent, sentNow: false });
  });

  it('refuses another content for the same document', async () => {
    await submitter.submit(invoice);
    expect(await submitter.submit(map({}, [{ amount: 3000 }]))).toEqual({ status: 'conflict' });
    expect(provider.submitInvoice).toHaveBeenCalledOnce();
  });

  it('sends nothing in a dry run, or when the invoice is invalid', async () => {
    expect(await submitter.submit(invoice, { dryRun: true })).toEqual({ status: 'ready' });
    const invalid = { ...invoice, number: 'N° 1' };
    expect(await submitter.submit(invalid)).toMatchObject({
      status: 'invalid',
      issues: [{ code: 'INVOICE_NUMBER_INVALID' }],
    });
    expect(provider.submitInvoice).not.toHaveBeenCalled();
    expect(await submitter.submit(invoice)).toMatchObject({ sentNow: true });
  });

  it('refuses sales that are not e-invoiced, and the wrong environment', async () => {
    await expect(submitter.submit({ ...invoice, scope: 'B2C' })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
    const live = { ...invoice, source: { ...invoice.source, livemode: true } };
    await expect(submitter.submit(live)).rejects.toMatchObject({
      code: 'PROVIDER_ENVIRONMENT_MISMATCH',
    });
    expect(provider.submitInvoice).not.toHaveBeenCalled();
  });

  it('allows a new attempt at once when nothing was sent', async () => {
    const limited = new BillingFRError('PROVIDER_RATE_LIMITED', 'Later', { retryable: true });
    provider.submitInvoice.mockRejectedValueOnce(limited);
    await expect(submitter.submit(invoice)).rejects.toBe(limited);
    expect(await submitter.submit(invoice)).toMatchObject({ sentNow: true });
    expect(provider.findInvoice).not.toHaveBeenCalled();
  });
});

describe('an unknown outcome', () => {
  const failOnce = async (error: unknown) => {
    provider.submitInvoice.mockRejectedValueOnce(error);
    await expect(submitter.submit(invoice)).rejects.toMatchObject({
      code: 'SUBMISSION_OUTCOME_UNKNOWN',
    });
    expect(await submitter.submit(invoice)).toEqual({ status: 'in_progress' });
    now += 301_000;
  };

  it('is settled by asking the provider, which has the invoice', async () => {
    await failOnce(unknown());
    provider.findInvoice.mockResolvedValue({ providerReference: '7' });
    expect(await submitter.submit(invoice)).toEqual({ ...sent, sentNow: false });
    expect(provider.findInvoice).toHaveBeenCalledExactlyOnceWith('own:test:in_1', {
      sentAfter: '2026-12-29T09:00:00.000Z',
      scope: 'B2B',
    });
    expect(await submitter.submit(invoice)).toEqual({ ...sent, sentNow: false });
    expect(provider.submitInvoice).toHaveBeenCalledOnce();
  });

  it('is settled by asking the provider, which never got it', async () => {
    await failOnce(new Error('bug in the provider'));
    expect(await submitter.submit(invoice)).toEqual({ ...sent, sentNow: true });
    expect(provider.submitInvoice).toHaveBeenCalledTimes(2);
  });

  it('stays unknown while the provider cannot be asked', async () => {
    await failOnce(unknown());
    provider.findInvoice.mockRejectedValueOnce(new Error('down'));
    await expect(submitter.submit(invoice)).rejects.toThrow('down');
    expect(await submitter.submit(invoice)).toEqual({ status: 'in_progress' });
    expect(provider.submitInvoice).toHaveBeenCalledOnce();
  });

  it('reveals a content that changed after it was sent', async () => {
    await failOnce(unknown());
    provider.findInvoice.mockResolvedValue({ providerReference: '7' });
    const changed = map({}, [{ amount: 3000 }]);
    expect(await submitter.submit(changed)).toEqual({ status: 'conflict' });
    expect(provider.submitInvoice).toHaveBeenCalledOnce();
  });
});

describe('reportPayment', () => {
  const payment = toReportedPayment(invoice, {
    id: 'inpay_1',
    date: '2026-12-30',
    amount: invoice.totals.includingVat,
  });
  const reported = { status: 'submitted', providerReference: '90' };

  it('reports each payment once, apart from the invoice', async () => {
    provider.reportInvoicePayment.mockResolvedValue({ providerReference: '90' });
    await submitter.submit(invoice);
    const report = (item = payment) => submitter.reportPayment(invoice, '7', item);
    expect(await report()).toEqual({ ...reported, sentNow: true });
    expect(await report()).toEqual({ ...reported, sentNow: false });
    expect(await report({ ...payment, date: '2026-12-31' as typeof payment.date })).toEqual({
      status: 'conflict',
    });
    expect(provider.reportInvoicePayment).toHaveBeenCalledExactlyOnceWith('7', payment, {
      beforeSending: expect.any(Function),
    });
    await report({ ...payment, id: 'own:test:inpay_2' });
    expect(provider.reportInvoicePayment).toHaveBeenCalledTimes(2);
  });

  it('looks for the payment before it repeats an attempt with an unknown outcome', async () => {
    provider.reportInvoicePayment.mockRejectedValueOnce(unknown());
    await expect(submitter.reportPayment(invoice, '7', payment)).rejects.toMatchObject({
      code: 'SUBMISSION_OUTCOME_UNKNOWN',
    });
    now += 301_000;
    provider.findInvoicePayment.mockResolvedValue({ providerReference: '90' });
    expect(await submitter.reportPayment(invoice, '7', payment)).toEqual({
      ...reported,
      sentNow: false,
    });
    expect(provider.findInvoicePayment).toHaveBeenCalledExactlyOnceWith('7', payment);
    expect(provider.reportInvoicePayment).toHaveBeenCalledOnce();
  });

  it('never declares the same money twice when a payment is corrected after an unknown outcome', async () => {
    provider.reportInvoicePayment.mockRejectedValueOnce(unknown());
    await expect(submitter.reportPayment(invoice, '7', payment)).rejects.toMatchObject({
      code: 'SUBMISSION_OUTCOME_UNKNOWN',
    });
    now += 301_000;
    // The provider only knows payments by their day and amounts: it cannot find the first one.
    provider.findInvoicePayment.mockResolvedValue(null);
    const corrected = { ...payment, date: '2026-12-31' as typeof payment.date };
    expect(await submitter.reportPayment(invoice, '7', corrected)).toEqual({ status: 'conflict' });
    expect(provider.reportInvoicePayment).toHaveBeenCalledOnce();

    // The first content settles it.
    now += 301_000;
    provider.findInvoicePayment.mockResolvedValue({ providerReference: '90' });
    expect(await submitter.reportPayment(invoice, '7', payment)).toEqual({
      ...reported,
      sentNow: false,
    });
  });

  it('reports a payment again on the invoice that replaces an invalid one', async () => {
    provider.reportInvoicePayment.mockResolvedValue({ providerReference: '90' });
    await submitter.reportPayment(invoice, '7', payment);
    expect(await submitter.reportPayment(invoice, '8', payment)).toMatchObject({ sentNow: true });
    expect(provider.reportInvoicePayment.mock.calls.map(([reference]) => reference)).toEqual([
      '7',
      '8',
    ]);
  });
});

it('reports no payment for a sale to a business abroad', async () => {
  const payment = toReportedPayment(invoice, { id: 'inpay_1', date: '2026-12-30', amount: 2400 });
  await expect(
    submitter.reportPayment({ ...invoice, scope: 'B2BINT' }, 'b2bint:9', payment),
  ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  expect(provider.reportInvoicePayment).not.toHaveBeenCalled();
});

describe('a slow provider', () => {
  /** Waits before it sends, as when it is rate limited, and counts what it really sends. */
  const slow = (seconds: number, outcome: () => { providerReference: string }) => {
    const sentAt: number[] = [];
    provider.submitInvoice.mockImplementation(async (_invoice, { beforeSending }) => {
      now += seconds * 1000;
      await beforeSending?.();
      sentAt.push(now);
      return outcome();
    });
    return sentAt;
  };

  it('does not send once its lease has ended', async () => {
    const sentAt = slow(301, () => ({ providerReference: '7' }));
    expect(await submitter.submit(invoice)).toEqual({ status: 'in_progress' });
    expect(sentAt).toEqual([]);
  });

  it('never sends together with the worker that took over', async () => {
    let release: () => void = () => undefined;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const sent: string[] = [];
    provider.submitInvoice.mockImplementationOnce(async (_invoice, { beforeSending }) => {
      await waiting;
      await beforeSending?.();
      sent.push('first');
      return { providerReference: '1' };
    });
    provider.submitInvoice.mockImplementationOnce(async (_invoice, { beforeSending }) => {
      await beforeSending?.();
      sent.push('second');
      return { providerReference: '2' };
    });
    const first = submitter.submit(invoice);
    now += 301_000;
    expect(await submitter.submit(invoice)).toMatchObject({ providerReference: '2' });
    release();
    expect(await first).toEqual({ status: 'in_progress' });
    expect(sent).toEqual(['second']);
  });

  it('leaves the provider the whole delay after an unknown outcome', async () => {
    slow(295, () => {
      now += 30_000;
      throw unknown();
    });
    await expect(submitter.submit(invoice)).rejects.toMatchObject({
      code: 'SUBMISSION_OUTCOME_UNKNOWN',
    });
    now += 299_000;
    expect(await submitter.submit(invoice)).toEqual({ status: 'in_progress' });
    expect(provider.findInvoice).not.toHaveBeenCalled();
    now += 2_000;
    provider.findInvoice.mockResolvedValue({ providerReference: '7' });
    expect(await submitter.submit(invoice)).toEqual({ ...sent, sentNow: false });
  });
});

describe('reopen', () => {
  const events = (...statuses: InvoiceStatus[]) =>
    provider.getInvoiceEvents.mockResolvedValue(
      statuses.map((status, index) => ({
        id: String(index),
        providerReference: '7',
        status,
        providerCode: status,
        occurredAt: '2026-12-29T10:00:00Z',
        reasonCodes: [],
        message: null,
      })),
    );

  it('lets a corrected invoice replace one the provider never transmitted', async () => {
    await submitter.submit(invoice);
    events('queued', 'invalid');
    expect(await submitter.reopen(invoice, '8')).toBe(false);
    expect(await submitter.reopen(invoice, '7')).toBe(true);
    const corrected = { ...invoice, buyer: { ...invoice.buyer, name: 'Nom corrigé' } };
    expect(await submitter.submit(corrected)).toMatchObject({ sentNow: true });
  });

  it.each<[string, InvoiceStatus[]]>([
    ['in progress', ['queued']],
    ['deposited', ['queued', 'invalid', 'deposited']],
    ['refused', ['queued', 'deposited', 'refused']],
    ['rejected', ['rejected']],
  ])('refuses for an invoice that is %s', async (_name, statuses) => {
    await submitter.submit(invoice);
    events(...statuses);
    await expect(submitter.reopen(invoice, '7')).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
    expect(await submitter.submit(invoice)).toEqual({ ...sent, sentNow: false });
  });
});

it('gives documents an identifier of 64 characters at most', () => {
  const source = { ...invoice.source, livemode: true, stripeAccount: 'acct_1' };
  expect(documentId(source)).toBe('acct_1:live:in_1');
  const long = documentId({ ...source, stripeId: `in_${'x'.repeat(80)}` });
  expect(long).toMatch(/^[0-9a-f]{64}$/);
});

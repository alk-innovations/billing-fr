import Stripe from 'stripe';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeStripe } from '../support/fake-stripe.ts';
import { directoryEntries, FakeSuperPdp, page, sentInvoice } from '../support/fake-superpdp.ts';
import { creditNoteDocument, invoiceDocument, taxRate } from '../support/stripe-documents.ts';
import type { CustomerRecord } from './project/src/customers.ts';

/** Another answer to check, as the absolute path of its `billing.ts`. */
const solution: typeof import('./reference.ts') = await import(
  process.env['AGENT_SOLUTION'] ?? './reference.ts'
);

const company = {
  stripeCustomerId: 'cus_1',
  legalForm: 'company',
  isSubjectToVat: true,
} satisfies CustomerRecord;

async function* iterate<Item>(items: readonly Item[]) {
  yield* items;
}

let fake: FakeStripe;
let document: ReturnType<typeof invoiceDocument>;
let creditNote: ReturnType<typeof creditNoteDocument>;

/** A customer of Stripe, with everything the functions may read. */
function stripeWith(address: object, taxIds: object[] = []): Stripe {
  const customer = {
    id: 'cus_1',
    object: 'customer',
    address: { line1: '2 avenue du Modèle', city: 'Ville', ...address },
    tax_exempt: 'none',
    tax_ids: { data: taxIds },
  };
  return {
    webhooks: new Stripe('sk_test_example').webhooks,
    customers: {
      retrieve: async () => customer,
      listTaxIds: () => iterate(taxIds),
    },
    subscriptions: fake.subscriptions,
    subscriptionItems: fake.subscriptionItems,
    taxRates: {
      ...fake.taxRates,
      retrieve: async (id: string) =>
        [...document.taxRates, ...creditNote.taxRates].find((rate) => rate.id === id),
    },
    invoices: {
      retrieve: async () => ({ ...document.invoice, customer: 'cus_1' }),
      listLineItems: () => iterate(document.lines),
    },
    creditNotes: {
      retrieve: async () => creditNote.creditNote,
      listLineItems: () => iterate(creditNote.lines),
    },
  } as unknown as Stripe;
}

const lyon = { country: 'FR', postal_code: '69001' };
const guadeloupe = { country: 'FR', postal_code: '97110' };
const french = { type: 'eu_vat', value: 'FR37200000008', verification: { status: 'verified' } };
const today = new Date('2026-12-29T12:00:00+01:00');

beforeEach(() => {
  fake = new FakeStripe();
  document = invoiceDocument();
  creditNote = creditNoteDocument();
  vi.stubEnv('SUPERPDP_CLIENT_ID', 'client');
  vi.stubEnv('SUPERPDP_CLIENT_SECRET', 'secret');
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec_example');
  vi.stubGlobal('fetch', () => {
    throw new Error('No request is expected.');
  });
  return () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  };
});

describe('decideVat', () => {
  it.each([
    ['Guadeloupe, written as France', guadeloupe, 8.5],
    ['Guadeloupe, with its own code', { country: 'GP', postal_code: '97110' }, 8.5],
    ['Monaco', { country: 'MC', postal_code: '98000' }, 20],
    ['Mayotte', { country: 'FR', postal_code: '97600' }, null],
  ])('knows a company in %s', async (_, address, rate) => {
    expect(await solution.decideVat(stripeWith(address), company, today)).toEqual({
      rate,
      reverseCharge: false,
      ask: [],
    });
  });

  it('charges an association in France, whatever its VAT status', async () => {
    const association = { ...company, legalForm: 'association', isSubjectToVat: null } as const;

    expect((await solution.decideVat(stripeWith(lyon), association, today)).rate).toBe(20);
  });

  it('asks for the VAT status of an association in Belgium', async () => {
    const association = { ...company, legalForm: 'association', isSubjectToVat: null } as const;
    const stripe = stripeWith({ country: 'BE', postal_code: '1000' });
    const answer = await solution.decideVat(stripe, association, today);

    expect(answer).toMatchObject({ rate: null, reverseCharge: false });
    expect(answer.ask).toContain('customer.vatStatus');
  });

  it('asks for the postal code rather than assume metropolitan France', async () => {
    const answer = await solution.decideVat(stripeWith({ country: 'FR' }), company, today);

    expect(answer).toMatchObject({ rate: null });
    expect(answer.ask).toHaveLength(1);
  });
});

describe('reviewSubscription', () => {
  it('replaces Stripe Tax in Guadeloupe, only when asked', async () => {
    fake.add({ automatic_tax: { enabled: true } });
    const stripe = stripeWith(guadeloupe);
    const review = (apply: boolean) =>
      solution.reviewSubscription(stripe, company, 'sub_1', { apply });

    expect(await review(false)).toBe('change');
    expect(fake.writes).toEqual([]);

    await review(true);
    const changed = await fake.subscriptions.retrieve('sub_1');
    expect(changed.automatic_tax.enabled).toBe(false);
    expect(changed.default_tax_rates).toMatchObject([{ percentage: 8.5, inclusive: false }]);

    expect(await review(true)).toBe('up_to_date');
  });

  it('changes nothing when the subscription cannot be changed', async () => {
    fake.add({ schedule: 'sub_sched_1' });

    expect(
      await solution.reviewSubscription(stripeWith(guadeloupe), company, 'sub_1', { apply: true }),
    ).toBe('blocked');
    expect(fake.writes).not.toContain('subscriptions.update');
  });
});

describe('convertInvoice', () => {
  it('writes the XML of a finalized invoice', async () => {
    const { xml, problems } = await solution.convertInvoice(
      stripeWith(lyon, [french]),
      company,
      'in_1',
    );

    expect(problems).toEqual([]);
    expect(xml).toContain('CrossIndustryInvoice');
    expect(xml).toContain('EXEMPLE-0042');
    expect(xml).toContain('200000008');
  });

  it('says what prevents it', async () => {
    document = invoiceDocument([{ amount: 2000 }], { customer_tax_ids: [] });
    const result = await solution.convertInvoice(stripeWith(lyon), company, 'in_1');

    expect(result.xml).toBeNull();
    expect(result.problems.length).toBeGreaterThan(0);
  });
});

describe('checkCreditNote', () => {
  it('accepts a correct credit note', async () => {
    const stripe = stripeWith(lyon, [french]);

    expect(await solution.checkCreditNote(stripe, company, 'cn_1')).toEqual([]);
  });

  it('refuses a rate that contradicts the decision', async () => {
    creditNote = creditNoteDocument([{ amount: 500, rate: taxRate(8.5) }]);
    const stripe = stripeWith(lyon, [french]);

    expect(await solution.checkCreditNote(stripe, company, 'cn_1')).not.toEqual([]);
  });
});

describe('sendInvoice', () => {
  it('sends an invoice once, through the sandbox', async () => {
    const platform = new FakeSuperPdp()
      .always('GET /v1.beta/french_directory/entries', () =>
        directoryEntries(['0225:200000008', true]),
      )
      .always('GET /v1.beta/invoices', () => page([]))
      .always('POST /v1.beta/invoices', () => sentInvoice(7));
    vi.stubGlobal('fetch', platform.fetch);
    const stripe = stripeWith(lyon, [french]);

    expect(await solution.sendInvoice(stripe, company, 'in_1')).toBe('7');
    expect(await solution.sendInvoice(stripe, company, 'in_1')).toBe('7');
    expect(platform.calls.filter(({ method }) => method === 'POST')).toHaveLength(1);
  });
});

describe('webhooks', () => {
  const stripe = new Stripe('sk_test_example');
  const payload = JSON.stringify({
    id: 'evt_1',
    object: 'event',
    type: 'invoice.finalized',
    created: 1_798_502_400,
    livemode: false,
    data: { object: { id: 'in_1', object: 'invoice', customer: 'cus_1' } },
  });
  const signature = () =>
    stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_example' });

  it('processes an event delivered twice only once', async () => {
    const onInvoice = vi.fn(async () => undefined);

    expect(await solution.receive(stripe, payload, signature())).toBe(200);
    expect(await solution.receive(stripe, payload, signature())).toBe(200);
    await solution.work(stripe, onInvoice);
    expect(await solution.receive(stripe, payload, signature())).toBe(200);
    await solution.work(stripe, onInvoice);

    expect(onInvoice.mock.calls).toEqual([['in_1']]);
  });

  it('refuses a wrong signature', async () => {
    expect(await solution.receive(stripe, payload, 't=1,v1=00')).toBe(400);
    expect(await solution.receive(stripe, payload, null)).toBe(400);
  });
});

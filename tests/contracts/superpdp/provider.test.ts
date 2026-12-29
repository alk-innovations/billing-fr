import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type ElectronicInvoice,
  InMemorySubmissionStore,
  InvoiceSubmitter,
  mapStripeDocument,
  toReportedPayment,
} from '../../../src/invoicing/index.ts';
import {
  SuperPdpProvider,
  type SuperPdpRequestLog,
} from '../../../src/providers/superpdp/index.ts';
import { toReportedTransaction } from '../../../src/reporting/index.ts';
import {
  FakeSuperPdp,
  failure,
  invoiceEvent,
  page,
  sentInvoice,
} from '../../support/fake-superpdp.ts';
import { invoiceDocument, options } from '../../support/stripe-documents.ts';

/** Contract tests: the answers are synthetic. They prove nothing about the real sandbox. */
const POST = 'POST /v1.beta/invoices';
const LIST = 'GET /v1.beta/invoices';
const EVENTS = 'GET /v1.beta/invoice_events';
const queued = () => ({ data: [invoiceEvent(1, 'api:uploaded')], has_after: false });

function invoice(): ElectronicInvoice {
  const result = mapStripeDocument(invoiceDocument(), options);
  if (result.status !== 'valid') throw new Error(JSON.stringify(result.issues));
  return result.invoice;
}

function connect(
  api: FakeSuperPdp,
  extra: Partial<ConstructorParameters<typeof SuperPdpProvider>[0]> = {},
) {
  return new SuperPdpProvider({
    clientId: 'client',
    clientSecret: 'secret-value',
    environment: 'sandbox',
    fetch: api.fetch,
    ...extra,
  });
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-29T10:00:00Z') });
});
afterEach(() => {
  vi.useRealTimers();
});

/** Runs the waits between attempts at once. */
async function settle<T>(promise: Promise<T>): Promise<T> {
  const guarded = promise.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  await vi.runAllTimersAsync();
  const result = await guarded;
  if ('error' in result) throw result.error;
  return result.value;
}

describe('submission', () => {
  it('sends the invoice as CII, with its identifier', async () => {
    const api = new FakeSuperPdp().always(POST, () => sentInvoice(7));
    const sent = await connect(api).submitInvoice(invoice(), { externalId: 'own:test:in_1' });
    expect(sent).toEqual({ providerReference: '7' });
    const [request] = api.calls;
    expect(request?.query).toEqual({ external_id: 'own:test:in_1', processing_rule: 'B2B' });
    expect(request?.headers.get('content-type')).toBe('application/xml');
    expect(request?.headers.get('authorization')).toBe('Bearer token-1');
    expect(request?.body).toContain('<ram:ID>EXEMPLE-0042</ram:ID>');
  });

  it('says that the invoice of a business abroad is for the administration only', async () => {
    const api = new FakeSuperPdp().always(POST, () => sentInvoice(7));
    await connect(api).submitInvoice({ ...invoice(), scope: 'B2BINT' }, { externalId: 'x' });
    expect(api.calls[0]?.query).toMatchObject({ processing_rule: 'B2BInt' });
  });

  it('sends nothing with credentials of the other environment', async () => {
    const api = new FakeSuperPdp('production');
    await expect(connect(api).submitInvoice(invoice(), { externalId: 'x' })).rejects.toMatchObject({
      code: 'PROVIDER_ENVIRONMENT_MISMATCH',
      retryable: false,
    });
    expect(api.calls).toEqual([]);
  });

  it.each([
    ['a network failure', () => new TypeError('fetch failed')],
    ['a timeout', () => new DOMException('timed out', 'TimeoutError')],
    ['a server error', () => failure(502)],
    ['an unreadable confirmation', () => new Response('<html>', { status: 200 })],
    ['a confirmation without identifier', () => new Response('{}', { status: 200 })],
  ])('never repeats a submission after %s', async (_name, answer) => {
    const api = new FakeSuperPdp().always(POST, answer);
    await expect(
      settle(connect(api).submitInvoice(invoice(), { externalId: 'x' })),
    ).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN', retryable: false });
    expect(api.calls).toHaveLength(1);
  });

  it('waits as asked, then repeats a submission the server refused to read', async () => {
    const api = new FakeSuperPdp().sequence(
      POST,
      () => failure(429, { headers: { 'retry-after': '7' } }),
      () => sentInvoice(7),
    );
    const startedAt = Date.now();
    await settle(connect(api).submitInvoice(invoice(), { externalId: 'x' }));
    expect(Date.now() - startedAt).toBe(7000);
    expect(api.calls).toHaveLength(2);
  });

  it('hands a long wait back to the caller', async () => {
    const api = new FakeSuperPdp().always(POST, () =>
      failure(429, { headers: { 'retry-after': '3600' } }),
    );
    await expect(
      settle(connect(api).submitInvoice(invoice(), { externalId: 'x' })),
    ).rejects.toMatchObject({
      code: 'PROVIDER_RATE_LIMITED',
      retryable: true,
      details: { status: 429, retryAfter: 3600 },
    });
    expect(api.calls).toHaveLength(1);
  });

  it('keeps the explanation of a refusal out of errors unless asked to', async () => {
    const message = 'receiver address does not exist: Cliente Exemple SARL';
    const api = new FakeSuperPdp().always(POST, () => failure(400, { message, code: 1234 }));
    const refused = (extra?: Partial<ConstructorParameters<typeof SuperPdpProvider>[0]>) =>
      connect(api, extra)
        .submitInvoice(invoice(), { externalId: 'x' })
        .catch((error: Error) => error as Error & { cause?: Error });
    const silent = await refused();
    expect(silent).toMatchObject({
      code: 'PROVIDER_REQUEST_REJECTED',
      retryable: false,
      details: { status: 400, providerCode: 1234 },
    });
    expect(JSON.stringify([silent, String(silent)])).not.toContain('Cliente');
    expect(silent).not.toHaveProperty('cause');
    expect(await refused({ includeProviderMessages: true })).toMatchObject({ cause: { message } });
  });

  it('finds an earlier submission, page by page', async () => {
    const api = new FakeSuperPdp().always(EVENTS, queued).sequence(
      LIST,
      () => page([sentInvoice(90, 'other'), sentInvoice(80)], { before: true }),
      () => page([sentInvoice(70, 'wanted')], { before: true }),
    );
    expect(await connect(api).findInvoice('wanted', { sentAfter: '2026-12-29T09:00:00Z' })).toEqual(
      {
        providerReference: '70',
      },
    );
    expect(
      api.calls.filter(({ path }) => path === '/v1.beta/invoices').map(({ query }) => query),
    ).toEqual([
      { direction: 'out', order: 'desc', limit: '1000' },
      { direction: 'out', order: 'desc', limit: '1000', ending_before_id: '80' },
    ]);

    // No older page is read once the invoices are older than the one looked for.
    const old = new FakeSuperPdp().always(LIST, () =>
      page([sentInvoice(60, 'other', '2026-12-01T10:00:00Z')], { before: true }),
    );
    expect(
      await connect(old).findInvoice('wanted', { sentAfter: '2026-12-29T09:00:00Z' }),
    ).toBeNull();
    expect(old.calls).toHaveLength(1);
    const empty = new FakeSuperPdp().always(LIST, () => page([]));
    expect(
      await connect(empty).findInvoice('wanted', { sentAfter: '2026-12-29T09:00:00Z' }),
    ).toBeNull();
  });

  it('compares instants, not a UTC time with a French date', async () => {
    // Finalized on 30 December at 00:30 in Paris, during a run of more than a page of invoices.
    const api = new FakeSuperPdp().always(EVENTS, queued).sequence(
      LIST,
      () => page([sentInvoice(80, 'other', '2026-12-29T23:40:00Z')], { before: true }),
      () => page([sentInvoice(70, 'wanted', '2026-12-29T23:31:00Z')]),
    );
    const found = await connect(api).findInvoice('wanted', { sentAfter: '2026-12-29T23:30:00Z' });
    expect(found).toEqual({ providerReference: '70' });
  });

  it('does not take the invalid invoice for the corrected one', async () => {
    const api = new FakeSuperPdp()
      .always(LIST, () => page([sentInvoice(8, 'wanted'), sentInvoice(7, 'wanted')]))
      .always(EVENTS, ({ query }) => ({
        data: [invoiceEvent(1, query['invoice_id'] === '7' ? 'fr:200' : 'api:invalid')],
        has_after: false,
      }));
    const find = () => connect(api).findInvoice('wanted', { sentAfter: '2026-12-29T09:00:00Z' });
    expect(await find()).toEqual({ providerReference: '7' });
    api.always(EVENTS, () => ({ data: [invoiceEvent(1, 'api:invalid')], has_after: false }));
    expect(await find()).toBeNull();
  });

  it('asks for permission before each request that can deliver the invoice', async () => {
    const api = new FakeSuperPdp().sequence(
      POST,
      () => failure(429, { headers: { 'retry-after': '1' } }),
      () => sentInvoice(7),
    );
    const beforeSending = vi.fn(async () => undefined);
    await settle(connect(api).submitInvoice(invoice(), { externalId: 'x', beforeSending }));
    expect(beforeSending).toHaveBeenCalledTimes(2);

    const refused = new FakeSuperPdp().always(POST, () => sentInvoice(7));
    const error = new Error('Someone else is sending it');
    const refuse = async () => {
      throw error;
    };
    await expect(
      connect(refused).submitInvoice(invoice(), { externalId: 'x', beforeSending: refuse }),
    ).rejects.toBe(error);
    expect(refused.calls).toEqual([]);
  });

  it('settles an unknown outcome without sending the invoice twice', async () => {
    let now = 0;
    const store = new InMemorySubmissionStore({ now: () => now });
    const api = new FakeSuperPdp()
      .always(POST, () => new TypeError('connection reset'))
      .always(LIST, () => page([sentInvoice(7, 'own:test:in_1')]))
      .always(EVENTS, queued);
    const submitter = new InvoiceSubmitter({ provider: connect(api), store });
    await expect(submitter.submit(invoice())).rejects.toMatchObject({
      code: 'SUBMISSION_OUTCOME_UNKNOWN',
    });
    expect(await submitter.submit(invoice())).toEqual({ status: 'in_progress' });
    now += 301_000;
    expect(await submitter.submit(invoice())).toEqual({
      status: 'submitted',
      providerReference: '7',
      sentNow: false,
    });
    expect(api.calls.filter(({ method }) => method === 'POST')).toHaveLength(1);
  });
});

describe('events', () => {
  it('translates statuses, and keeps the code of the provider', async () => {
    const codes = ['api:uploaded', 'api:invalid', 'fr:200', 'fr:210', 'fr:213', 'ppf:flow-1'];
    const api = new FakeSuperPdp().always(EVENTS, () => ({
      data: codes.map((code, index) => invoiceEvent(index + 1, code)),
      has_after: false,
    }));
    const events = await connect(api).getInvoiceEvents('7');
    expect(events.map(({ status, providerCode }) => [providerCode, status])).toEqual([
      ['api:uploaded', 'queued'],
      ['api:invalid', 'invalid'],
      ['fr:200', 'deposited'],
      ['fr:210', 'refused'],
      ['fr:213', 'rejected'],
      ['ppf:flow-1', 'other'],
    ]);
    expect(api.calls[0]?.query).toEqual({ invoice_id: '7', limit: '1000' });
  });

  it('explains a refusal', async () => {
    const api = new FakeSuperPdp().always(EVENTS, () => ({
      data: [
        invoiceEvent(3, 'fr:210', {
          details: [{ reason: 'TX_TVA_ERR' }, {}],
          data: { reason: 'Taux erroné' },
        }),
      ],
      has_after: false,
    }));
    expect(await connect(api).getInvoiceEvents('7')).toEqual([
      {
        id: '3',
        providerReference: '7',
        status: 'refused',
        providerCode: 'fr:210',
        occurredAt: '2026-12-29T10:00:00Z',
        reasonCodes: ['TX_TVA_ERR'],
        message: 'Taux erroné',
      },
    ]);
  });

  it('continues from a cursor and keeps it when nothing is new', async () => {
    const api = new FakeSuperPdp().sequence(
      EVENTS,
      () => ({ data: [invoiceEvent(5, 'fr:202')], has_after: true }),
      () => ({ data: [], has_after: false }),
    );
    const provider = connect(api);
    const first = await provider.listInvoiceEvents({ after: '4', limit: 1 });
    expect(first).toMatchObject({ cursor: '5', hasMore: true });
    expect(await provider.listInvoiceEvents({ after: first.cursor })).toEqual({
      events: [],
      cursor: '5',
      hasMore: false,
    });
    expect(api.calls.map(({ query }) => query)).toEqual([
      { starting_after_id: '4', limit: '1' },
      { starting_after_id: '5', limit: '1000' },
    ]);
    const never = new FakeSuperPdp().always(EVENTS, () => ({ data: [], has_after: false }));
    expect((await connect(never).listInvoiceEvents()).cursor).toBeNull();
  });

  it('reads every page of the events of an invoice', async () => {
    const api = new FakeSuperPdp().sequence(
      EVENTS,
      () => ({ data: [invoiceEvent(1, 'api:uploaded')], has_after: true }),
      () => ({ data: [invoiceEvent(2, 'fr:200')], has_after: false }),
    );
    expect(await connect(api).getInvoiceEvents('7')).toHaveLength(2);
    expect(api.calls[1]?.query).toMatchObject({ starting_after_id: '1' });
  });

  it('refuses an answer it does not understand', async () => {
    for (const body of ['{"data":{}}', '{"data":[{"id":"x"}]}', 'null']) {
      const api = new FakeSuperPdp().always(EVENTS, () => new Response(body));
      await expect(connect(api).listInvoiceEvents()).rejects.toMatchObject({
        code: 'PROVIDER_RESPONSE_INVALID',
      });
    }
  });
});

describe('directory', () => {
  const ENTRIES = 'GET /v1.beta/french_directory/entries';
  const COMPANIES = 'GET /v1.beta/french_directory/companies';
  const company = {
    address: '2 avenue du Modèle',
    city: 'Lyon',
    country: 'FR',
    formal_name: 'Cliente Exemple SARL',
    number: '200000008',
    postcode: '69001',
  };
  const entries = (...found: [string, boolean][]) => ({
    data: found.map(([identifier, is_active]) => ({ company, identifier, is_active })),
  });

  it('proposes the plain SIREN first', async () => {
    const api = new FakeSuperPdp().always(ENTRIES, () =>
      entries(
        ['0225:200000008_ACHATS', true],
        ['0225:200000008', true],
        ['0225:200000008_X', false],
      ),
    );
    expect(await connect(api).lookupCompany('200000008')).toEqual({
      status: 'reachable',
      addresses: [
        { scheme: '0225', value: '200000008_ACHATS' },
        { scheme: '0225', value: '200000008' },
      ],
      defaultAddress: { scheme: '0225', value: '200000008' },
    });
  });

  it('proposes the only address, and does not choose among several', async () => {
    const lookup = (...found: [string, boolean][]) =>
      connect(new FakeSuperPdp().always(ENTRIES, () => entries(...found))).lookupCompany(
        '200000008',
      );
    expect(await lookup(['0225:200000008_A', true])).toMatchObject({
      defaultAddress: { value: '200000008_A' },
    });
    expect(await lookup(['0225:200000008_A', true], ['0225:200000008_B', true])).toMatchObject({
      status: 'reachable',
      defaultAddress: null,
    });
  });

  it('tells a company without platform from an unknown one', async () => {
    const lookup = (data: object[]) =>
      connect(
        new FakeSuperPdp()
          .always(ENTRIES, () => entries(['0225:200000008', false]))
          .always(COMPANIES, () => ({ data, has_more: false })),
      ).lookupCompany('200000008');
    expect(await lookup([company])).toEqual({ status: 'no_platform' });
    expect(await lookup([])).toEqual({ status: 'absent' });
  });
});

describe('requests', () => {
  const read = (provider: SuperPdpProvider) => settle(provider.listInvoiceEvents());
  const nothing = () => ({ data: [], has_after: false });

  it('shares a token, and renews it before it expires', async () => {
    const api = new FakeSuperPdp().always(EVENTS, nothing);
    const provider = connect(api);
    await Promise.all([read(provider), read(provider)]);
    expect(api.tokens).toBe(1);
    expect(api.requests.find(({ path }) => path === '/oauth2/token')?.body).toBe(
      'grant_type=client_credentials&client_id=client&client_secret=secret-value',
    );
    vi.setSystemTime(Date.now() + 1_750_000);
    await read(provider);
    expect(api.tokens).toBe(2);
  });

  it('renews a revoked token once', async () => {
    const revoked = () => new Response('{"http_status_code":401}', { status: 401 });
    const api = new FakeSuperPdp().sequence(EVENTS, revoked, nothing);
    await read(connect(api));
    expect(api.tokens).toBe(2);
    const always = new FakeSuperPdp().always(EVENTS, revoked);
    await expect(read(connect(always))).rejects.toMatchObject({
      code: 'PROVIDER_AUTHENTICATION_FAILED',
    });
    expect(always.calls).toHaveLength(2);
  });

  it('repeats a read after temporary failures, then gives up', async () => {
    const api = new FakeSuperPdp().sequence(
      EVENTS,
      () => failure(503),
      () => new TypeError('fetch failed'),
      nothing,
    );
    await read(connect(api));
    expect(api.calls).toHaveLength(3);
    const down = new FakeSuperPdp().always(EVENTS, () => failure(503));
    await expect(read(connect(down, { maxRetries: 2 }))).rejects.toMatchObject({
      code: 'PROVIDER_UNAVAILABLE',
      retryable: true,
    });
    expect(down.calls).toHaveLength(3);
  });

  it('does not repeat a read that is refused', async () => {
    const api = new FakeSuperPdp().always(EVENTS, () => failure(403));
    await expect(read(connect(api))).rejects.toMatchObject({ code: 'PROVIDER_ACCESS_DENIED' });
    expect(api.calls).toHaveLength(1);
  });

  it('knows that nothing was sent when the token could not be obtained', async () => {
    const api = new FakeSuperPdp().always('POST /oauth2/token', () => new TypeError('offline'));
    await expect(
      settle(connect(api).submitInvoice(invoice(), { externalId: 'x' })),
    ).rejects.toMatchObject({ code: 'PROVIDER_NETWORK_ERROR', retryable: true });

    const wrong = new FakeSuperPdp().always('POST /oauth2/token', () =>
      Response.json({ error: 'invalid_client' }, { status: 401 }),
    );
    await expect(read(connect(wrong))).rejects.toMatchObject({
      code: 'PROVIDER_AUTHENTICATION_FAILED',
    });
    const strange = new FakeSuperPdp().always('POST /oauth2/token', () => Response.json({}));
    await expect(read(connect(strange))).rejects.toMatchObject({
      code: 'PROVIDER_RESPONSE_INVALID',
    });
  });

  it('logs requests without their query, payload or credentials', async () => {
    const logs: SuperPdpRequestLog[] = [];
    const api = new FakeSuperPdp().always(EVENTS, nothing);
    await read(connect(api, { onRequest: (request) => logs.push(request) }));
    expect(
      logs.map(({ method, path, status, attempt }) => [method, path, status, attempt]),
    ).toEqual([
      ['POST', '/oauth2/token', 200, 1],
      ['GET', '/v1.beta/companies/me', 200, 1],
      ['GET', '/v1.beta/invoice_events', 200, 1],
    ]);
    expect(JSON.stringify(logs)).not.toMatch(/secret|token-|limit/);
  });

  it('checks its configuration', () => {
    for (const wrong of [
      { clientId: '' },
      { clientSecret: '' },
      { environment: 'live' as never },
    ]) {
      expect(
        () =>
          new SuperPdpProvider({
            clientId: 'a',
            clientSecret: 'b',
            environment: 'sandbox',
            ...wrong,
          }),
      ).toThrowError(expect.objectContaining({ code: 'INVALID_CONFIGURATION' }));
    }
  });
});

describe('payments of an invoice', () => {
  const CREATE = 'POST /v1.beta/invoice_events';
  const received = (id: number, amount: string, extra: object = {}) =>
    invoiceEvent(id, 'fr:212', {
      details: [
        {
          reported_data: [
            { type_code: 'MEN', amount, value_percent: '20.00', date: '2026-12-30', ...extra },
          ],
        },
      ],
    });
  const pay = (amount: number) =>
    toReportedPayment(invoice(), { id: 'inpay_1', date: '2026-12-30', amount });

  it('adds the status with the amount received for each rate', async () => {
    const api = new FakeSuperPdp().always(CREATE, () => received(90, '24.00'));
    const sent = await connect(api).reportInvoicePayment('7', pay(2400));
    expect(sent).toEqual({ providerReference: '90' });
    expect(JSON.parse(api.calls[0]?.body ?? '')).toEqual({
      invoice_id: 7,
      status_code: 'fr:212',
      details: [
        {
          reported_data: [
            {
              type_code: 'MEN',
              amount: '24.00',
              currency_code: 'EUR',
              value_percent: '20',
              date: '2026-12-30',
            },
          ],
        },
      ],
    });
  });

  it('gives the reason when money was given back', async () => {
    const api = new FakeSuperPdp().always(CREATE, () => received(90, '-12.00'));
    await connect(api).reportInvoicePayment('7', pay(-1200));
    expect(JSON.parse(api.calls[0]?.body ?? '')).toMatchObject({
      details: [
        {
          reported_data: [{ amount: '-12.00' }],
          notes: [{ contents: [{ content: 'Remboursement' }] }],
        },
      ],
    });
  });

  it('never repeats it after an ambiguous failure', async () => {
    const api = new FakeSuperPdp().always(CREATE, () => failure(502));
    await expect(settle(connect(api).reportInvoicePayment('7', pay(2400)))).rejects.toMatchObject({
      code: 'SUBMISSION_OUTCOME_UNKNOWN',
    });
    expect(api.calls).toHaveLength(1);
  });

  it('recognizes a payment reported earlier by its day and amounts', async () => {
    const api = new FakeSuperPdp().sequence(
      EVENTS,
      () => ({
        data: [
          invoiceEvent(1, 'fr:200'),
          received(2, '12.00'),
          received(3, '24.00', { date: '2026-12-29' }),
        ],
        has_after: true,
      }),
      () => ({ data: [received(4, '24.0')], has_after: false }),
    );
    const provider = connect(api);
    expect(await provider.findInvoicePayment('7', pay(2400))).toEqual({ providerReference: '4' });
    expect(api.calls[1]?.query).toMatchObject({ invoice_id: '7', starting_after_id: '3' });
    expect(await provider.findInvoicePayment('7', pay(1000))).toBeNull();
  });

  it('refuses test payments in production', async () => {
    const api = new FakeSuperPdp('production');
    const provider = connect(api, { environment: 'production' });
    await expect(provider.reportInvoicePayment('7', pay(2400))).rejects.toMatchObject({
      code: 'PROVIDER_ENVIRONMENT_MISMATCH',
    });
    expect(api.requests).toEqual([]);
  });
});

describe('e-reporting', () => {
  const TRANSACTIONS = 'POST /v1.beta/b2c_transactions';
  const PAYMENTS = 'POST /v1.beta/b2c_payments';
  const sale = toReportedTransaction(invoice(), 'TPS1');

  it('hands over sales without any customer data', async () => {
    const api = new FakeSuperPdp().always(TRANSACTIONS, () => ({ data: [] }));
    await connect(api).reportTransactions([sale, { ...sale, id: 'other', vatDueOn: 'debit' }]);
    const { data } = JSON.parse(api.calls[0]?.body ?? '');
    const expected = {
      external_id: 'own:test:in_1',
      role_code: 'SE',
      category_code: 'TPS1',
      date: '2026-12-29',
      currency: 'EUR',
      tax_exclusive_amount: '20.00',
      tax_total: '4.00',
      tax_subtotals: [{ tax_percent: '20', taxable_amount: '20.00', tax_total: '4.00' }],
    };
    expect(data).toEqual([
      expected,
      { ...expected, external_id: 'other', tax_due_date_type_code: '5' },
    ]);
  });

  it('hands over payments', async () => {
    const api = new FakeSuperPdp().always(PAYMENTS, () => ({ data: [], has_more: false }));
    const payment = toReportedPayment(invoice(), {
      id: 're_1',
      date: '2026-12-30',
      amount: -1200,
    });
    await connect(api).reportPayments([payment]);
    expect(JSON.parse(api.calls[0]?.body ?? '')).toEqual({
      data: [
        {
          external_id: 'own:test:re_1',
          date: '2026-12-30',
          subtotals: [{ tax_percent: '20', amount: '-12.00', currency_code: 'EUR' }],
        },
      ],
    });
  });

  it('repeats a failed request, since known records are ignored', async () => {
    const api = new FakeSuperPdp().sequence(
      TRANSACTIONS,
      () => failure(502),
      () => ({ data: [] }),
    );
    await settle(connect(api).reportTransactions([sale]));
    expect(api.calls).toHaveLength(2);
    expect(api.calls[1]?.body).toBe(api.calls[0]?.body);
  });

  it('splits long lists, and sends nothing for an empty one', async () => {
    const api = new FakeSuperPdp().always(TRANSACTIONS, () => ({ data: [] }));
    const provider = connect(api);
    await provider.reportTransactions([]);
    expect(api.requests).toEqual([]);
    const many = Array.from({ length: 1001 }, (_, index) => ({ ...sale, id: `sale-${index}` }));
    await provider.reportTransactions(many);
    const sizes = api.calls.map(({ body }) => JSON.parse(body).data.length);
    expect(sizes).toEqual([500, 500, 1]);
  });

  it('refuses to mix up environments', async () => {
    const api = new FakeSuperPdp();
    await expect(
      connect(api).reportTransactions([sale, { ...sale, id: 'live', livemode: true }]),
    ).rejects.toMatchObject({ code: 'PROVIDER_ENVIRONMENT_MISMATCH' });
    expect(api.requests).toEqual([]);
  });
});

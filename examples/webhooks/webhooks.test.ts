import type { AddressInfo } from 'node:net';
import { StripeFrance } from '@alk-innovations/stripe-france';
import { InMemoryWebhookInbox, type WebhookInbox } from '@alk-innovations/stripe-france/webhooks';
import Stripe from 'stripe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { stripeEvent } from '../../tests/support/stripe-events.ts';
import { createExpressApp } from './express.ts';
import { createFastifyApp } from './fastify.ts';
import { createNestApp } from './nestjs.ts';
import { createRouteHandler } from './nextjs.ts';
import { createWebhookServer } from './node.ts';

const secret = 'whsec_example';
const stripe = new Stripe('sk_test_example');
let inbox: WebhookInbox;
let billing: StripeFrance;
let close: () => unknown = () => undefined;

beforeEach(() => {
  inbox = new InMemoryWebhookInbox();
  // Read on each request, so that a test can replace it.
  const current: WebhookInbox = {
    store: (event) => inbox.store(event),
    claim: (options) => inbox.claim(options),
    complete: (claimed) => inbox.complete(claimed),
    fail: (claimed, failure) => inbox.fail(claimed, failure),
    replay: (key) => inbox.replay(key),
  };
  billing = new StripeFrance({
    stripe,
    seller: { country: 'FR', vatStatus: 'taxable' },
    tax: { managedBy: 'library' },
    webhooks: { secret, expectedMode: 'test', inbox: current },
  });
});
afterEach(() => close());

const addressOf = (address: unknown) => `http://127.0.0.1:${(address as AddressInfo).port}`;

type Send = (init: RequestInit) => Promise<Response>;
const post =
  (origin: string): Send =>
  (init) =>
    fetch(`${origin}/webhooks/stripe`, init);

const servers: Record<string, () => Promise<Send>> = {
  'Node.js': async () => {
    const server = createWebhookServer(billing);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    close = () => server.close();
    return post(addressOf(server.address()));
  },
  Express: async () => {
    const server = createExpressApp(billing).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    close = () => server.close();
    return post(addressOf(server.address()));
  },
  Fastify: async () => {
    const app = createFastifyApp(billing);
    close = () => app.close();
    return post(await app.listen({ port: 0, host: '127.0.0.1' }));
  },
  NestJS: async () => {
    const app = await createNestApp(billing);
    await app.listen(0, '127.0.0.1');
    close = () => app.close();
    return post(addressOf(app.getHttpServer().address()));
  },
  'Next.js': async () => {
    const handler = createRouteHandler(billing);
    return (init) => handler(new Request('https://example.com/webhooks/stripe', init));
  },
};

describe.each(Object.entries(servers))('webhooks with %s', (_name, start) => {
  // Spaces and accents: the body must reach the library byte for byte.
  const body = JSON.stringify(stripeEvent('invoice.finalized', { id: 'in_1', note: 'é' }), null, 2);
  const signed = (payload = body): RequestInit => ({
    method: 'POST',
    body: payload,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'stripe-signature': stripe.webhooks.generateTestHeaderString({ payload, secret }),
    },
  });

  it('stores a genuine event once', async () => {
    const send = await start();
    expect((await send(signed())).status).toBe(200);
    expect((await send(signed())).status).toBe(200);
    const claimed = await inbox.claim({ limit: 10, leaseSeconds: 60 });
    expect(claimed.map(({ event }) => event.objectId)).toEqual(['in_1']);
  });

  it('refuses a forged event', async () => {
    const send = await start();
    expect((await send({ ...signed(), body: body.replace('in_1', 'in_2') })).status).toBe(400);
    expect(await inbox.claim({ limit: 10, leaseSeconds: 60 })).toEqual([]);
  });

  it('asks Stripe to try again when the database is down', async () => {
    const send = await start();
    inbox = { ...inbox, store: () => Promise.reject(new Error('Connection refused')) };
    expect((await send(signed())).status).toBe(500);
  });
});

import { postgresSchemaSql } from '@alk-innovations/stripe-france/postgres';
import { Pool } from 'pg';
import Stripe from 'stripe';
import { createExpressApp } from '../webhooks/express.ts';
import { createBilling } from './billing.ts';
import { createHandlers } from './handlers.ts';
import { PostgresSaleStore, salesTable } from './sales.ts';
import { runWorker } from './worker.ts';

function setting(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name}.`);
  return value;
}

const stripe = new Stripe(setting('STRIPE_SECRET_KEY'));
const pool = new Pool({ connectionString: setting('DATABASE_URL') });
// In a real application, copy this SQL into your migrations.
await pool.query(postgresSchemaSql());
await pool.query(salesTable);

const billing = createBilling(stripe, pool, {
  mode: 'test',
  stripeWebhookSecret: setting('STRIPE_WEBHOOK_SECRET'),
  superPdpClientId: setting('SUPERPDP_CLIENT_ID'),
  superPdpClientSecret: setting('SUPERPDP_CLIENT_SECRET'),
});
const handlers = createHandlers({
  stripe,
  billing,
  sales: new PostgresSaleStore(pool),
  // Read them from your own database.
  customerFacts: async () => ({ type: 'company' }),
  onTaxChange: async ({ subscriptionId, status }) => console.info({ subscriptionId, status }),
});

const stop = new AbortController();
const server = createExpressApp(billing).listen(3000);
process.once('SIGTERM', () => {
  server.close();
  stop.abort();
});
await runWorker({ billing, handlers, signal: stop.signal });
await pool.end();

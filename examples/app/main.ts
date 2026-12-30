import { postgresSchemaSql } from '@alk-innovations/billing-fr/postgres';
import { Pool } from 'pg';
import Stripe from 'stripe';
import { createExpressApp } from '../webhooks/express.ts';
import { createBilling } from './billing.ts';
import { PostgresSaleStore, salesTables } from './sales.ts';
import { runWorker } from './worker.ts';
import { createWorkflow } from './workflow.ts';

function setting(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name}.`);
  return value;
}

const stripe = new Stripe(setting('STRIPE_SECRET_KEY'));
const pool = new Pool({ connectionString: setting('DATABASE_URL') });
// Without a listener, an idle connection that drops would end the process.
pool.on('error', () => console.error({ database: 'An idle connection was lost.' }));
// In a real application, copy this SQL into your migrations.
await pool.query(postgresSchemaSql());
await pool.query(salesTables);

const billing = createBilling(stripe, pool, {
  mode: 'test',
  stripeWebhookSecret: setting('STRIPE_WEBHOOK_SECRET'),
  superPdpClientId: setting('SUPERPDP_CLIENT_ID'),
  superPdpClientSecret: setting('SUPERPDP_CLIENT_SECRET'),
});
// Give `resume` to the page where your team settles the sales in review.
const { handlers } = createWorkflow({
  stripe,
  billing,
  sales: new PostgresSaleStore(pool),
  // Read them from your own database.
  customerFacts: async () => ({ type: 'company' }),
  onTaxChange: async ({ subscriptionId, status }) => console.info({ subscriptionId, status }),
  onDraftHeld: async ({ invoiceId, issues }) => console.warn({ invoiceId, issues }),
});

const stop = new AbortController();
const server = createExpressApp(billing).listen(3000);
process.once('SIGTERM', () => {
  server.close();
  stop.abort();
});
await runWorker({ billing, handlers, signal: stop.signal });
await pool.end();

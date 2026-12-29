import { type BillingFR, isBillingFRError } from '@alk-innovations/billing-fr';
import express from 'express';

export function createExpressApp(billing: BillingFR) {
  const app = express();

  // Before `express.json()`, which would replace the raw body.
  app.post(
    '/webhooks/stripe',
    express.raw({ type: 'application/json' }),
    async (request, response) => {
      try {
        await billing.webhooks.receive({
          payload: request.body,
          signature: request.headers['stripe-signature'],
        });
        response.sendStatus(200);
      } catch (error) {
        const isForged = isBillingFRError(error) && error.code === 'WEBHOOK_SIGNATURE_INVALID';
        // With 500, Stripe delivers the event again later.
        response.sendStatus(isForged ? 400 : 500);
      }
    },
  );

  app.use(express.json());
  return app;
}

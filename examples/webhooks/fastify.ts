import { isStripeFranceError, type StripeFrance } from '@alk-innovations/stripe-france';
import { fastify } from 'fastify';

export function createFastifyApp(billing: StripeFrance) {
  const app = fastify();

  // In a plugin of its own, so that the other routes still receive parsed JSON.
  app.register(async (webhooks) => {
    webhooks.addContentTypeParser(
      'application/json',
      { parseAs: 'buffer' },
      async (_request: unknown, body: Buffer) => body,
    );
    webhooks.post<{ Body: Buffer }>('/webhooks/stripe', async (request, reply) => {
      try {
        await billing.webhooks.receive({
          payload: request.body,
          signature: request.headers['stripe-signature'],
        });
        return reply.code(200).send();
      } catch (error) {
        const isForged = isStripeFranceError(error) && error.code === 'WEBHOOK_SIGNATURE_INVALID';
        // With 500, Stripe delivers the event again later.
        return reply.code(isForged ? 400 : 500).send();
      }
    });
  });

  return app;
}

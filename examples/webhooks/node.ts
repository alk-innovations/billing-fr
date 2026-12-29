import { createServer, type IncomingMessage } from 'node:http';
import { isStripeFranceError, type StripeFrance } from '@alk-innovations/stripe-france';

async function readRawBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks);
}

export const createWebhookServer = (billing: StripeFrance) =>
  createServer(async (request, response) => {
    if (request.method !== 'POST' || request.url !== '/webhooks/stripe') {
      response.writeHead(404).end();
      return;
    }
    try {
      const payload = await readRawBody(request);
      const signature = request.headers['stripe-signature'];
      await billing.webhooks.receive({ payload, signature });
      response.writeHead(200).end();
    } catch (error) {
      const isForged = isStripeFranceError(error) && error.code === 'WEBHOOK_SIGNATURE_INVALID';
      // With 500, Stripe delivers the event again later.
      response.writeHead(isForged ? 400 : 500).end();
    }
  });

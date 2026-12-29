import { isStripeFranceError, type StripeFrance } from '@alk-innovations/stripe-france';

/**
 * In `app/webhooks/stripe/route.ts`:
 *
 * export const runtime = 'nodejs';
 * export const POST = createRouteHandler(billing);
 */
export const createRouteHandler =
  (billing: StripeFrance) =>
  async (request: Request): Promise<Response> => {
    try {
      await billing.webhooks.receive({
        payload: await request.text(),
        signature: request.headers.get('stripe-signature'),
      });
      return new Response(null, { status: 200 });
    } catch (error) {
      const isForged = isStripeFranceError(error) && error.code === 'WEBHOOK_SIGNATURE_INVALID';
      // With 500, Stripe delivers the event again later.
      return new Response(null, { status: isForged ? 400 : 500 });
    }
  };

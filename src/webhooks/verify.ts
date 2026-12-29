import { StripeFranceError } from '../core/errors.ts';
import type { StripeEventLike } from './event-reference.ts';

/** The part of the Stripe client used to verify signatures. Pass your `Stripe` instance. */
export interface WebhookVerifier<Event extends StripeEventLike = StripeEventLike> {
  readonly webhooks: {
    constructEvent(
      payload: string | Buffer,
      header: string,
      secret: string,
      tolerance?: number,
    ): Event;
  };
}

/** Options of {@link verifyStripeWebhook}. */
export interface VerifyStripeWebhookOptions<Event extends StripeEventLike = StripeEventLike> {
  readonly stripe: WebhookVerifier<Event>;
  /**
   * The request body exactly as received, before any JSON parsing. A body that was parsed and
   * serialized again does not match its signature.
   */
  readonly payload: string | Uint8Array;
  /** Value of the `stripe-signature` header, as your framework gives it. */
  readonly signature: string | readonly string[] | null | undefined;
  /** Signing secret of the endpoint (`whsec_...`). Pass several while rotating a secret. */
  readonly secret: string | readonly string[];
  /**
   * Maximum age of the signature. Defaults to Stripe's own tolerance, 300 seconds. Zero is refused,
   * because the Stripe SDK reads it as "no limit".
   */
  readonly toleranceSeconds?: number;
  /**
   * Refuses events from the other mode, for example a test event sent to a production endpoint.
   */
  readonly expectedMode?: 'live' | 'test';
  /** Accepted connected accounts. Leave it out to accept every account the secret signs for. */
  readonly allowedAccounts?: readonly string[];
}

/**
 * Verifies a webhook signature and returns the event, typed by your version of the Stripe SDK.
 * Throws `WEBHOOK_SIGNATURE_INVALID`: answer HTTP 400.
 *
 * Also throws `WEBHOOK_MODE_MISMATCH` or `WEBHOOK_ACCOUNT_MISMATCH` when you ask for these checks.
 * Ignore such an event and answer HTTP 200: Stripe sends the test events of connected accounts to
 * live endpoints too, and disables an endpoint that keeps failing. `receiveStripeWebhook` does this
 * for you.
 */
export function verifyStripeWebhook<Event extends StripeEventLike>(
  options: VerifyStripeWebhookOptions<Event>,
): Event {
  const { payload } = options;
  const signature = [options.signature ?? []].flat().join(',');
  if (typeof payload !== 'string' && !(payload instanceof Uint8Array)) {
    throw new StripeFranceError(
      'WEBHOOK_SIGNATURE_INVALID',
      'The webhook payload must be the raw request body.',
      {
        remediation:
          'Read the body as text or bytes before any JSON middleware, for example with express.raw().',
      },
    );
  }
  if (!signature) {
    throw new StripeFranceError(
      'WEBHOOK_SIGNATURE_INVALID',
      'The stripe-signature header is missing.',
    );
  }
  const secrets = typeof options.secret === 'string' ? [options.secret] : options.secret;
  if (secrets.length === 0 || secrets.some((secret) => !secret)) {
    throw new StripeFranceError('INVALID_CONFIGURATION', 'A webhook signing secret is required.');
  }
  const { toleranceSeconds } = options;
  if (
    toleranceSeconds !== undefined &&
    !(toleranceSeconds > 0 && Number.isFinite(toleranceSeconds))
  )
    throw new StripeFranceError(
      'INVALID_CONFIGURATION',
      'toleranceSeconds must be a positive number of seconds.',
    );

  let event: Event | undefined;
  let failure: unknown;
  for (const secret of secrets) {
    try {
      event = options.stripe.webhooks.constructEvent(
        typeof payload === 'string' ? payload : Buffer.from(payload),
        signature,
        secret,
        toleranceSeconds,
      );
      break;
    } catch (error) {
      failure = error;
    }
  }
  if (!event) {
    // Stripe's error embeds the payload and the header, so it is reduced to its type.
    throw new StripeFranceError(
      'WEBHOOK_SIGNATURE_INVALID',
      'The webhook signature could not be verified.',
      {
        remediation:
          'Check that the secret belongs to this endpoint, that the body is raw, and that the clock is right.',
        details: { reason: failure instanceof Error ? failure.name : 'unknown' },
      },
    );
  }

  if (options.expectedMode && event.livemode !== (options.expectedMode === 'live')) {
    throw new StripeFranceError(
      'WEBHOOK_MODE_MISMATCH',
      `Received a ${event.livemode ? 'live' : 'test'} event on a ${options.expectedMode} endpoint.`,
    );
  }
  if (
    options.allowedAccounts &&
    event.account &&
    !options.allowedAccounts.includes(event.account)
  ) {
    throw new StripeFranceError(
      'WEBHOOK_ACCOUNT_MISMATCH',
      'Received an event from an account that is not allowed.',
    );
  }
  return event;
}

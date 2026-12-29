import { createHash } from 'node:crypto';
import type { InvoiceSource } from './model.ts';

/** Identifier of a Stripe document: unique across accounts and modes, 64 characters at most. */
export function documentId(
  source: Pick<InvoiceSource, 'stripeId' | 'livemode' | 'stripeAccount'>,
): string {
  const id = [
    source.stripeAccount ?? 'own',
    source.livemode ? 'live' : 'test',
    source.stripeId,
  ].join(':');
  return id.length <= 64 ? id : createHash('sha256').update(id).digest('hex');
}

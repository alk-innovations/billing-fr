import { SuperPdpProvider } from '@alk-innovations/billing-fr/superpdp';
import { describe, expect, it } from 'vitest';

/**
 * Runs only by hand, with the credentials of a sandbox company. Reads only: it never sends an
 * invoice. The provider refuses credentials of production.
 */
const clientId = process.env['SUPERPDP_CLIENT_ID'];
const clientSecret = process.env['SUPERPDP_CLIENT_SECRET'];

describe.skipIf(!clientId || !clientSecret)('SUPER PDP sandbox', () => {
  const provider = new SuperPdpProvider({
    // Vitest runs this even when the tests are skipped.
    clientId: clientId || 'none',
    clientSecret: clientSecret || 'none',
    environment: 'sandbox',
  });

  it('signs in and reads the directory', async () => {
    const siren = process.env['SUPERPDP_LOOKUP_SIREN'] ?? '000000001';

    expect((await provider.lookupCompany(siren)).status).toMatch(
      /^(reachable|no_platform|absent)$/,
    );
  });

  it('reads the events of the invoices', async () => {
    const page = await provider.listInvoiceEvents({ limit: 10 });

    expect(Array.isArray(page.events)).toBe(true);
  });
});

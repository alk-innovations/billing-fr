import { describe, expect, it, vi } from 'vitest';
import {
  frenchVatNumberFromSiren,
  isValidSiren,
  isValidSiret,
  parseVatNumber,
} from '../../../src/tax/validation/identifiers.ts';
import { ViesVatNumberValidator } from '../../../src/tax/validation/vies.ts';

// 123456782 and 987654324 satisfy the checksum and are used as examples; they are not real clients.
describe('French identifiers', () => {
  it('checks SIREN and SIRET checksums', () => {
    expect(isValidSiren('123456782')).toBe(true);
    expect(isValidSiren('123456789')).toBe(false);
    expect(isValidSiren('12345678')).toBe(false);
    expect(isValidSiret('12345678200002')).toBe(true);
    expect(isValidSiret('12345678200010')).toBe(true);
    expect(isValidSiret('12345678200011')).toBe(false);
    expect(isValidSiret('12345678900002')).toBe(false);
  });

  it("accepts La Poste's own SIRET checksum", () => {
    expect(isValidSiret('35600000000048')).toBe(true);
    expect(isValidSiret('35600000049837')).toBe(true);
    expect(isValidSiret('35600000049838')).toBe(false);
  });

  it('derives a VAT number that parses', () => {
    const vatNumber = frenchVatNumberFromSiren('123456782');
    expect(vatNumber).toBe('FR11123456782');
    expect(parseVatNumber(vatNumber ?? '')).toMatchObject({ country: 'FR', prefix: 'FR' });
    expect(frenchVatNumberFromSiren('123456789')).toBeUndefined();
  });
});

describe('parseVatNumber', () => {
  it('normalizes spacing, punctuation and case', () => {
    expect(parseVatNumber('fr 11 123.456-782')?.normalized).toBe('FR11123456782');
  });

  it('maps the Greek prefix to its ISO code', () => {
    expect(parseVatNumber('EL123456789')).toMatchObject({ prefix: 'EL', country: 'GR' });
    expect(parseVatNumber('GR123456789')).toBeUndefined();
  });

  it.each(['FR12123456782', 'DE12345678', 'BE2123456789', 'ES123456789', 'US123456789', '', 'FR'])(
    'refuses %j',
    (value) => {
      expect(parseVatNumber(value)).toBeUndefined();
    },
  );

  it.each([
    'FRAB123456782',
    'DE123456789',
    'ATU12345678',
    'NL123456789B01',
    'IE1234567WA',
    'XI123456789',
  ])('accepts %s', (value) => {
    expect(parseVatNumber(value)?.normalized).toBe(value);
  });
});

describe('ViesVatNumberValidator', () => {
  const respond = (body: unknown, status = 200) =>
    vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status }));

  it('reports a valid number with its consultation number, and drops the name and address', async () => {
    const fetch = respond({
      countryCode: 'DE',
      vatNumber: '123456789',
      requestDate: '2026-12-29T20:32:50.288Z',
      valid: true,
      requestIdentifier: 'WAPIAAAA',
      name: 'Example GmbH',
      address: 'Somewhere',
    });
    const validator = new ViesVatNumberValidator({ fetch, requesterVatNumber: 'FR11123456782' });
    expect(await validator.validate('DE 123456789')).toEqual({
      status: 'valid',
      vatNumber: 'DE123456789',
      checkedAt: '2026-12-29T20:32:50.288Z',
      source: 'vies',
      consultationNumber: 'WAPIAAAA',
    });
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual({
      countryCode: 'DE',
      vatNumber: '123456789',
      requesterMemberStateCode: 'FR',
      requesterNumber: '11123456782',
    });
  });

  it('reports an invalid number', async () => {
    const validator = new ViesVatNumberValidator({
      fetch: respond({ valid: false, requestIdentifier: '' }),
    });
    const result = await validator.validate('DE123456789');
    expect(result).toMatchObject({ status: 'invalid', source: 'vies' });
    expect(result).not.toHaveProperty('consultationNumber');
  });

  it('does not send a malformed number', async () => {
    const fetch = respond({});
    const result = await new ViesVatNumberValidator({ fetch }).validate('DE1');
    expect(result).toMatchObject({ status: 'invalid', source: 'format' });
    expect(fetch).not.toHaveBeenCalled();
  });

  // Bodies observed on VIES's own test service, all of them answered with HTTP 200.
  it.each([
    ['SERVICE_UNAVAILABLE', 'service_unavailable'],
    ['MS_UNAVAILABLE', 'member_state_unavailable'],
    ['TIMEOUT', 'timeout'],
    ['MS_MAX_CONCURRENT_REQ', 'rate_limited'],
    ['INVALID_REQUESTER_INFO', 'request_refused'],
    ['IP_BLOCKED', 'request_refused'],
    ['VAT_BLOCKED', 'request_refused'],
    ['SOMETHING_NEW', 'unexpected_response'],
  ])('never reads the outage %s as an invalid number', async (error, reason) => {
    const validator = new ViesVatNumberValidator({
      fetch: respond({ actionSucceed: false, errorWrappers: [{ error }] }),
    });
    expect(await validator.validate('DE123456789')).toMatchObject({
      status: 'unavailable',
      reason,
    });
  });

  it('reads INVALID_INPUT as an invalid number', async () => {
    const validator = new ViesVatNumberValidator({
      fetch: respond({ actionSucceed: false, errorWrappers: [{ error: 'INVALID_INPUT' }] }),
    });
    expect(await validator.validate('DE123456789')).toMatchObject({ status: 'invalid' });
  });

  it.each([
    [429, 'rate_limited'],
    [503, 'service_unavailable'],
  ])('reads HTTP %i as an outage', async (status, reason) => {
    const validator = new ViesVatNumberValidator({ fetch: respond({}, status) });
    expect(await validator.validate('DE123456789')).toMatchObject({
      status: 'unavailable',
      reason,
    });
  });

  it('survives a body that is not JSON, a network failure and a timeout', async () => {
    const html = vi.fn<typeof fetch>(async () => new Response('<html>'));
    const down = vi.fn<typeof fetch>(async () => Promise.reject(new TypeError('fetch failed')));
    const slow: typeof fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });
    const reasonWith = async (fetch: typeof globalThis.fetch, timeoutMs = 1000) =>
      new ViesVatNumberValidator({ fetch, timeoutMs }).validate('DE123456789');
    expect(await reasonWith(html)).toMatchObject({ reason: 'unexpected_response' });
    const nothing = vi.fn<typeof fetch>(async () => new Response('null'));
    expect(await reasonWith(nothing)).toMatchObject({ reason: 'unexpected_response' });
    expect(await reasonWith(down)).toMatchObject({ reason: 'network_error' });
    expect(await reasonWith(slow, 5)).toMatchObject({ reason: 'timeout' });
  });

  it('refuses a malformed requester number at construction', () => {
    expect(() => new ViesVatNumberValidator({ requesterVatNumber: 'nope' })).toThrowError(
      expect.objectContaining({ code: 'INVALID_CONFIGURATION' }),
    );
  });
});

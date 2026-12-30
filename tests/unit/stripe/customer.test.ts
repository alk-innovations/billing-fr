import { describe, expect, it } from 'vitest';
import { toTaxCustomer } from '../../../src/stripe/index.ts';
import { resolveVat } from '../../../src/tax/index.ts';

const seller = { country: 'FR', vatStatus: 'taxable' } as const;
const sale = { seller, serviceType: 'saas', transactionDate: '2026-12-29' } as const;

function customer(country: string, postalCode: string | null, ...taxIds: [string, string][]) {
  return {
    id: 'cus_1',
    address: { country, postal_code: postalCode },
    tax_ids: { data: taxIds.map(([type, value]) => ({ type, value, verification: null })) },
  };
}

describe('toTaxCustomer', () => {
  it('reads the address and adds what the application knows', () => {
    const result = toTaxCustomer(customer('FR', '97110'), {
      type: 'association',
      vatStatus: 'non_taxable',
    });
    expect(result).toEqual({
      type: 'association',
      vatStatus: 'non_taxable',
      address: { country: 'FR', postalCode: '97110' },
    });
    expect(resolveVat({ ...sale, customer: result })).toMatchObject({ rate: 8.5 });
  });

  it('refuses to guess when the tax IDs are not loaded', () => {
    const { tax_ids: _, ...unexpanded } = customer('BE', null);
    expect(() => toTaxCustomer(unexpanded)).toThrowError(
      expect.objectContaining({ code: 'STRIPE_OBJECT_NOT_EXPANDED' }),
    );
    expect(toTaxCustomer(unexpanded, { vatNumber: null })).toMatchObject({ vatNumber: null });
  });

  it('prefers the VAT number of the country of the address', () => {
    const both = customer(
      'BE',
      null,
      ['fr_siren', '123456782'],
      ['eu_vat', 'DE123456789'],
      ['eu_vat', 'BE0123456789'],
    );
    expect(toTaxCustomer(both).vatNumber).toBe('BE0123456789');
    expect(toTaxCustomer(customer('BE', null, ['eu_vat', 'DE123456789'])).vatNumber).toBe(
      'DE123456789',
    );
    expect(toTaxCustomer(customer('GB', null, ['gb_vat', 'GB123456789'])).vatNumber).toBe(
      undefined,
    );
  });

  it('prefers the number that was checked among several of the same country', () => {
    const taxId = (value: string, status: string) => ({
      type: 'eu_vat',
      value,
      verification: { status },
    });
    const twice = {
      ...customer('BE', null),
      tax_ids: {
        data: [taxId('BE0123456798', 'unverified'), taxId('BE0123456789', 'verified')],
      },
    };
    expect(toTaxCustomer(twice, { useStripeVerification: true })).toMatchObject({
      vatNumber: 'BE0123456789',
      vatNumberValidation: { status: 'valid' },
    });
    const vatNumberValidation = {
      status: 'valid',
      vatNumber: 'BE 0123.456.798',
      checkedAt: '2026-12-29T10:00:00.000Z',
      source: 'vies',
    } as const;
    expect(toTaxCustomer(twice, { vatNumberValidation }).vatNumber).toBe('BE0123456798');
  });

  it("uses Stripe's verification only when asked to", () => {
    const withStatus = (status: string | null) => ({
      ...customer('BE', null),
      tax_ids: { data: [{ type: 'eu_vat', value: 'BE0123456789', verification: { status } }] },
    });
    expect(toTaxCustomer(withStatus('verified')).vatNumberValidation).toBeUndefined();
    const read = (status: string | null) =>
      toTaxCustomer(withStatus(status), { useStripeVerification: true }).vatNumberValidation;
    // Stripe does not say when it checked: no date is made up.
    expect(read('verified')).toMatchObject({ status: 'valid', source: 'stripe', checkedAt: null });
    expect(read('unverified')).toMatchObject({ status: 'invalid' });
    expect(read('unavailable')).toMatchObject({
      status: 'unavailable',
      reason: 'service_unavailable',
    });
    // Stripe has not asked yet, which is not an outage.
    for (const status of ['pending', null]) {
      expect(read(status)).toMatchObject({ status: 'unavailable', reason: 'not_checked' });
    }
    const own = { status: 'valid', vatNumber: 'BE0123456789', checkedAt: 'x', source: 'vies' };
    expect(
      toTaxCustomer(withStatus('unverified'), {
        useStripeVerification: true,
        vatNumberValidation: own as never,
      }).vatNumberValidation,
    ).toBe(own);
  });

  it('leaves a customer without address to the tax engine', () => {
    const result = toTaxCustomer({ id: 'cus_1', address: null, tax_ids: { data: [] } });
    expect(resolveVat({ ...sale, customer: result })).toMatchObject({
      status: 'missing_information',
      reasonCode: 'ADDRESS_INCOMPLETE',
    });
  });
});

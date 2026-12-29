import { describe, expect, it } from 'vitest';
import { resolveTerritory } from '../../../src/tax/territories/territories.ts';

function codeOf(country: string | null, postalCode?: string | null) {
  const resolution = resolveTerritory({ country, postalCode });
  return resolution.status === 'resolved' ? resolution.territory.code : resolution.status;
}

describe('resolveTerritory', () => {
  // Every overseas territory, written both ways Stripe customers write it.
  it.each([
    ['GP', '97110', 'GP'],
    ['MQ', '97200', 'MQ'],
    ['GF', '97300', 'GF'],
    ['RE', '97400', 'RE'],
    ['YT', '97600', 'YT'],
    ['PM', '97500', 'PM'],
    ['BL', '97133', 'BL'],
    ['MF', '97150', 'MF'],
    ['TF', '98413', 'TF'],
    ['WF', '98600', 'WF'],
    ['PF', '98714', 'PF'],
    ['NC', '98800', 'NC'],
    ['MC', '98000', 'MC'],
  ])('reads %s, %s with its own ISO code or as FR', (country, postalCode, expected) => {
    expect(codeOf(country, postalCode)).toBe(expected);
    expect(codeOf(country)).toBe(expected);
    expect(codeOf('FR', postalCode)).toBe(expected);
  });

  it.each([
    ['75001', 'FR'],
    ['01000', 'FR'],
    ['95880', 'FR'],
    ['06000', 'FR'],
    ['20000', 'FR-20R'],
    ['20600', 'FR-20R'],
    // CEDEX codes, checked against the French business register.
    ['97744', 'RE'],
    ['97829', 'RE'],
    ['97899', 'RE'],
    ['97016', 'BL'],
    ['97098', 'BL'],
    ['97061', 'MF'],
    ['97079', 'MF'],
    ['97198', 'GP'],
    ['F-75001', 'FR'],
  ])('reads FR %s as %s', (postalCode, expected) => {
    expect(codeOf('FR', postalCode)).toBe(expected);
  });

  it('tolerates case and spacing', () => {
    expect(codeOf(' fr ', '97 400')).toBe('RE');
  });

  it('does not take an FR address without a postal code for a metropolitan one', () => {
    expect(resolveTerritory({ country: 'FR' })).toEqual({
      status: 'incomplete',
      missing: 'postalCode',
    });
  });

  it('asks for the country when it is missing', () => {
    expect(resolveTerritory({ country: null, postalCode: '75001' })).toEqual({
      status: 'incomplete',
      missing: 'country',
    });
    expect(codeOf('')).toBe('incomplete');
  });

  it.each([
    ['RE', '75001', 'FR'],
    ['GP', '97200', 'MQ'],
    ['GP', '97133', 'BL'],
    ['MC', '06000', 'FR'],
    ['MF', '97110', 'GP'],
  ])('reports that %s contradicts %s', (country, postalCode, postalCodeTerritory) => {
    expect(resolveTerritory({ country, postalCode })).toEqual({
      status: 'contradictory',
      countryTerritory: country,
      postalCodeTerritory,
    });
  });

  it.each([
    ['FR', '00100'],
    ['FR', '96000'],
    ['FR', '99000'],
    ['FR', '98100'],
    // INSEE codes of Saint-Barthélemy and Saint-Martin, not postal codes.
    ['FR', '97700'],
    ['FR', '97800'],
    ['ES', 'xx'],
    ['FI', '2210'],
    ['DE', '1011'],
    ['FR', 'SW1A 1AA'],
    ['RE', '9740'],
  ])('refuses %s with the postal code %s', (country, postalCode) => {
    expect(resolveTerritory({ country, postalCode })).toEqual({
      status: 'invalid',
      field: 'postalCode',
    });
  });

  // UK and EL would otherwise pass for countries outside the EU, where no VAT is due.
  it.each(['France', 'EL', 'UK', 'EU', 'ZZ', '??'])('refuses the country code %s', (country) => {
    expect(resolveTerritory({ country, postalCode: '10431' })).toEqual({
      status: 'invalid',
      field: 'country',
    });
  });

  it.each([
    ['ES', '35001', 'ES-CN'],
    ['ES', '38001', 'ES-CN'],
    ['ES', '51001', 'ES-CE'],
    ['ES', '52001', 'ES-ML'],
    ['FI', '22100', 'AX'],
    ['FI', 'AX-22100', 'AX'],
    ['ES', 'E-35001', 'ES-CN'],
    ['AX', '22100', 'AX'],
    ['DE', '78266', 'DE-BUSINGEN'],
    ['DE', '27498', 'DE-HELIGOLAND'],
    ['IT', '23041', 'IT-LIVIGNO'],
    ['IT', '22061', 'IT-CAMPIONE'],
    ['GR', '63086', 'GR-ATHOS'],
  ])('sets %s %s apart as %s', (country, postalCode, expected) => {
    const resolution = resolveTerritory({ country, postalCode });
    expect(resolution).toMatchObject({
      status: 'resolved',
      territory: { kind: 'eu_special', code: expected },
    });
  });

  it.each([
    ['ES', '28001'],
    ['DE', '10115'],
    ['BE', '1000'],
    ['BE', undefined],
    ['GR', '10431'],
    // Shared by mainland towns, so not proof of Livigno or Campione d'Italia.
    ['IT', '23030'],
    ['IT', '22060'],
  ])('reads %s %s as the member state', (country, postalCode) => {
    expect(resolveTerritory({ country, postalCode })).toEqual({
      status: 'resolved',
      territory: { kind: 'eu', code: country },
    });
  });

  it('asks for the postal code where part of the member state is outside the VAT territory', () => {
    expect(resolveTerritory({ country: 'ES' })).toEqual({
      status: 'incomplete',
      missing: 'postalCode',
    });
  });

  it.each(['US', 'CH', 'GB', 'IM', 'NO', 'SM', 'XK'])('reads %s as outside the EU', (country) => {
    expect(resolveTerritory({ country })).toEqual({
      status: 'resolved',
      territory: { kind: 'non_eu', code: country },
    });
  });
});

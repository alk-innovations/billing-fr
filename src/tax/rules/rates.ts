import type { CalendarDate } from '../../core/dates.ts';
import { type EuMemberStateCode, normalizePostalCode } from '../territories/territories.ts';

/** A rate and the first day it applies. */
type RatePeriod = readonly [effectiveFrom: CalendarDate, rate: number];

/**
 * Standard VAT rates of the other member states since 1 July 2021, the start of the One Stop Shop.
 * Source: Taxes in Europe Database, operation retrieveVatRates, read on 2026-12-29.
 * https://ec.europa.eu/taxation_customs/tedb/
 *
 * To change a rate, add a period. Never edit a past one: old transactions keep their old rate.
 */
export const EU_STANDARD_RATES: Readonly<Record<EuMemberStateCode, readonly RatePeriod[]>> = {
  AT: [['2021-07-01', 20]],
  BE: [['2021-07-01', 21]],
  BG: [['2021-07-01', 20]],
  CY: [['2021-07-01', 19]],
  CZ: [['2021-07-01', 21]],
  DE: [['2021-07-01', 19]],
  DK: [['2021-07-01', 25]],
  EE: [
    ['2021-07-01', 20],
    ['2024-01-01', 22],
    ['2025-07-01', 24],
  ],
  ES: [['2021-07-01', 21]],
  FI: [
    ['2021-07-01', 24],
    ['2024-09-01', 25.5],
  ],
  GR: [['2021-07-01', 24]],
  HR: [['2021-07-01', 25]],
  HU: [['2021-07-01', 27]],
  IE: [['2021-07-01', 23]],
  IT: [['2021-07-01', 22]],
  LT: [['2021-07-01', 21]],
  LU: [
    ['2021-07-01', 17],
    ['2023-01-01', 16],
    ['2024-01-01', 17],
  ],
  LV: [['2021-07-01', 21]],
  MT: [['2021-07-01', 18]],
  NL: [['2021-07-01', 21]],
  PL: [['2021-07-01', 23]],
  PT: [['2021-07-01', 23]],
  RO: [
    ['2021-07-01', 19],
    ['2025-08-01', 21],
  ],
  SE: [['2021-07-01', 25]],
  SI: [['2021-07-01', 22]],
  SK: [
    ['2021-07-01', 20],
    ['2025-01-01', 23],
  ],
};

/**
 * Standard VAT rate of another member state on a date, as a percentage. `undefined` before 1 July
 * 2021, the earliest date covered.
 */
export function euStandardRate(country: EuMemberStateCode, date: CalendarDate): number | undefined {
  return EU_STANDARD_RATES[country].findLast(([effectiveFrom]) => effectiveFrom <= date)?.[1];
}

/**
 * Parts of member states that are inside the EU VAT territory but have a lower standard rate
 * (directive 2006/112/EC, art. 104 and following). Their rates are not covered.
 */
const AREAS_WITH_THEIR_OWN_RATE: Partial<
  Record<EuMemberStateCode, { readonly format: RegExp; readonly area: RegExp }>
> = {
  // Jungholz and Mittelberg.
  AT: { format: /^\d{4}$/, area: /^(6691|699[123])$/ },
  // Islands of the Aegean Sea. Wider than the islands concerned, on purpose.
  GR: { format: /^\d{5}$/, area: /^(8[1-5]\d{3}|68002)$/ },
  // Azores and Madeira.
  PT: { format: /^\d{4}(-?\d{3})?$/, area: /^9/ },
};

/** Whether an address may benefit from a regional rate, or whether its postal code is needed. */
export function regionalRate(
  country: EuMemberStateCode,
  postalCode: string | null | undefined,
): 'none' | 'possible' | 'postal_code_required' {
  const rule = AREAS_WITH_THEIR_OWN_RATE[country];
  if (!rule) return 'none';
  const normalized = normalizePostalCode(postalCode);
  // "Funchal" or "Madeira 9000" must not pass for a mainland address.
  if (!normalized || !rule.format.test(normalized)) return 'postal_code_required';
  return rule.area.test(normalized) ? 'possible' : 'none';
}

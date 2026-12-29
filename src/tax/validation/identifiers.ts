import type { EuMemberStateCode } from '../territories/territories.ts';

/**
 * Formats published by the European Commission for VIES.
 * https://ec.europa.eu/taxation_customs/vies/#/faq (question 11)
 */
const VAT_NUMBER_FORMATS: Readonly<Record<EuMemberStateCode | 'FR' | 'XI', RegExp>> = {
  AT: /^U\d{8}$/,
  BE: /^[01]\d{9}$/,
  BG: /^\d{9,10}$/,
  CY: /^\d{8}[A-Z]$/,
  CZ: /^\d{8,10}$/,
  DE: /^\d{9}$/,
  DK: /^\d{8}$/,
  EE: /^\d{9}$/,
  ES: /^(?=.*[A-Z])[A-Z0-9]\d{7}[A-Z0-9]$/,
  FI: /^\d{8}$/,
  FR: /^[0-9A-HJ-NP-Z]{2}\d{9}$/,
  GR: /^\d{9}$/,
  HR: /^\d{11}$/,
  HU: /^\d{8}$/,
  IE: /^(\d[0-9A-Z+*]\d{5}[A-Z]|\d{7}[A-Z]{1,2})$/,
  IT: /^\d{11}$/,
  LT: /^(\d{9}|\d{12})$/,
  LU: /^\d{8}$/,
  LV: /^\d{11}$/,
  MT: /^\d{8}$/,
  NL: /^[0-9A-Z+*]{12}$/,
  PL: /^\d{10}$/,
  PT: /^\d{9}$/,
  RO: /^\d{2,10}$/,
  SE: /^\d{12}$/,
  SI: /^\d{8}$/,
  SK: /^\d{10}$/,
  // Northern Ireland: goods only, but VIES knows the numbers.
  XI: /^(\d{9}|\d{12}|(GD|HA)\d{3})$/,
};

/** A VAT identification number split into its prefix and its national part. */
export interface ParsedVatNumber {
  /** Prefix as VIES expects it: `EL` for Greece, `FR` for France and Monaco. */
  readonly prefix: string;
  /** Member state, using `GR` for Greece. `XI` is Northern Ireland. */
  readonly country: EuMemberStateCode | 'FR' | 'XI';
  /** Number without its prefix. */
  readonly number: string;
  /** Prefix and number, without spaces or punctuation. */
  readonly normalized: string;
}

/** Luhn checksum used by SIREN and SIRET numbers. */
function luhnIsValid(digits: string): boolean {
  let sum = 0;
  for (let index = 0; index < digits.length; index += 1) {
    let digit = Number(digits[digits.length - 1 - index]);
    if (index % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

/** Whether a string is a well-formed SIREN: nine digits with a valid checksum. */
export function isValidSiren(value: string): boolean {
  return /^\d{9}$/.test(value) && luhnIsValid(value);
}

/**
 * Whether a string is a well-formed SIRET: a valid SIREN followed by five digits, with a valid
 * checksum. La Poste (SIREN 356000000) has establishments that use another checksum.
 */
export function isValidSiret(value: string): boolean {
  if (!/^\d{14}$/.test(value) || !isValidSiren(value.slice(0, 9))) return false;
  if (luhnIsValid(value)) return true;
  return (
    value.startsWith('356000000') &&
    [...value].reduce((sum, digit) => sum + Number(digit), 0) % 5 === 0
  );
}

/**
 * Parses an EU VAT number and checks its format, without any network call. Returns `undefined` when
 * the format is wrong. A well-formed number is not necessarily an existing one.
 *
 * French numbers with a numeric key also have their key checked against the SIREN.
 */
export function parseVatNumber(value: string): ParsedVatNumber | undefined {
  const normalized = value.toUpperCase().replace(/[\s.-]/g, '');
  const prefix = normalized.slice(0, 2);
  const number = normalized.slice(2);
  if (prefix === 'GR') return undefined; // Greek VAT numbers start with EL.
  const country = (prefix === 'EL' ? 'GR' : prefix) as ParsedVatNumber['country'];
  if (!Object.hasOwn(VAT_NUMBER_FORMATS, country) || !VAT_NUMBER_FORMATS[country].test(number)) {
    return undefined;
  }
  // Numbers of businesses in Monaco also start with FR, but embed no SIREN (they have 000 in its
  // place). No official source describes their key, so it is left to VIES.
  if (country === 'FR' && /^\d{11}$/.test(number) && !number.startsWith('000', 2)) {
    const siren = number.slice(2);
    if (Number(number.slice(0, 2)) !== (12 + 3 * (Number(siren) % 97)) % 97) return undefined;
  }
  return { prefix, country, number, normalized };
}

/**
 * Computes the VAT number of a French business from its SIREN, using the standard numeric key.
 *
 * The result is what the number would be: it does not prove that the business has one.
 */
export function frenchVatNumberFromSiren(siren: string): string | undefined {
  if (!isValidSiren(siren)) return undefined;
  const key = (12 + 3 * (Number(siren) % 97)) % 97;
  return `FR${String(key).padStart(2, '0')}${siren}`;
}

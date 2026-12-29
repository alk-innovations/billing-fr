/**
 * Territories are identified by their ISO 3166-1 alpha-2 code whenever one exists. `FR` always
 * means metropolitan France, never "somewhere in the French Republic".
 */

/** French territories, Corsica included, with a stable code each. */
export const FRENCH_TERRITORIES = {
  FR: 'Metropolitan France',
  'FR-20R': 'Corsica',
  GP: 'Guadeloupe',
  MQ: 'Martinique',
  RE: 'Réunion',
  GF: 'French Guiana',
  YT: 'Mayotte',
  BL: 'Saint-Barthélemy',
  MF: 'Saint-Martin',
  PM: 'Saint-Pierre-et-Miquelon',
  PF: 'French Polynesia',
  NC: 'New Caledonia',
  WF: 'Wallis and Futuna',
  TF: 'French Southern and Antarctic Lands',
} as const;

/** Code of a French territory. */
export type FrenchTerritoryCode = keyof typeof FRENCH_TERRITORIES;

/** The other EU member states. `GR` is used for Greece; its VAT numbers start with `EL`. */
export const OTHER_EU_MEMBER_STATES = [
  'AT',
  'BE',
  'BG',
  'CY',
  'CZ',
  'DE',
  'DK',
  'EE',
  'ES',
  'FI',
  'GR',
  'HR',
  'HU',
  'IE',
  'IT',
  'LT',
  'LU',
  'LV',
  'MT',
  'NL',
  'PL',
  'PT',
  'RO',
  'SE',
  'SI',
  'SK',
] as const;

/** Code of an EU member state other than France. */
export type EuMemberStateCode = (typeof OTHER_EU_MEMBER_STATES)[number];

/** Parts of EU member states that are outside the EU VAT territory (directive 2006/112/EC, art. 6). */
export const EU_SPECIAL_TERRITORIES = {
  'ES-CN': 'Canary Islands',
  'ES-CE': 'Ceuta',
  'ES-ML': 'Melilla',
  AX: 'Åland Islands',
  'DE-BUSINGEN': 'Büsingen am Hochrhein',
  'DE-HELIGOLAND': 'Heligoland',
  'IT-LIVIGNO': 'Livigno',
  'IT-CAMPIONE': "Campione d'Italia",
  'GR-ATHOS': 'Mount Athos',
} as const;

/** Code of a special EU territory. */
export type EuSpecialTerritoryCode = keyof typeof EU_SPECIAL_TERRITORIES;

/** A place, as far as VAT is concerned. */
export type Territory =
  | { readonly kind: 'french'; readonly code: FrenchTerritoryCode }
  | { readonly kind: 'monaco'; readonly code: 'MC' }
  | { readonly kind: 'eu'; readonly code: EuMemberStateCode }
  | { readonly kind: 'eu_special'; readonly code: EuSpecialTerritoryCode }
  | { readonly kind: 'non_eu'; readonly code: string };

/** Postal address, reduced to what decides the territory. Matches Stripe's `address` shape. */
export interface TaxAddress {
  /** ISO 3166-1 alpha-2 country code. French overseas codes (`RE`, `GP`...) are accepted. */
  readonly country?: string | null | undefined;
  /**
   * Postal code. Required for `FR`, where it tells Paris from Saint-Denis de La Réunion, and for
   * the member states that have a part outside the EU VAT territory (DE, ES, FI, GR, IT).
   */
  readonly postalCode?: string | null | undefined;
}

/** Result of {@link resolveTerritory}. */
export type TerritoryResolution =
  | { readonly status: 'resolved'; readonly territory: Territory }
  | {
      readonly status: 'incomplete';
      readonly missing: 'country' | 'postalCode';
    }
  | {
      readonly status: 'invalid';
      readonly field: 'country' | 'postalCode';
    }
  | {
      /** The country and the postal code point to two different territories. */
      readonly status: 'contradictory';
      readonly countryTerritory: string;
      readonly postalCodeTerritory: string;
    };

const FRENCH_PREFIXES: Readonly<Record<string, FrenchTerritoryCode | 'MC'>> = {
  '971': 'GP',
  '972': 'MQ',
  '973': 'GF',
  '974': 'RE',
  '975': 'PM',
  '976': 'YT',
  // CEDEX codes of Réunion, such as 97744 and 97829. 977 and 978 are also the INSEE codes of
  // Saint-Barthélemy and Saint-Martin, but not their postal codes.
  '977': 'RE',
  '978': 'RE',
  '980': 'MC',
  '984': 'TF',
  '986': 'WF',
  '987': 'PF',
  '988': 'NC',
};

function territoryOfFrenchPostalCode(postalCode: string): FrenchTerritoryCode | 'MC' | undefined {
  if (!/^\d{5}$/.test(postalCode)) return undefined;
  // Their own code, then their CEDEX codes, as found in the French business register.
  if (/^(97133|97016|9709\d)$/.test(postalCode)) return 'BL';
  if (/^(97150|970[5-8]\d)$/.test(postalCode)) return 'MF';
  // An INSEE code typed instead of a postal code: it could mean an island or Réunion.
  if (postalCode === '97700' || postalCode === '97800') return undefined;
  const overseas = FRENCH_PREFIXES[postalCode.slice(0, 3)];
  if (overseas) return overseas;
  const department = Number(postalCode.slice(0, 2));
  if (department === 20) return 'FR-20R';
  return department >= 1 && department <= 95 ? 'FR' : undefined;
}

/**
 * Removes spaces and the country prefix some people write before a postal code: `AX-22100`,
 * `F-75001`, `E 35001`.
 */
export function normalizePostalCode(postalCode: string | null | undefined): string | undefined {
  return postalCode
    ?.toUpperCase()
    .replace(/\s/g, '')
    .replace(/^[A-Z]{1,3}-?(?=\d)/, '');
}

const EU_SPECIAL_POSTAL_CODES: ReadonlyArray<
  readonly [country: EuMemberStateCode, pattern: RegExp, territory: EuSpecialTerritoryCode]
> = [
  ['ES', /^(35|38)\d{3}$/, 'ES-CN'],
  ['ES', /^51\d{3}$/, 'ES-CE'],
  ['ES', /^52\d{3}$/, 'ES-ML'],
  ['FI', /^22\d{3}$/, 'AX'],
  ['DE', /^78266$/, 'DE-BUSINGEN'],
  ['DE', /^27498$/, 'DE-HELIGOLAND'],
  // 23030 and 22060, used until these two towns got a code of their own, cover mainland towns too.
  ['IT', /^23041$/, 'IT-LIVIGNO'],
  ['IT', /^22061$/, 'IT-CAMPIONE'],
  ['GR', /^6308[67]$/, 'GR-ATHOS'],
];

// ISO 3166-1, plus XK, which Stripe uses for Kosovo. An unknown code must never be read as "outside
// the EU, so no VAT": `UK` and `EL` are common mistakes for `GB` and `GR`.
const COUNTRY_CODES = new Set(
  (
    'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ ' +
    'BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM ' +
    'DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS ' +
    'GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN ' +
    'KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ ' +
    'MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM ' +
    'PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV ' +
    'SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI ' +
    'VN VU WF WS YE YT ZA ZM ZW XK'
  ).split(' '),
);

function isFrenchTerritoryCode(code: string): code is Exclude<FrenchTerritoryCode, 'FR-20R'> {
  return code !== 'FR-20R' && Object.hasOwn(FRENCH_TERRITORIES, code);
}

function isOtherEuMemberState(code: string): code is EuMemberStateCode {
  return (OTHER_EU_MEMBER_STATES as readonly string[]).includes(code);
}

function frenchOrMonaco(code: FrenchTerritoryCode | 'MC'): Territory {
  return code === 'MC' ? { kind: 'monaco', code } : { kind: 'french', code };
}

/**
 * Resolves an address to a territory, whether an overseas address is written with its own ISO code
 * (`RE`) or as `FR` with an overseas postal code (`97400`).
 *
 * Never guesses: an `FR` address without a postal code is incomplete, and `RE` with a Paris postal
 * code is contradictory.
 *
 * @example
 * ```ts
 * resolveTerritory({ country: 'FR', postalCode: '97400' });
 * // { status: 'resolved', territory: { kind: 'french', code: 'RE' } }
 * ```
 */
export function resolveTerritory(address: TaxAddress): TerritoryResolution {
  const country = address.country?.trim().toUpperCase();
  const postalCode = normalizePostalCode(address.postalCode);
  if (!country) return { status: 'incomplete', missing: 'country' };
  if (!COUNTRY_CODES.has(country)) return { status: 'invalid', field: 'country' };

  if (country === 'FR') {
    if (!postalCode) return { status: 'incomplete', missing: 'postalCode' };
    const code = territoryOfFrenchPostalCode(postalCode);
    return code
      ? { status: 'resolved', territory: frenchOrMonaco(code) }
      : { status: 'invalid', field: 'postalCode' };
  }

  if (country === 'MC' || isFrenchTerritoryCode(country)) {
    // The ISO code is enough by itself. A postal code can only confirm or contradict it.
    if (postalCode) {
      const code = territoryOfFrenchPostalCode(postalCode);
      if (!code) return { status: 'invalid', field: 'postalCode' };
      if (code !== country) {
        return { status: 'contradictory', countryTerritory: country, postalCodeTerritory: code };
      }
    }
    return { status: 'resolved', territory: frenchOrMonaco(country) };
  }

  if (country === 'AX')
    return { status: 'resolved', territory: { kind: 'eu_special', code: 'AX' } };

  if (isOtherEuMemberState(country)) {
    const candidates = EU_SPECIAL_POSTAL_CODES.filter(([member]) => member === country);
    // Without a postal code, Madrid cannot be told from the Canary Islands.
    if (candidates.length > 0 && !postalCode)
      return { status: 'incomplete', missing: 'postalCode' };
    // Every member state in the table writes postal codes with five digits.
    if (candidates.length > 0 && postalCode && !/^\d{5}$/.test(postalCode))
      return { status: 'invalid', field: 'postalCode' };
    const special = candidates.find(([, pattern]) => postalCode && pattern.test(postalCode));
    return {
      status: 'resolved',
      territory: special ? { kind: 'eu_special', code: special[2] } : { kind: 'eu', code: country },
    };
  }

  return { status: 'resolved', territory: { kind: 'non_eu', code: country } };
}

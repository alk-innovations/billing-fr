/**
 * Compares our standard VAT rates with the Taxes in Europe Database of the European Commission,
 * today and two months ahead. It changes nothing: a person reads the source and follows
 * docs/project/tax-rules.md.
 *
 * Exits with 1 when a person must look, and with 2 when the database could not be read.
 */
import { euStandardRate, OTHER_EU_MEMBER_STATES } from '../src/tax/index.ts';

const SERVICE = 'https://ec.europa.eu/taxation_customs/tedb/ws/VatRetrievalService';
const NAMESPACE = 'urn:ec.europa.eu:taxud:tedb:services:v1:IVatRetrievalService';
const FRANCE = 20;
const COUNTRIES = ['FR', ...OTHER_EU_MEMBER_STATES] as const;

/** The database calls Greece `EL`. */
const isoCodeOf = (country: string) => (country === 'GR' ? 'EL' : country);

/** Standard rates of each country on a date. Spain also lists the tax of the Canary Islands. */
async function officialRates(date: string): Promise<Map<string, number[]>> {
  const states = COUNTRIES.map((code) => `<t:isoCode>${isoCodeOf(code)}</t:isoCode>`).join('');
  const response = await fetch(SERVICE, {
    method: 'POST',
    signal: AbortSignal.timeout(60_000),
    headers: {
      'content-type': 'text/xml',
      soapaction: 'urn:ec.europa.eu:taxud:tedb:services:v1:VatRetrievalService/RetrieveVatRates',
    },
    body: `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:u="${NAMESPACE}" xmlns:t="${NAMESPACE}:types"><s:Body><u:retrieveVatRatesReqMsg><t:memberStates>${states}</t:memberStates><t:situationOn>${date}</t:situationOn></u:retrieveVatRatesReqMsg></s:Body></s:Envelope>`,
  });
  if (!response.ok) throw new Error(`The database answered ${response.status}.`);
  const rates = new Map<string, number[]>();
  for (const [result] of (await response.text()).matchAll(
    /<vatRateResults>.*?<\/vatRateResults>/gs,
  )) {
    const state = /<memberState>(\w+)<\/memberState><type>STANDARD<\/type>/.exec(result)?.[1];
    const value = /<value>([\d.]+)<\/value>/.exec(result)?.[1];
    if (state && value) rates.set(state, [...(rates.get(state) ?? []), Number(value)]);
  }
  if (rates.size === 0) throw new Error('The answer of the database holds no rate.');
  return rates;
}

const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000)
    .toISOString()
    .slice(0, 10) as `${number}-${number}-${number}`;

const differences: string[] = [];
let unread: string | null = null;
try {
  for (const date of [day(0), day(60)]) {
    const official = await officialRates(date);
    for (const country of COUNTRIES) {
      const ours = country === 'FR' ? FRANCE : euStandardRate(country, date);
      const theirs = official.get(isoCodeOf(country));
      if (!theirs) differences.push(`${country} on ${date}: no standard rate there, ${ours}% here`);
      else if (ours === undefined || !theirs.includes(ours)) {
        differences.push(`${country} on ${date}: ${theirs.join(' or ')}% there, ${ours}% here`);
      }
    }
  }
} catch (error) {
  unread = error instanceof Error ? error.message : String(error);
}

if (unread) console.error(`Not every rate was compared: ${unread}`);
// First: what was already found must not be lost.
if (differences.length > 0) {
  console.error(`Different rates:\n${differences.join('\n')}`);
  process.exit(1);
}
if (unread) process.exit(2);
console.log(`The standard rates of ${COUNTRIES.length} member states are the official ones.`);

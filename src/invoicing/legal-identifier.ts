import { resolveTerritory } from '../tax/territories/territories.ts';
import type { InvoiceParty } from './model.ts';

/**
 * Identifier of a party for the administration, with its scheme (ISO 6523). Outside France it is the
 * VAT number, or a code built from the country and the name. `null` when what it takes is missing.
 */
export function legalIdentifierOf(
  party: InvoiceParty,
): { readonly scheme: string; readonly value: string } | null {
  const { address, siren, vatNumber, localIdentifier } = party;
  if (siren) return { scheme: '0002', value: siren };
  if (localIdentifier) return localIdentifier;
  const territory = resolveTerritory({ country: address.country, postalCode: address.postalCode });
  if (territory.status !== 'resolved') return null;
  const { kind, code } = territory.territory;
  if (kind === 'eu') return vatNumber ? { scheme: '0223', value: vatNumber } : null;
  // Other French territories have a SIREN, a RIDET or a TAHITI number. Wallis and Futuna has none.
  if (kind === 'monaco' || (kind === 'french' && code !== 'WF')) return null;
  const prefix = code === 'WF' ? 'FRWF' : address.country.toUpperCase();
  return party.name ? { scheme: '0227', value: `${prefix}${party.name}`.slice(0, 18) } : null;
}

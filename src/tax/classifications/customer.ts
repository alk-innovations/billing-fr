import type { LegalReferenceId } from '../rules/legal-references.ts';

/**
 * Legal form of a customer.
 *
 * - `company`: a commercial company.
 * - `sole_trader`: an individual buying for their business.
 * - `association`: an association, a foundation or another non-profit body.
 * - `public_body`: a state, a local authority, a public institution.
 * - `individual`: a private person, or a sole trader buying for private use.
 */
export type CustomerType = 'company' | 'sole_trader' | 'association' | 'public_body' | 'individual';

/**
 * What the customer says about its own VAT status.
 *
 * - `taxable`: has an economic activity and charges VAT.
 * - `small_business_exemption`: has an economic activity but charges no VAT because of its size
 *   (franchise en base). Still a taxable person.
 * - `exempt_activity`: has an exempt economic activity, such as health care or teaching. Still a
 *   taxable person.
 * - `non_taxable`: has no economic activity.
 */
export type CustomerVatStatus =
  'taxable' | 'small_business_exemption' | 'exempt_activity' | 'non_taxable';

/** What the classification rests on. */
export type ClassificationBasis = 'vat_number' | 'declared_status' | 'legal_form';

/** Result of {@link classifyCustomer}. */
export type CustomerClassification =
  | {
      /** Whether the customer is a taxable person for the place of supply of services. */
      readonly status: 'taxable' | 'non_taxable';
      readonly basis: ClassificationBasis;
      readonly legalReferences: readonly LegalReferenceId[];
    }
  /** The facts do not allow a conclusion. Ask the customer for its VAT status. */
  | { readonly status: 'unknown' }
  /** The facts exclude each other, for example a private individual with a VAT number. */
  | { readonly status: 'contradictory' };

/** Facts used by {@link classifyCustomer}. */
export interface CustomerFacts {
  readonly type?: CustomerType | null | undefined;
  readonly vatStatus?: CustomerVatStatus | null | undefined;
  /**
   * `true` when a validation service confirmed the number. Also when the service could not answer
   * and the seller accepts the number without a check.
   */
  readonly hasValidVatNumber?: boolean | undefined;
}

const taxable = (basis: ClassificationBasis): CustomerClassification => ({
  status: 'taxable',
  basis,
  legalReferences: ['cgi-259-0', 'bofip-champ-20-50-10'],
});

/**
 * Tells whether a customer is a taxable person when it buys a service.
 *
 * A missing VAT number proves nothing, and an association or a public body can be on either side:
 * the result is then `unknown` until the customer states its status.
 */
export function classifyCustomer(facts: CustomerFacts): CustomerClassification {
  const { type, vatStatus, hasValidVatNumber = false } = facts;
  // Listed one by one: `null` or an unknown word from a database is not a declaration.
  const declaredTaxable =
    vatStatus === 'taxable' ||
    vatStatus === 'small_business_exemption' ||
    vatStatus === 'exempt_activity';
  if (type === 'individual') {
    return hasValidVatNumber || declaredTaxable
      ? { status: 'contradictory' }
      : { status: 'non_taxable', basis: 'legal_form', legalReferences: [] };
  }
  // A legal person with a VAT number counts as a taxable person, even without economic activity.
  if (hasValidVatNumber) return taxable('vat_number');
  if (vatStatus === 'non_taxable') {
    return { status: 'non_taxable', basis: 'declared_status', legalReferences: [] };
  }
  if (declaredTaxable) return taxable('declared_status');
  return type === 'company' || type === 'sole_trader'
    ? taxable('legal_form')
    : { status: 'unknown' };
}

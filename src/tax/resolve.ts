import { type CalendarDate, toCalendarDate } from '../core/dates.ts';
import { BillingFRError } from '../core/errors.ts';
import { type CustomerClassification, classifyCustomer } from './classifications/customer.ts';
import type {
  DeterminedTaxDecision,
  InvoiceMention,
  LocationEvidence,
  ManualReviewReasonCode,
  MissingField,
  MissingReasonCode,
  TaxCustomer,
  TaxDecision,
  TaxEvidence,
  TaxInput,
  TaxNotice,
  TaxNoticeCode,
  UnsupportedReasonCode,
} from './decision.ts';
import { LEGAL_REFERENCES, legalReferencesOn } from './rules/legal-references.ts';
import { euStandardRate, regionalRate } from './rules/rates.ts';
import { TAX_RULES, TAX_RULES_VERSION, type TaxRule, territoryGroup } from './rules/rules.ts';
import { resolveTerritory, type Territory } from './territories/territories.ts';
import { type ParsedVatNumber, parseVatNumber } from './validation/identifiers.ts';
import { isOutage, type VatNumberValidation } from './validation/vat-number-validator.ts';

const NOTICES: Readonly<Record<TaxNoticeCode, string>> = {
  BOTH_VAT_NUMBERS_ON_INVOICE:
    'The invoice must show your VAT number and the VAT number of the customer.',
  EU_SERVICES_DECLARATION:
    'Declare the sale in the European services declaration (DES) by the tenth working day of the following month.',
  VAT_RETURN_THROUGH_OSS:
    'Declare the VAT through the One Stop Shop, not in the French VAT return.',
  VAT_RETURN_IN_CUSTOMER_COUNTRY:
    'Declare the VAT in the member state of the customer, where you are registered.',
  KEEP_LOCATION_EVIDENCE:
    'Keep two non-contradictory elements that show where the consumer is, such as the billing address and the IP address.',
  FOREIGN_TAX_MAY_APPLY:
    'A local tax may be due in the country or territory of the customer. This library does not cover it.',
  RATE_CHOSEN_BY_SELLER:
    'Until 31 December 2026 the tax administration accepts either the local rate (8.5%) or the rate of the seller (20%).',
  CUSTOMER_STATUS_UNKNOWN:
    'The treatment is the same for a taxable and a non-taxable customer, but e-invoicing and e-reporting still need to know the status.',
  BUSINESS_TREATED_AS_CONSUMER:
    'The customer gave no valid VAT number, so it is charged VAT like a consumer, as you configured.',
  VAT_NUMBER_NOT_CONFIRMED:
    'The validation service did not answer, so the VAT number was accepted without a check, as you configured. Check it again: if it is wrong, you may owe the VAT.',
};

/** Facts gathered so far, shared by every kind of decision. */
interface Context {
  readonly input: TaxInput;
  readonly transactionDate: CalendarDate;
  readonly territory: Territory | null;
  readonly evidence: readonly TaxEvidence[];
  /** Number of the customer, when it is well formed. */
  readonly vatNumber: ParsedVatNumber | undefined;
  /** Validation of that very number. One about another number does not count. */
  readonly validation: VatNumberValidation | undefined;
  /** An outage kept the number from being checked, and the seller takes it anyway. */
  readonly acceptsUnchecked: boolean;
}

const base = (context: Context) => ({
  transactionDate: context.transactionDate,
  rulesVersion: TAX_RULES_VERSION,
  customerTerritory: context.territory,
  evidence: context.evidence,
});

function missing(
  context: Context,
  reasonCode: MissingReasonCode,
  fields: readonly MissingField[],
  message: string,
): TaxDecision {
  return { status: 'missing_information', ...base(context), reasonCode, missing: fields, message };
}

function review(
  context: Context,
  reasonCode: ManualReviewReasonCode,
  message: string,
): TaxDecision {
  return { status: 'manual_review', ...base(context), reasonCode, message };
}

function unsupported(
  context: Context,
  reasonCode: UnsupportedReasonCode,
  message: string,
): TaxDecision {
  return { status: 'unsupported', ...base(context), reasonCode, message };
}

type CustomerStatus = 'taxable' | 'non_taxable';

function matches(rule: TaxRule, context: Context, territory: Territory, status: CustomerStatus) {
  const { seller, serviceType } = context.input;
  const { when } = rule;
  return (
    when.territory === territoryGroup(territory) &&
    (when.customer ?? status) === status &&
    (when.service ?? serviceType) === serviceType &&
    (!when.euConsumerSales || when.euConsumerSales === seller.euConsumerSales?.taxedIn) &&
    (!when.overseasConsumerRate ||
      when.overseasConsumerRate === (seller.overseasConsumerRate ?? 'local'))
  );
}

/** Applies the rules to a customer whose status is known, or assumed. */
function decide(
  context: Context,
  territory: Territory,
  status: CustomerStatus,
  extraNotices: readonly TaxNoticeCode[],
): TaxDecision {
  const { transactionDate, input } = context;
  if (status === 'non_taxable' && isLocationContradicted(input.customer, territory)) {
    return review(
      context,
      'LOCATION_EVIDENCE_CONTRADICTORY',
      'The elements collected about the location of the consumer contradict the address.',
    );
  }
  const candidates = TAX_RULES.filter((rule) => matches(rule, context, territory, status));
  if (candidates.length === 0) {
    if (territory.kind === 'eu' && input.serviceType === 'saas') {
      return missing(
        context,
        'EU_CONSUMER_SALES_NOT_CONFIGURED',
        ['seller.euConsumerSales'],
        'Say where your sales to consumers of other member states are taxed: in France under the EUR 10,000 threshold, or in the country of the customer.',
      );
    }
    return unsupported(
      context,
      'SERVICE_NOT_SUPPORTED_FOR_CUSTOMER',
      'Professional services to a non-taxable customer are only covered in European France and Monaco: elsewhere their place depends on the exact service.',
    );
  }
  const rule = candidates.find(
    ({ effectiveFrom, effectiveTo }) =>
      effectiveFrom <= transactionDate && (!effectiveTo || transactionDate <= effectiveTo),
  );
  if (!rule) {
    return unsupported(
      context,
      'DATE_NOT_SUPPORTED',
      'The rules for this situation do not go back to the transaction date.',
    );
  }

  let rate: number | null;
  if (rule.outcome.rate === 'customer_country') {
    // Only the EU rules use the rate of the customer's country.
    if (territory.kind !== 'eu') throw new TypeError(`Rule ${rule.id} needs a member state.`);
    const regional = regionalRate(territory.code, input.customer.address.postalCode);
    if (regional === 'postal_code_required') {
      return missing(
        context,
        'ADDRESS_INCOMPLETE',
        ['customer.address.postalCode'],
        'Part of this member state has its own VAT rate. The postal code is needed.',
      );
    }
    if (regional === 'possible') {
      return review(
        context,
        'REGIONAL_RATE_POSSIBLE',
        'This part of the member state may have its own VAT rate, which the library does not cover.',
      );
    }
    const standardRate = euStandardRate(territory.code, transactionDate);
    if (standardRate === undefined) throw new TypeError(`No rate for ${territory.code}.`);
    rate = standardRate;
  } else {
    rate = rule.outcome.rate;
  }

  const notices = [...(rule.notices ?? []), ...extraNotices];
  if (rule.outcome.reasonCode === 'EU_CONSUMER_TAXED_AT_DESTINATION') {
    const sales = input.seller.euConsumerSales;
    notices.push(
      sales?.taxedIn === 'customer_country' && sales.collectedThrough === 'local_registration'
        ? 'VAT_RETURN_IN_CUSTOMER_COUNTRY'
        : 'VAT_RETURN_THROUGH_OSS',
    );
  }
  return {
    status: 'determined',
    ...base(context),
    customerTerritory: territory,
    customerType: input.customer.type ?? null,
    customerStatus: status,
    treatment: rule.outcome.treatment,
    rate,
    jurisdiction:
      rule.outcome.jurisdiction === 'customer'
        ? territory.code
        : (rule.outcome.jurisdiction ?? null),
    liableParty: rule.outcome.liableParty,
    reasonCode: rule.outcome.reasonCode,
    ruleId: rule.id,
    effectiveFrom: rule.effectiveFrom,
    effectiveTo: rule.effectiveTo,
    invoiceMentions: (rule.mentions ?? [])
      .filter(
        (mention) =>
          (!mention.until || transactionDate <= mention.until) &&
          (!mention.onlyForElectronicServicesToConsumers ||
            (status === 'non_taxable' && input.serviceType === 'saas')),
      )
      .map(({ text, basis, source }): InvoiceMention => {
        return { text, basis, source: LEGAL_REFERENCES[source] };
      }),
    notices: notices.map((code): TaxNotice => ({ code, message: NOTICES[code] })),
    legalReferences: legalReferencesOn(rule.legalReferences, transactionDate),
  };
}

/** Whether two decisions charge the same VAT for the same territory. */
function sameOutcome(a: DeterminedTaxDecision, b: DeterminedTaxDecision): boolean {
  return a.treatment === b.treatment && a.rate === b.rate && a.jurisdiction === b.jurisdiction;
}

/**
 * Decides for a customer whose status is unknown: only possible when a taxable and a non-taxable
 * customer would be treated alike.
 */
function decideWithoutStatus(context: Context, territory: Territory): TaxDecision {
  const asBusiness = decide(context, territory, 'taxable', ['CUSTOMER_STATUS_UNKNOWN']);
  const asConsumer = decide(context, territory, 'non_taxable', []);
  if (
    asBusiness.status === 'determined' &&
    asConsumer.status === 'determined' &&
    sameOutcome(asBusiness, asConsumer)
  ) {
    // What a consumer sale requires is kept: the customer may turn out to be one.
    const required = asConsumer.invoiceMentions.filter(({ basis }) => basis === 'required');
    const isNew = <T>(existing: readonly T[], same: (item: T) => boolean) => !existing.some(same);
    return {
      ...asBusiness,
      customerStatus: 'unknown',
      invoiceMentions: [
        ...asBusiness.invoiceMentions,
        ...required.filter(({ text }) =>
          isNew(asBusiness.invoiceMentions, (mention) => mention.text === text),
        ),
      ],
      notices: [
        ...asBusiness.notices,
        ...asConsumer.notices.filter(({ code }) =>
          isNew(asBusiness.notices, (notice) => notice.code === code),
        ),
      ],
    };
  }
  if (asBusiness.status === 'unsupported' && asConsumer.status === 'unsupported') return asBusiness;
  return missing(
    context,
    'CUSTOMER_STATUS_UNKNOWN',
    ['customer.vatStatus'],
    'The treatment depends on whether the customer is a taxable person. An association or a public body can be either: ask it.',
  );
}

/** Decides for a customer in another member state, where everything rests on the VAT number. */
function decideInEu(
  context: Context,
  territory: Territory & { kind: 'eu' },
  classification: CustomerClassification,
): TaxDecision {
  const { input, vatNumber, validation, acceptsUnchecked } = context;
  const { customer, seller, serviceType } = input;
  // Checked before the status: with a valid number, even an association without economic activity
  // is a taxable person.
  if (vatNumber && validation?.status !== 'invalid') {
    if (!validation) {
      return missing(
        context,
        'VAT_NUMBER_NOT_VALIDATED',
        ['customer.vatNumberValidation'],
        'The VAT number must be validated, for example with VIES, before the reverse charge applies.',
      );
    }
    if (validation.status === 'unavailable' && !acceptsUnchecked) {
      return missing(
        context,
        'VAT_NUMBER_VALIDATION_UNAVAILABLE',
        ['customer.vatNumberValidation'],
        isOutage(validation.reason)
          ? 'The validation service could not answer, which proves nothing about the number. Try again later.'
          : 'The VAT number was not checked, which proves nothing about it. Waiting may not be enough: the evidence has the reason.',
      );
    }
    if (vatNumber.country !== territory.code) {
      return review(
        context,
        'VAT_NUMBER_FROM_ANOTHER_COUNTRY',
        'The VAT number was issued by another member state than the one of the address. Find out which establishment uses the service.',
      );
    }
    return decide(
      context,
      territory,
      'taxable',
      acceptsUnchecked ? ['VAT_NUMBER_NOT_CONFIRMED'] : [],
    );
  }
  if (classification.status === 'non_taxable') {
    return decide(context, territory, 'non_taxable', []);
  }

  // No valid number. It does not make the customer a consumer, unless the seller chose so.
  if (seller.euBusinessWithoutVatNumber === 'charge_vat' && serviceType === 'saas') {
    return decide(context, territory, 'non_taxable', ['BUSINESS_TREATED_AS_CONSUMER']);
  }
  if (customer.vatNumber?.trim()) {
    return missing(
      context,
      'VAT_NUMBER_INVALID',
      ['customer.vatNumber'],
      'The VAT number does not exist. Ask the customer to correct it.',
    );
  }
  return classification.status === 'unknown'
    ? missing(
        context,
        'CUSTOMER_STATUS_UNKNOWN',
        ['customer.vatStatus', 'customer.vatNumber'],
        'Ask whether the customer is a taxable person, and for its VAT number if it is.',
      )
    : missing(
        context,
        'VAT_NUMBER_REQUIRED',
        ['customer.vatNumber'],
        'A business in another member state needs a valid VAT number for the reverse charge.',
      );
}

/** What an element of evidence says about the territory of the address. */
function readEvidence(
  { type, country }: LocationEvidence,
  territory: Territory,
): 'agrees' | 'contradicts' | 'inconclusive' {
  const code = country.trim().toUpperCase();
  const group = territoryGroup(territory);
  const agrees =
    group === 'european_france' || group === 'monaco'
      ? code === 'FR' || code === 'MC'
      : code === territory.code;
  // A billing address that agrees is the address itself: it cannot confirm it.
  if (agrees) return type === 'billing_address' ? 'inconclusive' : 'agrees';
  // `FR` means European France for a network, but any French territory elsewhere.
  const isNetwork = type === 'ip_address' || type === 'sim_card' || type === 'fixed_line';
  if (territory.kind === 'french' && code === 'FR' && !isNetwork) return 'inconclusive';
  // The Canary Islands or Åland are reported as Spain or Finland by most services.
  const parent = territory.code === 'AX' ? 'FI' : territory.code.slice(0, 2);
  if (territory.kind === 'eu_special' && code === parent) return 'inconclusive';
  return 'contradicts';
}

/** Whether something contradicts the address of a consumer, and nothing confirms it. */
function isLocationContradicted(customer: TaxCustomer, territory: Territory): boolean {
  const readings = (customer.locationEvidence ?? []).map((item) => readEvidence(item, territory));
  return readings.includes('contradicts') && !readings.includes('agrees');
}

/**
 * Decides how a sale made by a seller of European France is taxed.
 *
 * Pure and synchronous: no network call, no clock, no configuration read from elsewhere. The same
 * input always gives the same decision.
 *
 * Only a `determined` decision carries a rate. When something is missing, contradictory or not
 * covered, the result says so rather than fall back to 0% or 20%.
 *
 * @example
 * ```ts
 * const decision = resolveVat({
 *   seller: { country: 'FR', vatStatus: 'taxable' },
 *   customer: { type: 'company', address: { country: 'FR', postalCode: '97110' } },
 *   serviceType: 'saas',
 *   transactionDate: '2026-12-29',
 * });
 * if (decision.status === 'determined') {
 *   console.log(decision.rate, decision.jurisdiction); // 8.5 'GP'
 * }
 * ```
 */
export function resolveVat(input: TaxInput): TaxDecision {
  const { seller, customer } = input;
  const transactionDate = toCalendarDate(input.transactionDate);
  const vatNumber = customer.vatNumber ? parseVatNumber(customer.vatNumber) : undefined;
  const validation =
    customer.vatNumberValidation &&
    vatNumber &&
    parseVatNumber(customer.vatNumberValidation.vatNumber)?.normalized === vatNumber.normalized
      ? customer.vatNumberValidation
      : undefined;
  let context: Context = {
    input,
    transactionDate,
    territory: null,
    evidence: [],
    vatNumber,
    validation,
    acceptsUnchecked: false,
  };

  // The types already forbid this, but the values may come from a database or plain JavaScript.
  if (seller.country !== 'FR' || seller.vatStatus !== 'taxable') {
    return unsupported(
      context,
      'SELLER_NOT_SUPPORTED',
      'Only sellers established in European France that charge VAT are supported.',
    );
  }
  if (!['local', 'european_france'].includes(seller.overseasConsumerRate ?? 'local')) {
    // Falling through would blame the date of the sale, and leave the VAT undecided.
    throw new BillingFRError(
      'INVALID_CONFIGURATION',
      "seller.overseasConsumerRate must be 'local' or 'european_france'.",
      {
        remediation:
          'Since version 0.2.0, the 20% rate is chosen with the value `european_france`.',
      },
    );
  }
  if (input.serviceType !== 'saas' && input.serviceType !== 'professional_service') {
    return unsupported(
      context,
      'SERVICE_NOT_SUPPORTED',
      'Only electronic services and professional services are supported. Goods, events or books have their own rules.',
    );
  }

  const resolution = resolveTerritory(customer.address);
  switch (resolution.status) {
    case 'incomplete':
      return missing(
        context,
        'ADDRESS_INCOMPLETE',
        [`customer.address.${resolution.missing}`],
        'The address does not tell which VAT territory the customer is in.',
      );
    case 'invalid':
      return missing(
        context,
        'ADDRESS_INVALID',
        [`customer.address.${resolution.field}`],
        'The country must be an ISO 3166-1 alpha-2 code and the postal code must exist in it.',
      );
    case 'contradictory':
      return missing(
        context,
        'ADDRESS_CONTRADICTORY',
        ['customer.address'],
        'The country and the postal code point to two different territories. Ask the customer which one is right.',
      );
  }
  const { territory } = resolution;
  const acceptsUnchecked =
    territory.kind === 'eu' &&
    validation?.status === 'unavailable' &&
    isOutage(validation.reason) &&
    seller.euVatNumberCheckUnavailable === 'reverse_charge';

  const classification: CustomerClassification =
    customer.type === 'individual' && vatNumber && validation?.status !== 'invalid'
      ? { status: 'contradictory' }
      : classifyCustomer({
          type: customer.type,
          vatStatus: customer.vatStatus,
          hasValidVatNumber: validation?.status === 'valid' || acceptsUnchecked,
        });

  const evidence: TaxEvidence[] = [{ type: 'customer_address', territory: territory.code }];
  if (classification.status !== 'contradictory') {
    evidence.push({
      type: 'customer_status',
      status: classification.status,
      basis: classification.status === 'unknown' ? null : classification.basis,
    });
  }
  if (validation && (validation.status !== 'unavailable' || territory.kind === 'eu')) {
    const { source, checkedAt } = validation;
    const common = { type: 'vat_number_validation', source, checkedAt } as const;
    evidence.push(
      validation.status === 'unavailable'
        ? { ...common, status: 'unavailable', consultationNumber: null, reason: validation.reason }
        : {
            ...common,
            status: validation.status,
            consultationNumber: validation.consultationNumber ?? null,
          },
    );
  }
  for (const item of customer.locationEvidence ?? []) {
    evidence.push({ type: 'location_evidence', evidence: item.type, country: item.country });
  }
  context = { ...context, territory, evidence, acceptsUnchecked };

  if (classification.status === 'contradictory') {
    return missing(
      context,
      'CUSTOMER_STATUS_CONTRADICTORY',
      ['customer.type', 'customer.vatStatus'],
      'A private individual cannot have a VAT number or an economic activity. Use `sole_trader` for an individual who buys for a business.',
    );
  }

  if (territory.kind === 'eu') return decideInEu(context, territory, classification);
  return classification.status === 'unknown'
    ? decideWithoutStatus(context, territory)
    : decide(context, territory, classification.status, []);
}

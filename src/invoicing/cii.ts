import type { CalendarDate } from '../core/dates.ts';
import { formatAmount, type MinorUnits } from '../core/money.ts';
import { legalIdentifierOf } from './legal-identifier.ts';
import type { ElectronicInvoice, InvoiceLine, InvoiceParty, VatBreakdown } from './model.ts';

type Child = string | null | undefined | false;

/** Escapes text and drops the control characters XML 1.0 forbids. */
function escapeXml(text: string): string {
  return (
    text
      // biome-ignore lint/suspicious/noControlCharactersInRegex: these are the ones to remove.
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
  );
}

/** An element that holds other elements. Empty when all of them are. */
function group(name: string, ...children: Child[]): string {
  const content = children.filter(Boolean).join('');
  return content ? `<${name}>${content}</${name}>` : '';
}

/** An element that holds text. Empty when the text is. */
function text(name: string, value: string | null | undefined, attributes = ''): string {
  const content = value?.trim();
  return content ? `<${name}${attributes}>${escapeXml(content)}</${name}>` : '';
}

const attribute = (name: string, value: string) => ` ${name}="${escapeXml(value)}"`;

function date(name: string, value: CalendarDate | null | undefined, type = 'udt'): string {
  return value
    ? group(
        name,
        text(`${type}:DateTimeString`, value.replaceAll('-', ''), attribute('format', '102')),
      )
    : '';
}

function party(name: string, value: InvoiceParty): string {
  const { address } = value;
  const legalIdentifier = legalIdentifierOf(value);
  return group(
    name,
    text('ram:GlobalID', value.siret, attribute('schemeID', '0009')),
    text('ram:Name', value.name),
    legalIdentifier &&
      group(
        'ram:SpecifiedLegalOrganization',
        text('ram:ID', legalIdentifier.value, attribute('schemeID', legalIdentifier.scheme)),
      ),
    group(
      'ram:PostalTradeAddress',
      text('ram:PostcodeCode', address.postalCode),
      text('ram:LineOne', address.line1),
      text('ram:LineTwo', address.line2),
      text('ram:CityName', address.city),
      text('ram:CountryID', address.country),
    ),
    value.electronicAddress &&
      group(
        'ram:URIUniversalCommunication',
        text(
          'ram:URIID',
          value.electronicAddress.value,
          attribute('schemeID', value.electronicAddress.scheme),
        ),
      ),
    group(
      'ram:SpecifiedTaxRegistration',
      text('ram:ID', value.vatNumber, attribute('schemeID', 'VA')),
    ),
  );
}

/** Unit "one", the general code for a service without unit of its own. */
const UNIT = attribute('unitCode', 'C62');

function line(value: InvoiceLine, amount: (minor: MinorUnits) => string): string {
  return group(
    'ram:IncludedSupplyChainTradeLineItem',
    group('ram:AssociatedDocumentLineDocument', text('ram:LineID', value.id)),
    group('ram:SpecifiedTradeProduct', text('ram:Name', value.name)),
    group(
      'ram:SpecifiedLineTradeAgreement',
      group(
        'ram:NetPriceProductTradePrice',
        text('ram:ChargeAmount', value.price),
        text('ram:BasisQuantity', value.priceBaseQuantity, UNIT),
      ),
    ),
    group('ram:SpecifiedLineTradeDelivery', text('ram:BilledQuantity', value.quantity, UNIT)),
    group(
      'ram:SpecifiedLineTradeSettlement',
      group(
        'ram:ApplicableTradeTax',
        text('ram:TypeCode', 'VAT'),
        text('ram:CategoryCode', value.vat.category),
        // EN 16931 forbids a rate on a line outside the scope of VAT (BR-O-05).
        value.vat.category !== 'O' && text('ram:RateApplicablePercent', value.vat.rate),
      ),
      value.period &&
        group(
          'ram:BillingSpecifiedPeriod',
          date('ram:StartDateTime', value.period.start),
          date('ram:EndDateTime', value.period.end),
        ),
      value.discount > 0 &&
        group(
          'ram:SpecifiedTradeAllowanceCharge',
          group('ram:ChargeIndicator', text('udt:Indicator', 'false')),
          text('ram:ActualAmount', amount(value.discount)),
          text('ram:ReasonCode', '95'),
          text('ram:Reason', 'Remise'),
        ),
      group(
        'ram:SpecifiedTradeSettlementLineMonetarySummation',
        text('ram:LineTotalAmount', amount(value.netAmount)),
      ),
    ),
  );
}

function tax(
  value: VatBreakdown,
  dueDateCode: string,
  amount: (minor: MinorUnits) => string,
): string {
  return group(
    'ram:ApplicableTradeTax',
    text('ram:CalculatedAmount', amount(value.taxAmount)),
    text('ram:TypeCode', 'VAT'),
    text('ram:ExemptionReason', value.exemptionReason),
    text('ram:BasisAmount', amount(value.taxableAmount)),
    text('ram:CategoryCode', value.category),
    text('ram:ExemptionReasonCode', value.exemptionCode),
    text('ram:DueDateTypeCode', dueDateCode),
    value.category !== 'O' && text('ram:RateApplicablePercent', value.rate),
  );
}

/**
 * Writes an invoice as UN/CEFACT Cross Industry Invoice XML, profile EN 16931, one of the formats
 * every French platform must accept.
 *
 * It does not check the invoice: call `validateInvoice` first. An XML file alone does not make an
 * invoice compliant: it still has to go through an accredited platform.
 */
export function toCii(invoice: ElectronicInvoice): string {
  const amount = (minor: MinorUnits) => formatAmount(minor, invoice.currency);
  const { totals, period } = invoice;
  // UNTDID 2475: 5 is the date of the invoice, 72 the date of payment.
  const dueDateCode = invoice.vatDueOn === 'debit' ? '5' : '72';
  const content = [
    group(
      'rsm:ExchangedDocumentContext',
      group(
        'ram:BusinessProcessSpecifiedDocumentContextParameter',
        text('ram:ID', invoice.framework),
      ),
      group(
        'ram:GuidelineSpecifiedDocumentContextParameter',
        text('ram:ID', 'urn:cen.eu:en16931:2017'),
      ),
    ),
    group(
      'rsm:ExchangedDocument',
      text('ram:ID', invoice.number),
      text('ram:TypeCode', invoice.kind === 'invoice' ? '380' : '381'),
      date('ram:IssueDateTime', invoice.issueDate),
      ...invoice.notes.map((note) =>
        group(
          'ram:IncludedNote',
          text('ram:Content', note.text),
          text('ram:SubjectCode', note.code),
        ),
      ),
    ),
    group(
      'rsm:SupplyChainTradeTransaction',
      ...invoice.lines.map((item) => line(item, amount)),
      group(
        'ram:ApplicableHeaderTradeAgreement',
        party('ram:SellerTradeParty', invoice.seller),
        party('ram:BuyerTradeParty', invoice.buyer),
      ),
      // Mandatory in the schema. Empty would be valid, but some platforms refuse empty elements.
      group(
        'ram:ApplicableHeaderTradeDelivery',
        group(
          'ram:ShipToTradeParty',
          group('ram:PostalTradeAddress', text('ram:CountryID', invoice.buyer.address.country)),
        ),
      ),
      group(
        'ram:ApplicableHeaderTradeSettlement',
        text('ram:InvoiceCurrencyCode', invoice.currency),
        invoice.paymentMeans &&
          group(
            'ram:SpecifiedTradeSettlementPaymentMeans',
            text('ram:TypeCode', invoice.paymentMeans.code),
            text('ram:Information', invoice.paymentMeans.label),
            group(
              'ram:PayeePartyCreditorFinancialAccount',
              text('ram:IBANID', invoice.paymentMeans.iban),
            ),
          ),
        ...invoice.vatBreakdown.map((item) => tax(item, dueDateCode, amount)),
        period &&
          group(
            'ram:BillingSpecifiedPeriod',
            date('ram:StartDateTime', period.start),
            date('ram:EndDateTime', period.end),
          ),
        group(
          'ram:SpecifiedTradePaymentTerms',
          text('ram:Description', invoice.paymentTerms),
          date('ram:DueDateDateTime', invoice.dueDate),
        ),
        group(
          'ram:SpecifiedTradeSettlementHeaderMonetarySummation',
          text('ram:LineTotalAmount', amount(totals.excludingVat)),
          text('ram:TaxBasisTotalAmount', amount(totals.excludingVat)),
          text('ram:TaxTotalAmount', amount(totals.vat), attribute('currencyID', invoice.currency)),
          text('ram:GrandTotalAmount', amount(totals.includingVat)),
          text('ram:TotalPrepaidAmount', amount(totals.paid)),
          text('ram:DuePayableAmount', amount(totals.due)),
        ),
        ...invoice.precedingInvoices.map((reference) =>
          group(
            'ram:InvoiceReferencedDocument',
            text('ram:IssuerAssignedID', reference.number),
            date('ram:FormattedIssueDateTime', reference.issueDate, 'qdt'),
          ),
        ),
      ),
    ),
  ];
  return [
    '<?xml version="1.0" encoding="UTF-8"?>\n',
    '<rsm:CrossIndustryInvoice',
    ' xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100"',
    ' xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100"',
    ' xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100"',
    ' xmlns:qdt="urn:un:unece:uncefact:data:standard:QualifiedDataType:100">',
    ...content,
    '</rsm:CrossIndustryInvoice>\n',
  ].join('');
}

import { type CalendarDate, laterOf } from '../core/dates.ts';
import { divideRoundHalfUp } from '../core/decimal.ts';
import { BillingFRError } from '../core/errors.ts';
import { allocateAmount, assertMinorUnits, type MinorUnits, sumAmounts } from '../core/money.ts';
import type { EuConsumerSales, TaxTreatment } from '../tax/decision.ts';
import { FRENCH_TERRITORIES, OTHER_EU_MEMBER_STATES } from '../tax/territories/territories.ts';

/** What a sale says about VAT, for one rate and one service period. */
export interface VatSalePart {
  readonly treatment: TaxTreatment;
  /** Territory whose VAT is charged, or `null` when none is, as in a tax decision. */
  readonly jurisdiction: string | null;
  /** Territory of the customer, such as `GP`, `MC` or `DE`. */
  readonly customerTerritory: string;
  /** Percentage as a decimal string, such as `8.5`. `0` when no VAT is charged. */
  readonly rate: string;
  readonly taxableAmount: MinorUnits;
  readonly taxAmount: MinorUnits;
  /** Last day of the service, or the day it was supplied. */
  readonly suppliedOn: CalendarDate;
}

/** An invoice, or a credit note when its amounts are negative. */
export interface VatSale {
  readonly id: string;
  readonly livemode: boolean;
  readonly issuedOn: CalendarDate;
  readonly currency: 'EUR';
  readonly parts: readonly VatSalePart[];
  /**
   * For a credit note: day the VAT of its invoice was due. The One Stop Shop needs it, to correct the
   * right quarter.
   */
  readonly corrects?: CalendarDate;
  /**
   * Day nothing was left to pay, when the payments alone do not say it: a credit of the customer, or a
   * credit note, may have settled a part.
   */
  readonly settledOn?: CalendarDate;
}

/** Money received for an invoice. Negative when it was given back. VAT included, in cents. */
export interface VatMoney {
  readonly date: CalendarDate;
  readonly amount: MinorUnits;
  /**
   * For money given back: parts of the credit note that explains it. Without them, the VAT is taken back
   * at each rate of the invoice, in proportion to what is left of it.
   */
  readonly credits?: readonly VatSalePart[];
}

/** How the seller pays VAT. */
export interface VatDueOptions {
  /** `debit` when the seller opted to pay VAT when it invoices. */
  readonly vatDueOn: 'receipt' | 'debit';
  /** Same as in the seller profile. Needed once VAT of another member state is charged. */
  readonly euConsumerSales?: EuConsumerSales;
}

/** An amount that belongs in the VAT return of the period of its date. */
export interface VatEntry extends Omit<VatSalePart, 'suppliedOn'> {
  readonly saleId: string;
  readonly livemode: boolean;
  /** Day the VAT became due. */
  readonly date: CalendarDate;
  /** When amounts are taken back: day the VAT they correct was due. */
  readonly corrects: CalendarDate | null;
  /** Return that declares the VAT. `null` when no VAT is charged. */
  readonly declaredIn: 'french_return' | 'union_oss' | 'local_registration' | null;
}

/**
 * From this day, the date of receipt or of the invoice no longer decides alone for the One Stop
 * Shop: directive 2006/112/EC, art. 66(2)(b), as amended by directive (EU) 2025/516, art. 2(5).
 */
export const OSS_DUE_ON_SUPPLY_FROM: CalendarDate = '2027-01-01';

const isFrench = (territory: string) => Object.hasOwn(FRENCH_TERRITORIES, territory);
const isOtherMemberState = (territory: string) =>
  (OTHER_EU_MEMBER_STATES as readonly string[]).includes(territory);

function declaredIn(part: VatSalePart, options: VatDueOptions): VatEntry['declaredIn'] {
  if (part.treatment !== 'taxable') return null;
  if (part.jurisdiction !== null && isFrench(part.jurisdiction)) return 'french_return';
  const { euConsumerSales } = options;
  if (euConsumerSales?.taxedIn === 'customer_country') return euConsumerSales.collectedThrough;
  throw new BillingFRError(
    'INVALID_ARGUMENT',
    'A sale charges the VAT of another member state, and nothing says how you pay it.',
    { remediation: 'Pass the euConsumerSales of your seller profile.' },
  );
}

/** What makes the VAT of a part due. @internal */
export function dueOn(part: VatSalePart, options: VatDueOptions): 'receipt' | 'debit' | 'supply' {
  // The customer owes the VAT: CGI, art. 269, 2, b bis.
  if (part.treatment === 'reverse_charge') return 'supply';
  const isOss = declaredIn(part, options) === 'union_oss';
  if (isOss && part.suppliedOn >= OSS_DUE_ON_SUPPLY_FROM) return 'supply';
  return options.vatDueOn;
}

/**
 * Finds the day the VAT of a sale became due, and how much of it.
 *
 * - French VAT on services is due when money is received, or on the date of the invoice for a seller
 *   who opted for it (CGI, art. 269, 2, c).
 * - A reverse charge follows the service: it counts at the end of the service, or earlier for what
 *   was paid in advance (CGI, art. 269, 2, b bis).
 * - So does the One Stop Shop for a service that ends from 1 January 2027. **An unpaid invoice is
 *   then due as well.**
 *
 * Money given back takes back the latest amounts first. For a credit note, pass no money: it counts
 * on its own date, except where VAT is due on receipt. There, only the refund counts. A credit kept
 * on the balance of the customer counts when it pays a later invoice, which brings in less money.
 *
 * @param money - Every payment and refund of the invoice, not only those of the period.
 */
export function vatEntriesOf(
  sale: VatSale,
  money: readonly VatMoney[],
  options: VatDueOptions,
): VatEntry[] {
  return entriesByPart(sale, money, options).flatMap(({ entries }) => entries);
}

/** Same as {@link vatEntriesOf}, for each part. @internal */
export function entriesByPart(
  sale: VatSale,
  money: readonly VatMoney[],
  options: VatDueOptions,
): { readonly part: VatSalePart; readonly entries: VatEntry[] }[] {
  if (sale.currency !== 'EUR') {
    throw new BillingFRError('UNSUPPORTED_CURRENCY', 'Only amounts in EUR can be declared.', {
      remediation: 'French VAT must be declared in EUR: convert the amounts yourself.',
    });
  }
  const { parts } = sale;
  const total = sumAmounts(parts.map(grossOf));
  const isCreditNote = total < 0;
  if (isCreditNote && money.length > 0) {
    throw new BillingFRError('INVALID_ARGUMENT', 'Refunds belong to the invoice they pay back.', {
      remediation: 'Pass them with the invoice, and no money with the credit note.',
    });
  }
  const { corrects: corrected } = sale;
  if (isCreditNote && corrected === undefined) {
    throw new BillingFRError('INVALID_ARGUMENT', 'A credit note must say which day it corrects.', {
      remediation: 'Set corrects to the day the VAT of its invoice was due.',
    });
  }
  const movements = [...money].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const steps = total === 0 ? [] : sharesOf(parts, movements);

  return parts.map((part, index) => {
    const gross = grossOf(part);
    const { suppliedOn, ...kept } = part;
    const entries: VatEntry[] = [];
    const result = { part, entries };
    let counted = 0;
    let countedTax = 0;
    /** Brings what is counted to an amount, VAT included. */
    const countUpTo = (target: MinorUnits, date: CalendarDate, corrects: CalendarDate | null) => {
      if (target === counted) return;
      // From the total each time, so that several payments add up to the VAT of the invoice.
      const tax =
        gross === 0
          ? 0
          : Number(divideRoundHalfUp(BigInt(part.taxAmount) * BigInt(target), BigInt(gross)));
      const taxAmount = tax - countedTax + 0;
      entries.push({
        ...kept,
        saleId: sale.id,
        livemode: sale.livemode,
        date,
        corrects,
        declaredIn: declaredIn(part, options),
        taxableAmount: assertMinorUnits(target - counted - taxAmount + 0),
        taxAmount,
      });
      counted = target;
      countedTax = tax;
    };

    const rule = dueOn(part, options);
    if (isCreditNote) {
      if (rule !== 'receipt') countUpTo(gross, sale.issuedOn, corrected ?? null);
      return result;
    }
    // Nothing is left to pay when a credit covers the whole invoice: it is settled at once.
    if (rule === 'debit' || (rule === 'receipt' && total === 0)) {
      countUpTo(gross, sale.issuedOn, null);
      return result;
    }
    if (rule === 'supply') {
      // Once the service is supplied, or paid for, all of it is due. A refund changes nothing: only its
      // credit note does.
      const { settledOn } = sale;
      const complete = settledOn && settledOn < suppliedOn ? settledOn : suppliedOn;
      for (const { date, paid, isPaid } of steps) {
        if (date >= complete) break;
        countUpTo(isPaid ? gross : (paid[index] ?? 0), date, null);
        if (isPaid) break;
      }
      countUpTo(gross, complete, null);
      return result;
    }
    const received: { date: CalendarDate; amount: MinorUnits }[] = [];
    let lastReceived: CalendarDate | null = null;
    for (const { date, amount, held } of steps) {
      const target = held[index] ?? 0;
      if (amount >= 0) {
        received.push({ date, amount: target - counted });
        countUpTo(target, date, null);
        continue;
      }
      // Each amount corrects the day it was received, the latest first.
      lastReceived = received.at(-1)?.date ?? lastReceived;
      for (let last = received.at(-1); last && counted !== target; last = received.at(-1)) {
        const wanted = counted - target;
        const isWhole = Math.abs(wanted) >= Math.abs(last.amount);
        countUpTo(isWhole ? counted - last.amount : target, date, last.date);
        if (isWhole) received.pop();
        else last.amount -= wanted;
        lastReceived = last.date;
      }
      // More than this part ever received, when a refund was split in proportion before.
      countUpTo(target, date, lastReceived);
    }
    return result;
  });
}

/** What is left of an entry after the credit notes that corrected it. @internal */
export interface CorrectableEntry {
  readonly entry: VatEntry;
  readonly suppliedOn: CalendarDate;
  left: MinorUnits;
}

/** Entries of an invoice that its credit notes can correct. @internal */
export const correctableEntries = (
  byPart: ReturnType<typeof entriesByPart>,
  options: VatDueOptions,
): CorrectableEntry[] =>
  byPart
    .filter(({ part }) => dueOn(part, options) !== 'receipt')
    .flatMap(({ part: { suppliedOn }, entries }) =>
      entries
        .filter(({ corrects }) => corrects === null)
        .map((entry) => ({ entry, suppliedOn, left: grossOf(entry) })),
    )
    .sort((a, b) => (a.entry.date < b.entry.date ? 1 : a.entry.date > b.entry.date ? -1 : 0));

/** Whether two amounts are declared on the same line. @internal */
export const isSameVat = (a: VatKind, b: VatKind): boolean =>
  a.rate === b.rate && a.treatment === b.treatment && a.jurisdiction === b.jurisdiction;
type VatKind = Pick<VatSalePart, 'rate' | 'treatment' | 'jurisdiction'>;

/** Splits a part into amounts that add up to it. @internal */
export function splitPart(part: VatSalePart, amounts: readonly MinorUnits[]): VatSalePart[] {
  const taxes = allocateAmount(part.taxAmount, amounts);
  return amounts.map((amount, index) => {
    const taxAmount = taxes[index] ?? 0;
    return { ...part, taxAmount, taxableAmount: sumAmounts([amount, -taxAmount]) };
  });
}

/**
 * Entries of a credit note, where VAT does not follow the money. Each amount corrects a day on which
 * the VAT of the invoice was due, the latest first, and counts no earlier than that day.
 *
 * @param due - Taken from {@link correctableEntries}. Reduced, for the next credit note.
 * @param otherwise - Day to correct when nothing is left in `due`.
 * @internal
 */
export function creditEntriesOf(
  note: VatSale,
  due: readonly CorrectableEntry[],
  otherwise: CalendarDate,
  options: VatDueOptions,
): VatEntry[] {
  return note.parts.flatMap((part) => {
    if (dueOn(part, options) === 'receipt' || grossOf(part) === 0) return [];
    let missing = grossOf(part);
    const pieces: { amount: MinorUnits; corrects: CalendarDate }[] = [];
    const isSameService = ({ suppliedOn }: CorrectableEntry) => suppliedOn === part.suppliedOn;
    const candidates = [
      ...due.filter(isSameService),
      ...due.filter((item) => !isSameService(item)),
    ];
    for (const candidate of candidates) {
      const isOpposite = Math.sign(candidate.left) === -Math.sign(missing);
      if (missing === 0 || !isOpposite || !isSameVat(candidate.entry, part)) continue;
      const amount = Math.abs(missing) >= Math.abs(candidate.left) ? -candidate.left : missing;
      candidate.left = sumAmounts([candidate.left, amount]);
      missing = sumAmounts([missing, -amount]);
      pieces.push({ amount, corrects: candidate.entry.date });
    }
    if (missing !== 0) pieces.push({ amount: missing, corrects: otherwise });
    const amounts = pieces.map(({ amount }) => amount);
    return splitPart(part, amounts).map(({ suppliedOn: _, ...kept }, index): VatEntry => {
      const corrects = pieces[index]?.corrects ?? otherwise;
      return {
        ...kept,
        saleId: note.id,
        livemode: note.livemode,
        date: laterOf(note.issuedOn, corrects),
        corrects,
        declaredIn: declaredIn(part, options),
      };
    });
  });
}

const grossOf = ({ taxableAmount, taxAmount }: Pick<VatSalePart, 'taxableAmount' | 'taxAmount'>) =>
  sumAmounts([taxableAmount, taxAmount]);

/** What each part was paid, and what is left of it after the refunds, after each movement. */
function sharesOf(parts: readonly VatSalePart[], movements: readonly VatMoney[]) {
  const weights = parts.map(grossOf);
  const total = sumAmounts(weights);
  const hasExactPart = (credit: VatSalePart) =>
    parts.some((part) => isSameVat(part, credit) && part.suppliedOn === credit.suppliedOn);
  let received = 0;
  let paid = parts.map(() => 0);
  let held = paid;
  const takeFrom = (amount: MinorUnits, isConcerned: (part: VatSalePart) => boolean) => {
    const only = (amounts: readonly number[]) =>
      amounts.map((value, index) =>
        parts.some((p, i) => i === index && isConcerned(p)) ? value : 0,
      );
    const candidates = [only(held), only(weights), weights];
    const from = candidates.find((amounts) => sumAmounts(amounts) !== 0) ?? weights;
    const shares = allocateAmount(amount, from);
    held = held.map((value, index) => sumAmounts([value, shares[index] ?? 0]));
  };
  return movements.map(({ date, amount, credits }) => {
    if (amount >= 0) {
      // From everything received so far: rounding each payment alone could give a cent to the wrong rate.
      received = sumAmounts([received, amount]);
      const before = paid;
      paid = allocateAmount(received, weights);
      held = held.map((value, i) => sumAmounts([value, paid[i] ?? 0, -(before[i] ?? 0)]));
    } else if (credits && sumAmounts(credits.map(grossOf)) !== 0) {
      const shares = allocateAmount(amount, credits.map(grossOf));
      credits.forEach((credit, index) => {
        takeFrom(
          shares[index] ?? 0,
          (part) =>
            isSameVat(part, credit) &&
            // The same rate can be on two services, and follow another rule on each.
            (part.suppliedOn === credit.suppliedOn || !hasExactPart(credit)),
        );
      });
    } else {
      takeFrom(amount, () => true);
    }
    return { date, amount, paid, held, isPaid: received >= total };
  });
}

/** Total of a period for one treatment, territory and rate. Amounts in cents. */
export interface VatTotal extends Omit<VatSalePart, 'suppliedOn'> {
  readonly declaredIn: VatEntry['declaredIn'];
  /** What was taken back, as a positive amount. Not deducted from the other amounts. */
  readonly correctedTaxableAmount: MinorUnits;
  readonly correctedTaxAmount: MinorUnits;
}

/** Line of the French return, form 3310-CA3-SD. */
export type FrenchReturnLine =
  'A1' | 'B5' | 'E2' | 'F8' | '08' | '09' | '9B' | '10' | '11' | 'T6' | '18' | '21';

/** What to write on a line of the French return, in whole euros. Never negative. */
export interface FrenchReturnBox {
  readonly line: FrenchReturnLine;
  /** Four-digit code printed next to the line. */
  readonly code: string;
  readonly taxableEuros: number | null;
  readonly taxEuros: number | null;
}

/** Sales to consumers of a member state at one rate, for part 2a of the One Stop Shop return. */
export interface OneStopShopSales {
  readonly memberState: string;
  readonly rate: string;
  readonly taxableAmount: MinorUnits;
  readonly taxAmount: MinorUnits;
}

/** Correction of an earlier quarter, for part 3 of the One Stop Shop return. */
export interface OneStopShopCorrection {
  readonly memberState: string;
  /** Such as `2026-Q4`. */
  readonly quarter: string;
  /** Negative when VAT is taken back. */
  readonly taxAmount: MinorUnits;
}

/** What {@link totalVatReturn} finds in a period. */
export interface VatReturn {
  /** Everything, to compare with your accounts. */
  readonly totals: readonly VatTotal[];
  /** Lines of the French return, for sales only. Lines without any amount are left out. */
  readonly frenchReturn: readonly FrenchReturnBox[];
  /** Sales at a rate that has no line of its own. Place them with your accountant. */
  readonly withoutLine: readonly VatTotal[];
  readonly oneStopShop: {
    readonly sales: readonly OneStopShopSales[];
    readonly corrections: readonly OneStopShopCorrection[];
  };
}

/** Edition of the form the lines come from. */
export const FRENCH_RETURN_FORM = '3310-CA3-SD (2026)';

const CODES: Readonly<Record<FrenchReturnLine, string>> = {
  A1: '0979',
  B5: '0036',
  E2: '0033',
  F8: '0039',
  '08': '0207',
  '09': '0105',
  '9B': '0151',
  '10': '0201',
  '11': '0100',
  T6: '1010',
  '18': '0038',
  '21': '0059',
};

/** Line of each rate, for VAT of European France and of the overseas departments. */
const RATE_LINES: Readonly<
  Record<'european' | 'overseas', Readonly<Record<string, FrenchReturnLine>>>
> = {
  european: { '20': '08', '5.5': '09', '10': '9B', '2.1': 'T6' },
  overseas: { '8.5': '10', '2.1': '11' },
};

function lineOfRate({ jurisdiction, rate }: Pick<VatTotal, 'jurisdiction' | 'rate'>) {
  const overseas = ['GP', 'MQ', 'RE'].includes(jurisdiction ?? '');
  if (!overseas && jurisdiction !== 'FR') return undefined;
  return RATE_LINES[overseas ? 'overseas' : 'european'][String(Number(rate))];
}

const quarterOf = (date: CalendarDate) =>
  `${date.slice(0, 4)}-Q${Math.ceil(Number(date.slice(5, 7)) / 3)}`;

const wholeEuros = (cents: MinorUnits) => Number(divideRoundHalfUp(BigInt(cents), 100n));

function groupBy<Item>(items: readonly Item[], keyOf: (item: Item) => string): [Item, ...Item[]][] {
  const groups = new Map<string, [Item, ...Item[]]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return [...groups.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, group]) => group);
}

const rateKey = (rate: string) => Number(rate).toFixed(2).padStart(6, '0');

/**
 * Adds up what your VAT returns must hold for a period: the lines of the French return about sales,
 * and the One Stop Shop return.
 *
 * It knows nothing about your purchases, so it gives no VAT to deduct and no amount to pay. Use a
 * month or a quarter for the French return, and a calendar quarter for the One Stop Shop.
 */
export function totalVatReturn(
  entries: readonly VatEntry[],
  period: { readonly start: CalendarDate; readonly end: CalendarDate },
): VatReturn {
  if (period.start > period.end) {
    throw new BillingFRError('INVALID_ARGUMENT', 'The period ends before it starts.');
  }
  if (new Set(entries.map(({ livemode }) => livemode)).size > 1) {
    throw new BillingFRError(
      'INVALID_ARGUMENT',
      'Sales of the live mode and of a test mode cannot be added up.',
    );
  }
  const inPeriod = entries.filter(({ date }) => date >= period.start && date <= period.end);
  const sum = (items: readonly VatEntry[], field: 'taxableAmount' | 'taxAmount', sign: 1 | -1) =>
    sumAmounts(
      items.filter((item) => isTakenBack(item) === (sign === -1)).map((item) => item[field] * sign),
    );
  // What a document corrects counts once, even when it was due on several days.
  const documents = mergeLines(inPeriod, ({ corrects }) =>
    corrects === null ? 'sale' : 'correction',
  );
  const totals = groupBy(documents, keyOfTotal).map((group): VatTotal => {
    const [{ treatment, jurisdiction, customerTerritory, rate, declaredIn: declared }] = group;
    return {
      treatment,
      jurisdiction,
      customerTerritory,
      rate,
      declaredIn: declared,
      taxableAmount: sum(group, 'taxableAmount', 1),
      taxAmount: sum(group, 'taxAmount', 1),
      correctedTaxableAmount: sum(group, 'taxableAmount', -1),
      correctedTaxAmount: sum(group, 'taxAmount', -1),
    };
  });
  const oss = mergeLines(
    inPeriod.filter((entry) => entry.declaredIn === 'union_oss'),
    ({ corrects }) => corrects ?? '',
  );
  return {
    totals,
    ...frenchReturnOf(totals),
    oneStopShop: oneStopShopOf(oss),
  };
}

const keyOfTotal = (entry: VatEntry) =>
  [
    entry.declaredIn ?? '~',
    entry.treatment,
    entry.jurisdiction ?? '',
    entry.customerTerritory,
    rateKey(entry.rate),
  ].join(' ');

/** A credited line, such as unused time, reduces the other lines of its invoice: it is no correction. */
function mergeLines(entries: readonly VatEntry[], kindOf: (entry: VatEntry) => string): VatEntry[] {
  return groupBy(entries, (entry) =>
    [entry.saleId, entry.date, kindOf(entry), keyOfTotal(entry)].join(' '),
  ).map((group) => ({
    ...group[0],
    taxableAmount: sumAmounts(group.map(({ taxableAmount }) => taxableAmount)),
    taxAmount: sumAmounts(group.map(({ taxAmount }) => taxAmount)),
  }));
}

const isTakenBack = ({ taxableAmount, taxAmount }: VatEntry) => taxableAmount + taxAmount < 0;

function frenchReturnOf(totals: readonly VatTotal[]) {
  const amounts = new Map<FrenchReturnLine, { taxable: MinorUnits; tax: MinorUnits }>();
  const add = (line: FrenchReturnLine, taxable: MinorUnits, tax: MinorUnits) => {
    const known = amounts.get(line) ?? { taxable: 0, tax: 0 };
    amounts.set(line, {
      taxable: sumAmounts([known.taxable, taxable]),
      tax: sumAmounts([known.tax, tax]),
    });
  };
  const withoutLine: VatTotal[] = [];
  for (const total of totals) {
    const { taxableAmount, taxAmount, correctedTaxableAmount, correctedTaxAmount } = total;
    if (total.declaredIn !== 'french_return') {
      // Services to customers abroad, taxed there or not, and sales of the One Stop Shop.
      add('E2', taxableAmount, 0);
      add('F8', correctedTaxableAmount, 0);
      continue;
    }
    const line = lineOfRate(total);
    if (!line) {
      withoutLine.push(total);
      continue;
    }
    add('A1', taxableAmount, 0);
    add(line, taxableAmount, taxAmount);
    if (total.customerTerritory === 'MC') add('18', 0, taxAmount);
    // Never a negative amount: what is taken back has lines of its own.
    add('B5', correctedTaxableAmount, 0);
    add('21', 0, correctedTaxAmount);
  }
  const onlyTax: readonly FrenchReturnLine[] = ['18', '21'];
  const onlyTaxable: readonly FrenchReturnLine[] = ['A1', 'B5', 'E2', 'F8'];
  const frenchReturn = (Object.keys(LINE_ORDER) as FrenchReturnLine[])
    .sort((a, b) => LINE_ORDER[a] - LINE_ORDER[b])
    .flatMap((line): FrenchReturnBox[] => {
      const { taxable, tax } = amounts.get(line) ?? { taxable: 0, tax: 0 };
      if (taxable === 0 && tax === 0) return [];
      return [
        {
          line,
          code: CODES[line],
          taxableEuros: onlyTax.includes(line) ? null : wholeEuros(taxable),
          taxEuros: onlyTaxable.includes(line) ? null : wholeEuros(tax),
        },
      ];
    });
  return { frenchReturn, withoutLine };
}

/** Order of the lines on the form. */
const LINE_ORDER: Readonly<Record<FrenchReturnLine, number>> = {
  A1: 1,
  B5: 2,
  E2: 3,
  F8: 4,
  '08': 5,
  '09': 6,
  '9B': 7,
  '10': 8,
  '11': 9,
  T6: 10,
  '18': 11,
  '21': 12,
};

function oneStopShopOf(entries: readonly VatEntry[]): VatReturn['oneStopShop'] {
  const isEarlier = ({ date, corrects }: VatEntry) =>
    corrects !== null && quarterOf(corrects) !== quarterOf(date);
  const stateOf = ({ jurisdiction }: VatEntry) => jurisdiction ?? '';
  return {
    sales: groupBy(
      entries.filter((entry) => !isEarlier(entry)),
      (entry) => `${stateOf(entry)} ${rateKey(entry.rate)}`,
    ).map((group) => ({
      memberState: stateOf(group[0]),
      rate: group[0].rate,
      taxableAmount: sumAmounts(group.map(({ taxableAmount }) => taxableAmount)),
      taxAmount: sumAmounts(group.map(({ taxAmount }) => taxAmount)),
    })),
    corrections: groupBy(
      entries.filter(isEarlier),
      (entry) => `${stateOf(entry)} ${quarterOf(entry.corrects ?? entry.date)}`,
    ).map((group) => ({
      memberState: stateOf(group[0]),
      quarter: quarterOf(group[0].corrects ?? group[0].date),
      taxAmount: sumAmounts(group.map(({ taxAmount }) => taxAmount)),
    })),
  };
}

/**
 * Turnover with consumers of the other member states, without VAT, for
 * `exceedsEuConsumerThreshold`. Add your distance sales of goods, if you have any.
 */
export function euConsumerTurnover(
  entries: readonly VatEntry[],
  period: { readonly start: CalendarDate; readonly end: CalendarDate },
): MinorUnits {
  return sumAmounts(
    entries
      .filter(
        ({ date, treatment, customerTerritory }) =>
          treatment === 'taxable' &&
          isOtherMemberState(customerTerritory) &&
          date >= period.start &&
          date <= period.end,
      )
      .map(({ taxableAmount }) => taxableAmount),
  );
}

import type { CalendarDate } from '../core/dates.ts';
import { StripeFranceError } from '../core/errors.ts';
import { type MinorUnits, sumAmounts } from '../core/money.ts';
import type { ReportedPayment } from '../invoicing/payments.ts';
import type { ReportedTransaction, ReportedVat } from './records.ts';
import type { TransactionCategory } from './rules.ts';

/** Sales of a day, as the administration expects them (flow 10.3). */
export interface DailyTransactions {
  readonly date: CalendarDate;
  readonly category: TransactionCategory;
  readonly currency: 'EUR';
  readonly vatDueOn: 'receipt' | 'debit';
  readonly count: number;
  readonly excludingVat: MinorUnits;
  readonly vat: MinorUnits;
  readonly breakdown: readonly ReportedVat[];
}

/** Payments of a day, as the administration expects them (flow 10.4). */
export interface DailyPayments {
  readonly date: CalendarDate;
  readonly currency: 'EUR';
  readonly breakdown: readonly { readonly rate: string; readonly amount: MinorUnits }[];
}

function groupBy<Item>(items: readonly Item[], keyOf: (item: Item) => string): Item[][] {
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return [...groups.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, group]) => group);
}

const byRate = <Item extends { readonly rate: string }>(items: readonly Item[]): Item[][] =>
  // `20` and `20.0` are the same rate. Padding sorts 5.5 before 20.
  groupBy(items, ({ rate }) => Number(rate).toFixed(2).padStart(6, '0'));

/** Drops repeated records. Two records with the same identifier and other amounts are an error. */
function unique<Item extends { readonly id: string; readonly livemode: boolean }>(
  records: readonly Item[],
): Item[] {
  const byId = new Map<string, Item>();
  for (const record of records) {
    const known = byId.get(record.id);
    if (known && JSON.stringify(known) !== JSON.stringify(record)) {
      throw new StripeFranceError(
        'INVALID_ARGUMENT',
        'Two records have the same identifier and a different content.',
        { details: { id: record.id }, remediation: 'Keep the right one.' },
      );
    }
    byId.set(record.id, record);
  }
  const all = [...byId.values()];
  if (new Set(all.map(({ livemode }) => livemode)).size > 1) {
    throw new StripeFranceError(
      'INVALID_ARGUMENT',
      'Records of the live mode and of a test mode cannot be added up.',
    );
  }
  return all;
}

/**
 * Adds up sales by day and category. For a platform that expects totals, and to compare what was
 * reported with your accounts.
 *
 * A correction replaces a whole period: pass every sale of the period again, not the changed ones.
 */
export function totalTransactionsByDay(
  transactions: readonly ReportedTransaction[],
): DailyTransactions[] {
  const groups = groupBy(
    unique(transactions),
    ({ date, category, vatDueOn }) => `${date} ${category} ${vatDueOn}`,
  );
  return groups.flatMap((group) => {
    const [first] = group;
    if (!first) return [];
    const { date, category, currency, vatDueOn } = first;
    return {
      date,
      category,
      currency,
      vatDueOn,
      count: group.length,
      excludingVat: sumAmounts(group.map(({ excludingVat }) => excludingVat)),
      vat: sumAmounts(group.map(({ vat }) => vat)),
      breakdown: byRate(group.flatMap(({ breakdown }) => breakdown)).map((items) => ({
        rate: items[0]?.rate ?? '',
        taxableAmount: sumAmounts(items.map(({ taxableAmount }) => taxableAmount)),
        taxAmount: sumAmounts(items.map(({ taxAmount }) => taxAmount)),
      })),
    };
  });
}

/** Adds up payments by day and VAT rate. */
export function totalPaymentsByDay(payments: readonly ReportedPayment[]): DailyPayments[] {
  return groupBy(unique(payments), ({ date }) => date).flatMap((group) => {
    const [first] = group;
    if (!first) return [];
    return {
      date: first.date,
      currency: first.currency,
      breakdown: byRate(group.flatMap(({ breakdown }) => breakdown)).map((items) => ({
        rate: items[0]?.rate ?? '',
        amount: sumAmounts(items.map(({ amount }) => amount)),
      })),
    };
  });
}

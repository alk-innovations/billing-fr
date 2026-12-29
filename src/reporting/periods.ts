import { addDays, type CalendarDate, type DateInput, toCalendarDate } from '../core/dates.ts';

/**
 * VAT regime of the seller.
 *
 * - `monthly`: réel normal, with a VAT return each month.
 * - `quarterly`: réel normal, with a VAT return each quarter.
 * - `simplified`: réel simplifié.
 * - `small_business_exemption`: franchise en base.
 */
export type VatRegime = 'monthly' | 'quarterly' | 'simplified' | 'small_business_exemption';

/** A period to report, and when the administration must have the data. */
export interface ReportingPeriod {
  readonly start: CalendarDate;
  readonly end: CalendarDate;
  /** First day of the window. */
  readonly dueFrom: CalendarDate;
  /**
   * Last day of the window. Your platform needs the data earlier: ask it how much. The texts do not
   * move this date when it falls on a weekend.
   */
  readonly dueBy: CalendarDate;
}

const iso = (year: number, month: number, day: number): CalendarDate =>
  new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);

const lastDayOfMonth = (year: number, month: number): CalendarDate => iso(year, month + 1, 0);

/**
 * Period a sale or a payment belongs to, from the date of the sale or the date the money was
 * received. The two can differ: a sale of January paid in February is in two periods.
 *
 * Sources: CGI, annex IV, art. 41 septies M and P.
 *
 * @example
 * ```ts
 * reportingPeriod({ kind: 'transactions', vatRegime: 'monthly', date: '2027-09-14' });
 * // { start: '2027-09-11', end: '2027-09-20', dueFrom: '2027-09-21', dueBy: '2027-09-30' }
 * ```
 */
export function reportingPeriod(options: {
  readonly kind: 'transactions' | 'payments';
  readonly vatRegime: VatRegime;
  readonly date: DateInput;
}): ReportingPeriod {
  const { kind, vatRegime } = options;
  const date = toCalendarDate(options.date);
  const [year = 0, month = 0, day = 0] = date.split('-').map(Number);

  if (vatRegime === 'monthly' || vatRegime === 'quarterly') {
    const isByTenDays = vatRegime === 'monthly' && kind === 'transactions';
    const firstDay = isByTenDays ? (day <= 10 ? 1 : day <= 20 ? 11 : 21) : 1;
    const end =
      isByTenDays && firstDay < 21 ? iso(year, month, firstDay + 9) : lastDayOfMonth(year, month);
    return {
      start: iso(year, month, firstDay),
      end,
      dueFrom: addDays(end, 1),
      dueBy: addDays(end, 10),
    };
  }

  // One month, or two calendar months (January and February, and so on).
  const months = vatRegime === 'simplified' ? 1 : 2;
  const firstMonth = months === 1 ? month : month - ((month + 1) % 2);
  const lastMonth = firstMonth + months - 1;
  // "Between the 25th and the 30th" says the regulation, "the end of the month" the administration.
  // The earliest is used.
  const lastDay = Number(lastDayOfMonth(year, lastMonth + 1).slice(-2));
  return {
    start: iso(year, firstMonth, 1),
    end: lastDayOfMonth(year, lastMonth),
    dueFrom: iso(year, lastMonth + 1, 25),
    dueBy: iso(year, lastMonth + 1, Math.min(30, lastDay)),
  };
}

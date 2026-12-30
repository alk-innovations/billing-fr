import { BillingFRError } from './errors.ts';

/** Calendar date in `YYYY-MM-DD` form, without time or time zone. */
export type CalendarDate = string;

/** A calendar date, or an instant converted to its calendar date in Europe/Paris. */
export type DateInput = CalendarDate | Date;

const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function invalidDate(): BillingFRError {
  return new BillingFRError('INVALID_DATE', 'Expected a valid date.', {
    remediation: 'Pass a Date, or a calendar date such as "2026-09-01".',
  });
}

/**
 * Normalizes a date to a calendar date. Instants are read in the Europe/Paris time zone, because
 * French tax dates are local dates: 23:30 UTC on 31 December is already 1 January in Paris.
 */
export function toCalendarDate(value: DateInput): CalendarDate {
  if (typeof value === 'string') {
    const match = CALENDAR_DATE.exec(value);
    const parsed = match ? new Date(`${value}T00:00:00Z`) : undefined;
    // A round trip refuses dates such as 2026-02-30, which Date would roll over.
    if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
      throw invalidDate();
    }
    return value;
  }
  if (Number.isNaN(value.getTime())) throw invalidDate();
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Paris',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(value);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year').padStart(4, '0')}-${part('month')}-${part('day')}`;
}

/** Converts a Stripe timestamp (seconds since the epoch) to a calendar date in Europe/Paris. */
export function calendarDateFromUnixSeconds(seconds: number): CalendarDate {
  return toCalendarDate(new Date(seconds * 1000));
}

/** Adds days to a calendar date. */
export function addDays(date: CalendarDate, days: number): CalendarDate {
  const value = new Date(`${toCalendarDate(date)}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** The later of two days. */
export const laterOf = (a: CalendarDate, b: CalendarDate): CalendarDate => (a > b ? a : b);

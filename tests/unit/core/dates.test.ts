import { describe, expect, it } from 'vitest';
import { addDays, calendarDateFromUnixSeconds, toCalendarDate } from '../../../src/core/dates.ts';

describe('calendar dates', () => {
  it('keeps a calendar date as is', () => {
    expect(toCalendarDate('2026-09-01')).toBe('2026-09-01');
  });

  it('reads instants in Paris, in winter and in summer', () => {
    expect(toCalendarDate(new Date('2026-12-31T22:59:59Z'))).toBe('2026-12-31');
    expect(toCalendarDate(new Date('2026-12-31T23:00:00Z'))).toBe('2027-01-01');
    expect(toCalendarDate(new Date('2026-06-30T21:59:59Z'))).toBe('2026-06-30');
    expect(toCalendarDate(new Date('2026-06-30T22:00:00Z'))).toBe('2026-07-01');
  });

  it('reads Stripe timestamps', () => {
    expect(calendarDateFromUnixSeconds(1_788_220_800)).toBe('2026-09-01');
  });

  it.each(['2026-02-30', '2026-13-01', '01/09/2026', ''])('refuses %j', (value) => {
    expect(() => toCalendarDate(value)).toThrowError(
      expect.objectContaining({ code: 'INVALID_DATE' }),
    );
  });

  it('refuses an invalid Date', () => {
    expect(() => toCalendarDate(new Date('nope'))).toThrow();
  });

  it('adds days across months and leap years', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
});

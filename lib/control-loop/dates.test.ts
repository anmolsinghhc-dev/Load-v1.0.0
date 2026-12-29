import { describe, expect, it } from 'vitest';
import {
  addLocalDays,
  endOfLocalDayUtc,
  enumerateLocalDates,
  isValidLocalDateString,
  isValidTimeZone,
  localDateDiffDays,
  localDateToUtcDate,
  toLocalDateString,
  userLocalToday,
  utcDateToLocalDateString,
} from './dates';

describe('control-loop LocalDate & timezone helpers', () => {
  it('validates IANA timezones', () => {
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('Asia/Kolkata')).toBe(true);
    expect(isValidTimeZone('America/New_York')).toBe(true);
    expect(isValidTimeZone('Europe/Paris')).toBe(true);
    expect(isValidTimeZone('')).toBe(false);
    expect(isValidTimeZone('Mars/Olympus_Mons')).toBe(false);
  });

  it('validates strict YYYY-MM-DD calendar dates', () => {
    expect(isValidLocalDateString('2026-12-29')).toBe(true);
    expect(isValidLocalDateString('2024-02-29')).toBe(true);
    expect(isValidLocalDateString('2026-02-29')).toBe(false);
    expect(isValidLocalDateString('2026-02-30')).toBe(false);
    expect(isValidLocalDateString('2026-13-01')).toBe(false);
    expect(isValidLocalDateString('2026-1-5')).toBe(false);
    expect(isValidLocalDateString('2026-12-29T00:00:00Z')).toBe(false);
  });

  it('buckets instants across UTC+5:30 (Asia/Kolkata) midnight boundary', () => {
    // 2026-12-29T18:29:59Z is 2026-12-29 23:59:59 IST
    expect(toLocalDateString(new Date('2026-12-29T18:29:59Z'), 'Asia/Kolkata')).toBe('2026-12-29');
    // 2026-12-29T18:30:00Z is 2026-12-30 00:00:00 IST
    expect(toLocalDateString(new Date('2026-12-29T18:30:00Z'), 'Asia/Kolkata')).toBe('2026-12-30');
    expect(userLocalToday('Asia/Kolkata', new Date('2026-12-29T19:00:00Z'))).toBe('2026-12-30');
    expect(userLocalToday('UTC', new Date('2026-12-29T19:00:00Z'))).toBe('2026-12-29');
  });

  it('handles DST transitions safely for day diffs and additions', () => {
    // America/New_York spring forward on 2026-03-08 (23-hour day) and fall back on 2026-11-01 (25-hour day)
    expect(toLocalDateString(new Date('2026-03-08T06:59:59Z'), 'America/New_York')).toBe('2026-03-08');
    expect(toLocalDateString(new Date('2026-03-08T07:00:00Z'), 'America/New_York')).toBe('2026-03-08');
    expect(localDateDiffDays('2026-03-07', '2026-03-09')).toBe(2);
    expect(localDateDiffDays('2026-10-31', '2026-11-02')).toBe(2);
    expect(localDateDiffDays('2026-03-09', '2026-03-07')).toBe(-2);
    expect(addLocalDays('2026-03-07', 2)).toBe('2026-03-09');
    expect(addLocalDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addLocalDays('2026-01-01', -1)).toBe('2025-12-31');
  });

  it('round-trips UTC @db.Date values and enumerates ranges', () => {
    const d = localDateToUtcDate('2026-12-29');
    expect(d.toISOString()).toBe('2026-12-29T00:00:00.000Z');
    expect(utcDateToLocalDateString(d)).toBe('2026-12-29');
    expect(enumerateLocalDates('2026-12-28', '2026-12-30')).toEqual([
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
    ]);
    expect(enumerateLocalDates('2026-12-30', '2026-12-28')).toEqual([]);
  });

  it('computes DST-safe end-of-day UTC timestamps', () => {
    // IST is UTC+5:30 -> 2026-12-29 23:59:59.999 IST = 2026-12-29T18:29:59.999Z
    expect(endOfLocalDayUtc('2026-12-29', 'Asia/Kolkata').toISOString()).toBe(
      '2026-12-29T18:29:59.999Z',
    );
    // America/New_York EDT (UTC-4) on 2026-07-04 -> 2026-07-05T03:59:59.999Z
    expect(endOfLocalDayUtc('2026-07-04', 'America/New_York').toISOString()).toBe(
      '2026-07-05T03:59:59.999Z',
    );
    // America/New_York EST (UTC-5) on 2026-11-01 (fall-back day) -> 2026-11-02T04:59:59.999Z
    expect(endOfLocalDayUtc('2026-11-01', 'America/New_York').toISOString()).toBe(
      '2026-11-02T04:59:59.999Z',
    );
  });
});

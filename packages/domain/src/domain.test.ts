import { describe, expect, it } from 'vitest';
import {
  addYears,
  afterLedgerYear,
  startOfLedgerYear,
  validLedgerPeriod,
  allocateProportionally,
  dec,
  localDate,
  parseInstant,
  roundTo,
  sum,
} from './index';

describe('decimal', () => {
  it('is exact where floats are not', () => {
    expect(dec('0.1').plus(dec('0.2')).equals(dec('0.3'))).toBe(true);
    expect(dec('123456789012345678.000000000000000001').plus('1').toFixed()).toBe(
      '123456789012345679.000000000000000001',
    );
  });

  it('allocates proportionally and always sums back to the total', () => {
    const parts = allocateProportionally(dec('100'), [dec('1'), dec('1'), dec('1')]);
    expect(sum(parts).equals(dec('100'))).toBe(true);
    expect(parts[0]!.toFixed(10)).toBe('33.3333333333');
    expect(allocateProportionally(dec('10'), [])).toEqual([]);
  });

  it('rounds only when asked, with an explicit mode', () => {
    expect(roundTo(dec('1.005'), 2, 'HALF_UP').toFixed()).toBe('1.01');
    expect(roundTo(dec('1999.9'), 0, 'DOWN').toFixed()).toBe('1999');
  });
});

describe('time', () => {
  it('requires an explicit offset', () => {
    expect(() => parseInstant('2025-01-01T00:00:00')).toThrow(/offset/);
  });

  it('resolves the local calendar date in a time zone', () => {
    expect(localDate('2025-12-31T15:30:00Z', 'Asia/Tokyo')).toEqual({
      year: 2026,
      month: 1,
      day: 1,
    });
    expect(localDate('2025-01-01T03:00:00Z', 'America/New_York')).toEqual({
      year: 2024,
      month: 12,
      day: 31,
    });
  });

  it('maps 29 February to 28 February in non-leap years', () => {
    expect(addYears({ year: 2024, month: 2, day: 29 }, 1)).toEqual({
      year: 2025,
      month: 2,
      day: 28,
    });
  });
});

describe('report-year cutoff', () => {
  it.each([
    ['Asia/Tokyo', '2025-12-31T15:00:00.000Z'],
    ['America/Los_Angeles', '2026-01-01T08:00:00.000Z'],
    ['Pacific/Kiritimati', '2025-12-31T10:00:00.000Z'],
    ['Asia/Kathmandu', '2025-12-31T18:15:00.000Z'],
    ['Pacific/Chatham', '2025-12-31T10:15:00.000Z'],
  ])('locates the first instant after 2025 in %s', (zone, expected) => {
    const limit = afterLedgerYear('2025', zone);
    expect(limit.toISOString()).toBe(expected);
    expect(startOfLedgerYear('2026', zone)).toEqual(limit);
    expect(localDate(new Date(limit.getTime() - 1).toISOString(), zone).year).toBe(2025);
    expect(localDate(expected, zone).year).toBe(2026);
  });
  it('rejects partial and reversed ranges, and includes the first allowed midnight', () => {
    const cutoff = { throughYear: '2025', timeZone: 'UTC' };
    expect(startOfLedgerYear('2009', 'Asia/Tokyo').toISOString()).toBe('2008-12-31T15:00:00.000Z');
    for (const fromYear of ['2009', '2025'])
      expect(validLedgerPeriod({ ...cutoff, fromYear })).toBe(true);
    for (const fromYear of ['', '2008', '2026', ' 2011', '2e3'])
      expect(validLedgerPeriod({ ...cutoff, fromYear })).toBe(false);
    expect(validLedgerPeriod({ fromYear: '2025' })).toBe(false);
    expect(validLedgerPeriod({ fromYear: '2025', timeZone: 'UTC' })).toBe(false);
  });
  it('requires both fields or neither and enforces reporting years', () => {
    expect(validLedgerPeriod({})).toBe(true);
    for (const throughYear of ['2008', '2101', '2025.0', ' 2025', ''])
      expect(validLedgerPeriod({ throughYear, timeZone: 'UTC' })).toBe(false);
    for (const throughYear of ['2009', '2100'])
      expect(validLedgerPeriod({ throughYear, timeZone: 'UTC' })).toBe(true);
    expect(validLedgerPeriod({ throughYear: '2025' })).toBe(false);
    expect(validLedgerPeriod({ timeZone: 'UTC' })).toBe(false);
    expect(() => afterLedgerYear('2025', undefined)).toThrow('Invalid ledger cutoff');
  });
});

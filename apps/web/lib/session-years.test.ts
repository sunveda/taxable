import { describe, expect, it, vi } from 'vitest';
import { rulePacks } from '@svdt/rule-packs';
import { getSession, taxYears } from './session';

vi.mock('server-only', () => ({}));
const { storedCookies } = vi.hoisted(() => ({
  storedCookies: new Map<string, { value: string }>(),
}));
vi.mock('next/headers', () => ({ cookies: async () => storedCookies }));

describe('workspace report years', () => {
  for (const jurisdiction of ['us', 'jp'] as const) {
    it(`lets a reviewer select every supported ${jurisdiction} year and defaults to the current one`, () => {
      const { from, to } = rulePacks[jurisdiction].supportedYears;
      const years = taxYears(jurisdiction, null, new Date('2026-07-01T00:00:00Z'));
      expect(years[0]).toBe(2026);
      expect(years).toContain(2018);
      expect([...years].sort((a, b) => a - b)).toEqual(
        Array.from({ length: to - from + 1 }, (_, i) => i + from),
      );
      expect(taxYears(jurisdiction, null, new Date('2100-01-01T00:00:00Z'))[0]).toBe(to);
    });
  }
});

it.each([
  ['us', null, '2026-01-01T04:59:59Z', 2025],
  ['us', null, '2026-01-01T05:00:00Z', 2026],
  ['us', 'America/Los_Angeles', '2026-01-01T07:59:59Z', 2025],
  ['us', 'America/Los_Angeles', '2026-01-01T08:00:00Z', 2026],
  ['jp', 'America/Los_Angeles', '2025-12-31T14:59:59Z', 2025],
  ['jp', 'America/Los_Angeles', '2025-12-31T15:00:00Z', 2026],
] as const)(
  'chooses the local report year for %s with %s at %s',
  (jurisdiction, zone, instant, year) => {
    expect(taxYears(jurisdiction, zone, new Date(instant))[0]).toBe(year);
  },
);

it('uses the saved US zone for a fresh session and honors an explicit supported year', async () => {
  storedCookies.set('svdt_jurisdiction', { value: 'us' });
  storedCookies.set('svdt_tz', { value: 'America/Los_Angeles' });
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2026-01-01T07:30:00Z'));
    expect((await getSession()).taxYear).toBe(2025);
    storedCookies.set('svdt_year', { value: '2018' });
    expect((await getSession()).taxYear).toBe(2018);
  } finally {
    storedCookies.clear();
    vi.useRealTimers();
  }
});

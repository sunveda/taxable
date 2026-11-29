import { describe, expect, it, vi } from 'vitest';
import { rulePacks } from '@svdt/rule-packs';
import { taxYears } from './session';

vi.mock('server-only', () => ({}));

describe('workspace report years', () => {
  for (const jurisdiction of ['us', 'jp'] as const) {
    it(`lets a reviewer select every supported ${jurisdiction} year and defaults to the current one`, () => {
      const { from, to } = rulePacks[jurisdiction].supportedYears;
      const years = taxYears(jurisdiction, new Date('2026-01-01T00:00:00Z'));
      expect(years[0]).toBe(2026);
      expect(years).toContain(2018);
      expect([...years].sort((a, b) => a - b)).toEqual(
        Array.from({ length: to - from + 1 }, (_, i) => i + from),
      );
      expect(taxYears(jurisdiction, new Date('2100-01-01T00:00:00Z'))[0]).toBe(to);
    });
  }
});

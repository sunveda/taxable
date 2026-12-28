import { renderToStaticMarkup } from 'react-dom/server';
import { it, expect } from 'vitest';
import type { Issue } from '../../lib/api-types';
import { prioritySummary, Uncertainty } from './priority';

function issue(min: string, max = '0', impactKnown = true): Issue {
  return {
    id: min,
    kind: 'missing_basis',
    eventIds: [],
    asset: 'BTC',
    taxYear: 2025,
    params: {},
    message: 'Review',
    impact: { min, max },
    impactKnown,
  };
}
const overview = (issues: Issue[], lang: 'en' | 'ja' = 'en') =>
  renderToStaticMarkup(
    <Uncertainty issues={issues} currency={lang === 'ja' ? 'JPY' : 'USD'} lang={lang} />,
  );

it('separates all clear, review only and wholly unknown amounts', () => {
  const unknown = issue('-88000', '10', false);
  const zero = issue('-0.00');
  expect(overview([])).toContain('Nothing left to review.');
  expect(overview([zero])).toContain('Review only');
  const html = overview([unknown, zero]);
  expect(html).toContain('Impact unknown');
  expect(html).toContain('/fixes?impact=unknown');
  expect(html).not.toContain('$');
  expect(html).not.toContain('impact=top');
  expect(overview([unknown], 'ja')).not.toContain('¥');
});

it('uses both endpoints, includes ties in engine order and keeps unknowns outside the denominator', () => {
  const first = issue('-30', '50');
  const rest = Array.from({ length: 10 }, (_, i) => ({ ...issue('-5', '5'), id: 'row' + i }));
  const issues = [first, ...rest, issue('1', '90', false), issue('0')];
  const result = prioritySummary(issues);
  expect(result).toMatchObject({
    estimated: 11,
    unknown: 1,
    total: '100',
    leading: '95',
    share: '95',
    top: issues.slice(0, 10),
  });
  const html = overview(issues);
  expect(html).toContain('$95.00 of $100.00 (95%)');
  expect(html).toContain('href="/fixes?impact=top"');
  expect(html).toContain('1 with unknown impact');
  expect(html).toContain('Estimates can overlap');
  expect(overview(issues, 'ja')).toContain('上位10件で¥95');
});

it('never rounds a partial share to the goal or to 100% and uses unrounded amounts', () => {
  const ten = Array.from({ length: 10 }, () => issue('0', '0.009'));
  expect(prioritySummary([...ten, issue('-0.005001'), issue('-0.005')]).share).toBe('89.9');
  expect(prioritySummary([...ten, issue('-0.0000001')]).share).toBe('99.9');
  expect(prioritySummary(ten).share).toBe('100');
  expect(prioritySummary([issue('0', '9007199254740993.03'), issue('0', '0.04')]).total).toBe(
    '9007199254740993.07',
  );
  expect(overview([issue('-0.0001')])).toContain('&lt;$0.01');
  expect(overview([issue('-0.99')], 'ja')).toContain('&lt;¥1');
});

it('stops on the first exact threshold and preserves order across ties', () => {
  const first = issue('-9', '3');
  const small = issue('1');
  const missing = issue('900', '0', false);
  expect(prioritySummary([first, small, missing, issue('0')], 'target')).toMatchObject({
    top: [first],
    estimated: 2,
    unknown: 1,
    share: '90',
    leading: '9',
    total: '10',
  });
  expect(prioritySummary([missing, issue('0')], 'target')).toMatchObject({ top: [], share: null });
  const ties = Array.from({ length: 12 }, (_, i) => ({ ...issue('0', '0.001'), id: String(i) }));
  expect(prioritySummary(ties, 'target')).toMatchObject({ top: ties.slice(0, 11), share: '91.6' });
});
it('keeps a tiny remainder that moves a near miss below 90 percent', () => {
  const large = issue('9' + '0'.repeat(65));
  const small = issue('1' + '0'.repeat(65));
  const dust = issue('0.00001');
  expect(prioritySummary([large, small, dust], 'target')).toMatchObject({
    top: [large, small],
    share: '99.9',
  });
  const topTen = [large, ...Array.from({ length: 9 }, () => issue('1'))];
  expect(prioritySummary([...topTen, small, issue('2')]).share).toBe('89.9');
});

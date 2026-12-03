import { expect, it } from 'vitest';
import { money } from './format';
import { t } from './i18n';

const dollars = (value: string) => money(value, 'USD');
const deposit = {
  kind: 'missing_acquisition_date',
  asset: 'BTC',
  message: 'The report counts from arrival.',
  params: { asset: 'BTC', quantity: '1.00000000000000001' },
};

it('distinguishes the unknown preview period from the report fallback', () => {
  const ja = t('ja');
  expect(ja.issue(deposit, dollars, 'preview')).toContain(
    '1.00000000000000001 BTC の入庫分の取得日が不明',
  );
  expect(ja.issue(deposit, dollars, 'preview')).toContain('保有期間は不明');
  expect(ja.issue(deposit, dollars)).toContain('入庫日から数えて');
});

it('uses the selected reporting currency for Japanese shortfall notices', () => {
  const shortfall = {
    ...deposit,
    kind: 'negative_balance',
    params: { shortfall: '0.1', asset: 'BTC' },
  };
  expect(t('ja').issue(shortfall, dollars, 'preview')).toContain('取得価額$0.00');
  expect(t('ja').issue(shortfall, (value) => money(value, 'JPY'), 'preview')).toContain(
    '取得価額¥0',
  );
});

it('handles preview responses from older APIs and preserves unknown issue messages', () => {
  const legacy = { kind: deposit.kind, asset: deposit.asset, message: deposit.message };
  expect(t('en').issue(legacy, dollars, 'preview')).toContain('holding period is unknown');
  expect(t('ja').issue(legacy, dollars, 'preview')).toContain('保有期間は不明');
  for (const lang of ['ja', 'en'] as const)
    expect(t(lang).issue({ ...legacy, kind: 'future_issue' }, dollars, 'preview')).toBe(
      legacy.message,
    );
});

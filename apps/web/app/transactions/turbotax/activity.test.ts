import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { ledgerSelectionFormat } from '@svdt/importers';
import { previewActivity } from './activity';
import Activity from './page';

const { exportLedger } = vi.hoisted(() => ({ exportLedger: vi.fn() }));
vi.mock('../../../lib/backend', () => ({ getBackend: () => ({ exportLedger, mode: 'demo' }) }));
vi.mock('../../../lib/session', () => ({
  getSession: async () => ({ userId: 'signed-in', lang: 'ja' }),
}));

const account = 'A & B';
const usd = { asset: 'fiat:USD', quantity: '9007199254740993.99999999' };
const fee = { asset: 'fiat:USD', quantity: '0.00000001' };
const btc = { asset: 'BTC', quantity: '00.0100000000' };
const buy = { kind: 'trade', sent: usd, received: btc, fee };
const timestamp = '2026-01-01T00:30:00.000+09:00';
function selection(...events: object[]) {
  return {
    format: ledgerSelectionFormat,
    filters: { account },
    events: events.map((event, i) => ({
      id: 'row&' + i,
      accountName: account,
      importId: 'private',
      importerId: 'source',
      event: { id: '=123', accountId: 'wallet', timestamp, sourceRef: '=secret', ...event },
    })),
  };
}
const preview = (...events: object[]) => previewActivity(selection(...events), account)!;
it('writes the 13-column template with exact UTC, USD and fee arithmetic and no metadata', () => {
  const csv = preview(
    buy,
    { ...buy, sent: btc, received: usd },
    { ...buy, sent: { asset: 'ETH', quantity: '1' }, fee: btc },
  ).csv;
  expect(csv).toBe(
    [
      'Date,Type,Sent Asset,Sent Amount,Received Asset,Received Amount,Fee Asset,Fee Amount,Market Value Currency,Market Value,Description,Transaction Hash,Transaction ID',
      '2025-12-31 15:30:00,Buy,USD,9007199254740993.99999999,BTC,0.01,USD,0.00000001,USD,9007199254740994,,,',
      '2025-12-31 15:30:00,Sale,BTC,0.01,USD,9007199254740993.99999999,USD,0.00000001,USD,9007199254740993.99999998,,,',
      '2025-12-31 15:30:00,Convert,ETH,1,BTC,0.01,BTC,0.01,,,,,',
      '',
    ].join('\r\n'),
  );
});
it('keeps one-sided amounts on their original side', () => {
  const file = preview(
    { kind: 'external_deposit', received: btc },
    { kind: 'external_withdrawal', sent: btc },
    { kind: 'fee', fee },
    ...['staking', 'airdrop', 'mining', 'other'].map((incomeType) => ({
      kind: 'income',
      incomeType,
      received: btc,
    })),
  );
  expect(file.sample).toHaveLength(5);
  expect(
    file.csv
      ?.trim()
      .split('\r\n')
      .slice(1)
      .map((line) => line.split(',').slice(1, 6).join(',')),
  ).toEqual([
    'Deposit,,,BTC,0.01',
    'Withdrawal,BTC,0.01,,',
    'Expense,USD,0.00000001,,',
    'Staking,,,BTC,0.01',
    'Airdrop,,,BTC,0.01',
    'Mining,,,BTC,0.01',
    'Income,,,BTC,0.01',
  ]);
});
it.each([
  ...['0', '-5', '0.000000001', '1e-4', '+2', '1,3', '1\r\n'].map((quantity) => ({
    ...buy,
    fee: { ...fee, quantity },
  })),
  ...['=1', 'BTC,USD', 'eth', 'fiat:JPY', 'USD', 'BTC\n', 'eip155:1/erc20:x'].map((asset) => ({
    ...buy,
    received: { ...btc, asset },
  })),
  ...['2025-02-29T00:00:00Z', '2025-01-01T00:00:00.0000001Z', '2025-01-01T00:00:00'].map(
    (timestamp) => ({ ...buy, timestamp }),
  ),
  { ...buy, accountId: 'second wallet' },
  { kind: 'transfer' },
  { kind: 'income', incomeType: 'interest', received: btc },
  { ...buy, sent: btc, received: fee },
  { ...buy, received: usd },
])('withholds all rows for an unsupported or lossy event %j', (bad) => {
  const result = preview(buy, bad);
  expect(result.csv).toBeNull();
  expect(result.issues.map((x) => x.id)).toEqual(['row&1']);
});
it('rejects partial account selections, wrong sources and duplicate rows', () => {
  const ok = selection(buy);
  for (const data of [
    null,
    {},
    { ...ok, format: 'archive' },
    { ...ok, filters: { account, kind: 'trade' } },
    {
      ...ok,
      events: selection({ ...buy }).events.map((e) => ({ ...e, accountName: 'elsewhere' })),
    },
    { ...ok, events: [...ok.events, ...ok.events] },
  ]) {
    expect(previewActivity(data, account)).toBeNull();
  }
  expect(preview().csv).toBeNull();
});
const render = async (params: Record<string, string | string[]> = { account }) =>
  renderToStaticMarkup(await Activity({ searchParams: Promise.resolve(params) }));
it('rejects ambiguous preview URLs before requesting any account', async () => {
  exportLedger.mockClear();
  for (const p of [
    {},
    { account: [account, 'another'] },
    { account, kind: 'trade' },
    { account: ' ' },
  ])
    await expect(render(p)).rejects.toThrow();
  expect(exportLedger).not.toHaveBeenCalled();
});
it('requests the entire selected account for the current user and links blocked rows in Japanese', async () => {
  exportLedger.mockResolvedValueOnce(Response.json(selection(buy)));
  const html = await render();
  expect(exportLedger).toHaveBeenCalledWith('signed-in', 'json', { account });
  expect(html).toContain('取引履歴 CSV をダウンロード');
  expect(html).not.toContain('secret');
  exportLedger.mockResolvedValueOnce(
    Response.json(selection(...Array(101).fill(buy), { kind: 'transfer' })),
  );
  const warning = await render();
  expect(warning).toContain('eventId=row%26101');
  expect(warning).not.toContain('ダウンロード');
  exportLedger.mockResolvedValueOnce(new Response('not JSON'));
  expect(await render()).toContain('確認できませんでした');
});

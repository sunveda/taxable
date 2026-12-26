import OpeningDetail from '../[id]/page';
import { hash } from 'node:crypto';
import { canonicalJson } from '@svdt/tax-engine/report-provenance';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import type { OpeningDeclaration } from '../../../lib/opening-balances';
import type { Issue } from '../../../lib/api-types';
import { IssueList } from '../../issues';
import { saveOpeningLot } from '../actions';
import OpeningLot from './page';

const mocks = vi.hoisted(() => ({
  calculation: vi.fn(),
  getOpening: vi.fn(),
  saveOpening: vi.fn(),
  mode: 'api',
  readOnly: false,
}));
vi.mock('../../../lib/data', () => ({ getCalculation: mocks.calculation }));
vi.mock('../../../lib/backend', () => ({ getBackend: () => mocks }));
vi.mock('../../../lib/session', () => ({ getSession: async () => session }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('../../actions', () => ({ addOverride: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({}),
  notFound: () => {
    throw new Error('404');
  },
}));

const digest = (obj: unknown) => hash('sha256', canonicalJson(obj));
const report = 'a'.repeat(64);
const session = {
  userId: 'user',
  openingIds: { USD: null as string | null },
  lang: 'en',
  jurisdiction: 'us',
  taxYear: 2025,
};
const accountId = '東京 & Cold +#?';
const issue: Issue = {
  id: 'internal-id',
  asset: 'DOT',
  kind: 'negative_balance',
  message: 'Check history',
  eventIds: ['event'],
  taxYear: 2025,
  impact: { min: '0', max: '0' },
  impactKnown: false,
  params: { asset: 'DOT', shortfall: '9.99', accountId, reason: 'account_basis_shortfall' },
};
const asOf = '2025-01-01T10:00:00.000Z';
const acquiredAt = '2024-12-31T10:00:00.000Z';
const lot = { quantity: '0.000000000000000001', costBasis: '123.45', acquiredAt };
const positions = [
  { accountId: 'another', asset: 'SOL', lots: [lot], asOf },
  {
    accountId,
    asset: 'DOT',
    asOf,
    lots: [
      { ...lot, costBasis: '0' },
      { ...lot, costBasis: '1' },
    ],
  },
];
const base = { currency: 'USD', positions };
const balance = { ...base, positionCount: 2, id: digest(base) };
const input = () => {
  const fields = new FormData();
  for (const [k, v] of Object.entries({
    report,
    rank: '2',
    acquired: '2024-12-31T19:00:00+09:00',
    quantity: lot.quantity,
    basis: '123.450',
  }))
    fields.set(k, v);
  return fields;
};
const page = async (query: Record<string, string | string[]> = { report, rank: '2' }) =>
  renderToStaticMarkup(await OpeningLot({ searchParams: Promise.resolve(query) }));
function prepare(id: string | null = balance.id, warning = issue) {
  session.openingIds.USD = id;
  const calc = {
    taxYear: 2025,
    reportingCurrency: 'USD',
    issues: [{ ...issue, kind: 'missing_price' }, warning],
    provenance: { reportId: report, inputs: { openingPositions: id ?? digest([]) } },
  };
  mocks.calculation.mockResolvedValue({ session, calc, error: null });
  return calc;
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.mode = 'api';
  mocks.readOnly = false;
  session.lang = 'en';
  prepare();
  mocks.getOpening.mockResolvedValue(balance);
});

it('links the original warning rank even in a filtered queue and never links unrelated or read-only issues', () => {
  const full = prepare();
  const render = (row: Issue, readOnly = false) =>
    renderToStaticMarkup(
      createElement(IssueList, {
        issues: [row],
        transferMatches: [],
        currency: 'USD',
        timeZone: 'UTC',
        lang: 'en',
        readOnly,
        openingReport: { issues: [full.issues[0]!, row], reportId: report },
      }),
    );
  const href = '/opening-balances/lot?report=' + report + '&amp;rank=2';
  expect(render(issue)).toContain(href);
  expect(render(issue, true)).not.toContain(href);
  for (const params of [
    {},
    { accountId, reason: 'disposal_source_balance' },
    { ...issue.params, accountId: '  renamed ' },
  ]) {
    expect(render({ ...issue, params })).not.toContain(href);
  }
});

it('shows the immutable wallet and existing opening with no inferred quantity, basis or dates', async () => {
  const html = await page();
  expect(html).toContain('東京 &amp; Cold +#?');
  expect(html).toContain(asOf);
  expect(html).toContain(balance.id);
  expect(html).toContain('9.99');
  expect(html).not.toMatch(/name="(asOf|account|asset|currency)"/);
  expect(html).not.toContain('value="9.99"');
  expect(mocks.saveOpening).not.toHaveBeenCalled();
  session.lang = 'ja';
  expect(await page()).toContain('期首ロットを追加');
});

it('retains every position and tie order, verifies the returned ID and opens the added lot', async () => {
  const result = {
    currency: 'USD',
    positions: [positions[0], { ...positions[1], lots: [...positions[1]!.lots, lot] }],
  };
  mocks.saveOpening.mockResolvedValue({ id: digest(result), currency: 'USD', positionCount: 2 });
  const fields = input();
  for (const k of ['account', 'asset', 'currency', 'asOf', 'id']) fields.set(k, 'forged');
  expect(await saveOpeningLot(fields)).toEqual({
    href: '/opening-balances/' + digest(result) + '?lot=4#lot-4',
  });
  const [user, bytes] = mocks.saveOpening.mock.calls[0]!;
  expect(user).toBe('user');
  const saved = JSON.parse(new TextDecoder().decode(bytes)) as OpeningDeclaration;
  expect(saved.positions[0]).toEqual(positions[0]);
  expect(saved.positions[1]!.lots.slice(0, 2)).toEqual(positions[1]!.lots);
  expect(saved.positions[1]!.asOf).toBe(asOf);
  expect(saved.positions[1]!.lots[2]!.quantity).toBe(lot.quantity);
  expect(balance.positions[1]!.lots).toHaveLength(2);
  expect(session.openingIds.USD).toBe(balance.id);
});

it('requires an opening instant for the first declaration and verifies the saved version', async () => {
  prepare(null);
  expect(await page()).toContain('name="asOf"');
  const fields = input();
  expect(await saveOpeningLot(fields)).toHaveProperty('error');
  expect(mocks.saveOpening).not.toHaveBeenCalled();
  fields.set('asOf', asOf);
  const id = digest({
    currency: 'USD',
    positions: [{ accountId, asset: 'DOT', asOf, lots: [lot] }],
  });
  mocks.saveOpening.mockResolvedValue({ currency: 'USD', positionCount: 1, id: report });
  expect(await saveOpeningLot(fields)).toHaveProperty('error');
  mocks.saveOpening.mockResolvedValue({ currency: 'USD', positionCount: 1, id });
  expect(await saveOpeningLot(fields)).toEqual({
    href: '/opening-balances/' + id + '?lot=1#lot-1',
  });
  expect(mocks.getOpening).not.toHaveBeenCalled();
  expect(session.openingIds.USD).toBeNull();
});

it('keeps every lot beyond a page and navigates directly to the newly added one', async () => {
  const first = { ...positions[0]!, lots: Array.from({ length: 100 }, () => lot) };
  const declaration = { currency: 'USD', positions: [first] };
  const id = digest(declaration);
  prepare(id);
  mocks.getOpening.mockResolvedValue({ ...declaration, id, positionCount: 1 });
  const next = digest({
    currency: 'USD',
    positions: [first, { accountId, asset: 'DOT', asOf, lots: [lot] }],
  });
  mocks.saveOpening.mockResolvedValue({ currency: 'USD', positionCount: 2, id: next });
  const fields = input();
  fields.set('asOf', asOf);
  expect(await saveOpeningLot(fields)).toEqual({
    href: '/opening-balances/' + next + '?lot=101#lot-101',
  });
});

it('does not save stale, ambiguous or unverified selections', async () => {
  for (const rank of ['0', '-1', '3', '02', '1']) {
    const fields = input();
    fields.set('rank', rank);
    expect(await saveOpeningLot(fields)).toHaveProperty('error');
  }
  const repeated = input();
  repeated.append('rank', '2');
  expect(await saveOpeningLot(repeated)).toHaveProperty('error');
  const changed = input();
  changed.set('report', 'b'.repeat(64));
  expect(await saveOpeningLot(changed)).toHaveProperty('error');
  const calc = prepare();
  calc.provenance.inputs.openingPositions = digest([]);
  expect(await saveOpeningLot(input())).toHaveProperty('error');
  prepare();
  mocks.getOpening.mockResolvedValue({
    ...balance,
    positions: positions.slice(1),
    positionCount: 1,
  });
  expect(await saveOpeningLot(input())).toHaveProperty('error');
  expect(await page()).not.toContain('name="quantity"');
  mocks.mode = 'demo';
  expect(await saveOpeningLot(input())).toHaveProperty('error');
  expect(mocks.saveOpening).not.toHaveBeenCalled();
});

it('shows the exact selected lot and its page with no ambiguous fallback', async () => {
  const selected = async (query: { page?: string; lot?: string | string[] }) =>
    renderToStaticMarkup(
      await OpeningDetail({
        params: Promise.resolve({ id: balance.id }),
        searchParams: Promise.resolve(query),
      }),
    );
  const html = await selected({ lot: '3' });
  expect(html).toContain('id="lot-3"');
  expect(html).toContain('Selected lot · 3');
  expect(html).toContain('aria-current="true"');
  expect(html).toContain('<bdi>1</bdi>');
  expect(await selected({})).not.toContain('aria-current');
  for (const lot of [['1', '2'], '4', '1.5', '03', '0', '-1'])
    await expect(selected({ lot })).rejects.toThrow('404');
  await expect(selected({ lot: '1', page: '2' })).rejects.toThrow('404');
});

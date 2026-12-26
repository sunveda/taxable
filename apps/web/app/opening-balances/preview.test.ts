import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { type Calculation } from '../../lib/api-types';
import type { Session } from '../../lib/session';
import { openingDigest } from '../../lib/opening-lot';
import { previewOpeningChange } from '../../lib/opening-preview';
import { confirmOpeningChange } from './actions';
import OpeningPreview from './[id]/preview/page';

const mocks = vi.hoisted(() => ({
  mode: 'api',
  readOnly: false,
  calculate: vi.fn(),
  set: vi.fn(),
  delete: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('../../lib/backend', () => ({ getBackend: () => mocks }));
vi.mock('../../lib/session', () => ({
  getSession: async () => session,
  openingCookie: (user: string, currency: string) => user + currency,
}));
vi.mock('next/headers', () => ({ cookies: async () => mocks }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({}),
  notFound: () => {
    throw new Error('404');
  },
}));

const base: Calculation = JSON.parse(
  readFileSync(
    new URL('../../../api/test/fixtures/us-2025-calculation.json', import.meta.url),
    'utf8',
  ),
);
const id = 'b'.repeat(64);
const other = 'a'.repeat(64);
const empty = openingDigest([]);
let session: Session;
function report(opening: string, modify: (calc: Calculation) => void = () => {}) {
  const value = structuredClone(base);
  value.provenance!.inputs.openingPositions = opening;
  modify(value);
  const { provenance, ...payload } = value;
  const { format, inputs } = provenance!;
  const manifest = { format, inputs, outputHash: openingDigest(payload) };
  return { ...payload, provenance: { ...manifest, reportId: openingDigest(manifest) } };
}
const load = (mode: string | string[] = 'apply') =>
  OpeningPreview({ params: Promise.resolve({ id }), searchParams: Promise.resolve({ mode }) });
const render = async (mode = 'apply') => renderToStaticMarkup(await load(mode));
beforeEach(() => {
  vi.resetAllMocks();
  mocks.mode = 'api';
  mocks.readOnly = false;
  session = {
    userId: 'user',
    lang: 'en',
    jurisdiction: 'us',
    method: 'FIFO',
    taxYear: 2025,
    timeZone: null,
    priceId: null,
    openingIds: { USD: null, JPY: other },
  };
  mocks.calculate.mockImplementation(async (_user: string, req: { openingBalanceId?: string }) =>
    report(req.openingBalanceId ?? empty),
  );
});

it('previews only the requested opening input, including prices and the current user time zone on both calls', async () => {
  session.priceId = 'd'.repeat(64);
  session.timeZone = 'Asia/Tokyo';
  session.openingIds.USD = other;
  const priced = (opening: string) =>
    report(opening, (c) => {
      c.provenance!.inputs.prices = session.priceId!;
    });
  mocks.calculate.mockResolvedValueOnce(priced(other)).mockResolvedValueOnce(priced(id));
  const preview = await previewOpeningChange(id, 'apply');
  expect(preview?.proposed).toBe(id);
  const params = {
    jurisdiction: 'us',
    taxYear: 2025,
    methods: { default: 'FIFO' },
    priceSnapshotId: session.priceId,
    timeZone: 'Asia/Tokyo',
  };
  expect(mocks.calculate.mock.calls).toEqual([
    ['user', { ...params, openingBalanceId: other }],
    ['user', { ...params, openingBalanceId: id }],
  ]);
  expect(session.openingIds).toEqual({ USD: other, JPY: other });
  expect(mocks.set).not.toHaveBeenCalled();
  expect(mocks.delete).not.toHaveBeenCalled();
});

it('shows Form 8949 lines separately from exact gains and reports both newly seen and disappearing warning types', async () => {
  const make = (opening: string, kind: string) =>
    report(opening, (c) => {
      if (c.summary.model !== 'us_capital_gains') throw new Error();
      c.summary.shortTerm.gain = '40';
      c.summary.form8949Totals.partI.gain = opening === id ? '39.99' : '69.99';
      c.issues[0]!.kind = kind;
    });
  mocks.calculate
    .mockResolvedValueOnce(make(empty, 'negative_balance'))
    .mockResolvedValueOnce(make(id, 'opening_position_order'));
  const html = await render();
  expect(html).toContain('$39.99');
  expect(html).toContain('−$30.00');
  expect(html).toContain('Before rounding');
  expect(html).toContain('<dd>40</dd>');
  expect(html).toContain('Insufficient balance');
  expect(html).toContain('Late opening balance');
  expect(html).toContain('Review the remaining items');
  expect(html).toContain('<dd>+1</dd>');
  expect(html).toContain('<dd>−1</dd>');
});

it('renders whole yen reported figures and a high-precision change for a Japanese declaration', async () => {
  session = { ...session, lang: 'ja', jurisdiction: 'jp', method: 'TOTAL_AVERAGE' };
  const jp = (opening: string, value: string, reported: string) =>
    report(opening, (c) => {
      c.rulePack.id = 'jp';
      c.reportingCurrency = 'JPY';
      Object.assign(c, {
        summary: {
          model: 'jp_miscellaneous_income',
          miscellaneousIncome: value,
          reported: { revenue: '200', necessaryExpenses: '10', miscellaneousIncome: reported },
        },
      });
    });
  mocks.calculate
    .mockResolvedValueOnce(jp(other, '190.000000000000000001', '190'))
    .mockResolvedValueOnce(jp(id, '189.999999999999999999', '189'));
  const html = await render();
  expect(html).toContain('期首残高の試算');
  expect(html).toContain('−¥1');
  expect(html).toContain('−0.000000000000000002');
  expect(html).toContain('opening-wide');
  expect(html).not.toContain('¥189.00');
});

it.each([
  'ledger',
  'overrides',
  'prices',
  'settings',
  'brokerEvidence',
  'openingPositions',
] as const)('withholds the comparison when %s drifts', async (key) => {
  mocks.calculate.mockResolvedValueOnce(report(empty)).mockResolvedValueOnce(
    report(id, (c) => {
      c.provenance!.inputs[key] = other;
    }),
  );
  expect(await render()).not.toContain('<form');
});

it('rejects altered output, missing provenance and wrong-year results', async () => {
  const altered = report(id);
  altered.issues = [];
  for (const bad of [
    altered,
    { ...report(id), provenance: undefined },
    report(id, (c) => {
      c.taxYear++;
    }),
    report(id, (c) => {
      c.reportingCurrency = 'JPY';
    }),
  ]) {
    mocks.calculate.mockResolvedValueOnce(report(empty)).mockResolvedValueOnce(bad);
    expect(await render()).not.toContain('<form');
  }
});

it('never silently switches between apply and clear and never operates in demo or read-only mode', async () => {
  await expect(load(['apply', 'clear'])).rejects.toThrow('404');
  expect(await previewOpeningChange(id, 'clear')).toBeNull();
  session.openingIds.USD = id;
  expect(await previewOpeningChange(id, 'apply')).toBeNull();
  mocks.calculate.mockClear();
  mocks.mode = 'demo';
  expect(await previewOpeningChange(id, 'clear')).toBeNull();
  mocks.mode = 'api';
  mocks.readOnly = true;
  expect(await previewOpeningChange(id, 'clear')).toBeNull();
  expect(mocks.calculate).not.toHaveBeenCalled();
});

it('rechecks both report IDs on confirmation before writing the currency-specific selection', async () => {
  const { beforeId, afterId } = (await previewOpeningChange(id, 'apply'))!;
  for (const [before, after] of [
    [other, afterId],
    [beforeId, other],
  ] as const) {
    expect(await confirmOpeningChange(id, 'apply', before, after)).toHaveProperty('error');
  }
  session.openingIds.USD = other;
  expect(await confirmOpeningChange(id, 'apply', beforeId, afterId)).toHaveProperty('error');
  expect(mocks.set).not.toHaveBeenCalled();
  session.openingIds.USD = null;
  expect(await confirmOpeningChange(id, 'apply', beforeId, afterId)).toEqual({
    href: '/opening-balances',
  });
  expect(mocks.set).toHaveBeenCalledExactlyOnceWith(
    'userUSD',
    id,
    expect.objectContaining({ httpOnly: true, sameSite: 'lax' }),
  );
  session.openingIds.USD = id;
  expect(await confirmOpeningChange(id, 'clear', afterId, beforeId)).toEqual({
    href: '/opening-balances',
  });
  expect(mocks.delete).toHaveBeenCalledExactlyOnceWith('userUSD');
});

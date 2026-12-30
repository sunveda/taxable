import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { type Calculation } from '../../lib/api-types';
import { t } from '../../lib/i18n';
import type { Session } from '../../lib/session';
import { openingDigest } from '../../lib/opening-lot';
import { previewSnapshot } from '../../lib/snapshot-preview';
import { confirmOpeningChange } from '../opening-balances/actions';
import OpeningPreview from '../opening-balances/[id]/preview/page';
import PricePreview from '../price-snapshots/[id]/preview/page';
import { confirmPriceChange, selectPrices } from '../price-snapshots/actions';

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
  priceCookie: (user: string) => 'prices-' + user,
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
  const preview = await previewSnapshot('opening', id, 'apply');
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
          taxableMiscellaneousIncome: value,
          reported: {
            revenue: '200',
            necessaryExpenses: reported === '190' ? '10' : '11',
            miscellaneousIncome: reported,
            taxableMiscellaneousIncome: reported,
          },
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
  expect(await previewSnapshot('opening', id, 'clear')).toBeNull();
  session.openingIds.USD = id;
  expect(await previewSnapshot('opening', id, 'apply')).toBeNull();
  mocks.calculate.mockClear();
  mocks.mode = 'demo';
  expect(await previewSnapshot('opening', id, 'clear')).toBeNull();
  mocks.mode = 'api';
  mocks.readOnly = true;
  expect(await previewSnapshot('opening', id, 'clear')).toBeNull();
  expect(mocks.calculate).not.toHaveBeenCalled();
});

it('rechecks both report IDs on confirmation before writing the currency-specific selection', async () => {
  const { beforeId, afterId } = (await previewSnapshot('opening', id, 'apply'))!;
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

function withIssues(opening: string, events: string[]) {
  return report(opening, (c) => {
    const sample = c.issues[0]!;
    c.issues = events.map((event) => ({ ...sample, id: 'warning:' + event, eventIds: [event] }));
  });
}
const pageOfIssues = async (query: Record<string, string | string[]>) =>
  renderToStaticMarkup(
    await OpeningPreview({
      params: Promise.resolve({ id }),
      searchParams: Promise.resolve({ mode: 'apply', ...query }),
    }),
  );
it('shows a swap even with unchanged category counts and keeps both sides read-only', async () => {
  mocks.calculate
    .mockResolvedValueOnce(withIssues(empty, ['same', 'old #&']))
    .mockResolvedValueOnce(withIssues(id, ['new/+', 'same']));
  const html = await render();
  expect(html).toContain('Only in current · 1');
  expect(html).toContain('Only in preview · 1');
  expect(html).toContain('eventId=old+%23%26');
  expect(html).toContain('eventId=new%2F%2B');
  expect(html).not.toContain('eventId=same');
  expect(html.match(/<form\b/g)).toHaveLength(1);
  expect(html).not.toContain('/opening-balances/lot');
  expect(mocks.calculate).toHaveBeenCalledTimes(2);
});
it('ignores rank and object key order when comparing warning records', async () => {
  const proposed = report(id, (c) => {
    c.issues = withIssues(id, ['second', 'first']).issues.map((v) => ({
      ...v,
      impact: { min: '0', max: '0' },
    }));
  });
  mocks.calculate
    .mockResolvedValueOnce(withIssues(empty, ['first', 'second']))
    .mockResolvedValueOnce(proposed);
  const html = await render();
  expect(html).toContain('The warning records are unchanged.');
  expect(html).not.toContain('id="warning-changes"');
});
it.each(['impact', 'params', 'suggestion'] as const)(
  'exposes an altered %s on both sides even if the warning ID stays fixed',
  async (key) => {
    const updated = report(id, (c) => {
      const item = c.issues[0]!;
      if (key === 'impact') item.impact.min = '-0.0000000000000001';
      if (key === 'params') item.params['quantity'] = '0.05';
      if (key === 'suggestion') delete item.suggestedResolution;
    });
    mocks.calculate.mockResolvedValueOnce(report(empty)).mockResolvedValueOnce(updated);
    const html = await render();
    expect(html).toContain('Only in current · 1');
    expect(html).toContain('Only in preview · 1');
    expect(html).toContain('Warning records (JSON)');
    if (key === 'impact') expect(html).toContain('-0.0000000000000001');
  },
);
it('pages the two ranked lists independently using both verified report IDs', async () => {
  const events = Array.from({ length: 12 }, (_, i) => 'item-' + i);
  const before = withIssues(empty, ['separate']);
  const after = withIssues(id, events);
  const arrange = () => mocks.calculate.mockResolvedValueOnce(before).mockResolvedValueOnce(after);
  arrange();
  const first = await render();
  expect(first).toContain('eventId=separate');
  expect(first).toContain('eventId=item-9');
  expect(first).not.toContain('eventId=item-10');
  const from = before.provenance.reportId,
    to = after.provenance.reportId;
  expect(first).toContain('issuePage=2&amp;from=' + from + '&amp;to=' + to + '#warning-changes');
  arrange();
  const second = await pageOfIssues({ issuePage: '2', from, to });
  expect(second).toContain('eventId=item-10');
  expect(second).toContain('eventId=item-11');
  expect(second).not.toContain('eventId=item-9');
  expect(second).not.toContain('eventId=separate');
  expect(second).toContain('Only in preview · 11–12 / 12');
  expect(second).toContain('Previous issues');
  expect(second).not.toContain('Next issues');
  expect(second).toContain('open=""');
});
it.each([
  { from: other },
  { to: other },
  { from: [other] },
  { issuePage: '2' },
  { issuePage: '0' },
  { issuePage: '1.5' },
  { issuePage: ['1', '2'] },
  { issuePage: '99999999999999999999' },
])('withholds warnings and confirmation for incomplete or invalid pins %j', async (query) => {
  const html = await pageOfIssues(query);
  expect(html).not.toContain('<form');
  expect(html).toContain('role="alert"');
});
it('withholds a stale page and offers a fresh comparison even when the warning count stays fixed', async () => {
  const old = withIssues(empty, ['old']);
  const proposal = withIssues(id, ['new']);
  mocks.calculate
    .mockResolvedValueOnce(withIssues(empty, ['different']))
    .mockResolvedValueOnce(proposal);
  const html = await pageOfIssues({
    issuePage: '1',
    from: old.provenance.reportId,
    to: proposal.provenance.reportId,
  });
  expect(html).not.toContain('eventId=different');
  expect(html).not.toContain('<form');
  expect(html).toContain('href="/opening-balances/' + id + '/preview?mode=apply"');
});

it('refuses nonexistent pages and pages without a valid number even with correct pins', async () => {
  const current = withIssues(empty, ['one']);
  const proposed = withIssues(id, ['two']);
  const pins = { from: current.provenance.reportId, to: proposed.provenance.reportId };
  for (const issuePage of [
    '0',
    '2',
    '1.0',
    ' 1',
    '01',
    '1e0',
    ['1'],
    '99999999999999999999',
    undefined,
  ]) {
    mocks.calculate.mockResolvedValueOnce(current).mockResolvedValueOnce(proposed);
    const html = await pageOfIssues(issuePage === undefined ? pins : { ...pins, issuePage });
    expect(html).toContain('role="alert"');
    expect(html).not.toContain('<form');
    expect(html).not.toContain('eventId=one');
  }
});
it('shows the original transfer rows in Japanese when clearing and keeps raw values escaped', async () => {
  session.lang = 'ja';
  session.openingIds.USD = id;
  const cleared = report(empty, (c) => {
    c.issues = withIssues(empty, ['transfer']).issues;
    c.issues[0]!.kind = 'negative_balance';
    c.issues[0]!.params = {
      asset: 'BTC',
      shortfall: '1',
      accountId: '<script>unexpected()</script>',
    };
    c.transferMatches = [
      {
        transferId: 'transfer',
        withdrawalId: 'sender',
        depositId: 'recipient',
      } as Calculation['transferMatches'][number],
    ];
  });
  mocks.calculate.mockResolvedValueOnce(withIssues(id, [])).mockResolvedValueOnce(cleared);
  const html = await render('clear');
  expect(html).toContain('試算のみ · 1');
  expect(html).toContain('eventId=sender');
  expect(html).toContain('eventId=recipient');
  expect(html).not.toContain('eventId=transfer');
  expect(html).not.toContain('<script>unexpected()');
  expect(html).not.toContain('/opening-balances/lot');
  expect(html).not.toContain('href="/import"');
  expect(html).not.toContain('name="eventId"');
});

function priceReport(prices: string, modify: (calc: Calculation) => void = () => {}) {
  return report(session.openingIds.USD ?? empty, (c) => {
    c.provenance!.inputs.prices = prices;
    modify(c);
  });
}

const pricePage = async (query: Record<string, string | string[]> = {}) =>
  renderToStaticMarkup(
    await PricePreview({
      params: Promise.resolve({ id }),
      searchParams: Promise.resolve({ mode: 'apply', ...query }),
    }),
  );

it.each(['en', 'ja'] as const)(
  'separates signed and taxable changes across zero in both %s previews',
  async (lang) => {
    session = { ...session, lang, jurisdiction: 'jp', method: 'TOTAL_AVERAGE' };
    const labels = t(lang).report.yenPrint;
    function metrics(html: string, label: string) {
      return html
        .split('<h3>' + label + '</h3>')
        .slice(1)
        .map((block) =>
          Array.from(block.split('</dl>')[0]!.matchAll(/<dd>([^<]*)<\/dd>/g), (m) => m[1]),
        );
    }
    const jp = (opening: string, prices: string, loss: boolean) =>
      report(opening, (c) => {
        c.rulePack.id = 'jp';
        c.reportingCurrency = 'JPY';
        c.provenance!.inputs.prices = prices;
        Object.assign(c, {
          summary: {
            model: 'jp_miscellaneous_income',
            miscellaneousIncome: loss ? '-1500.25' : '499.75',
            taxableMiscellaneousIncome: loss ? '0' : '499.75',
            reported: {
              revenue: '2500',
              necessaryExpenses: loss ? '4000' : '2000',
              miscellaneousIncome: loss ? '-1500' : '500',
              taxableMiscellaneousIncome: loss ? '0' : '500',
            },
          },
        });
      });
    mocks.calculate
      .mockResolvedValueOnce(jp(other, empty, true))
      .mockResolvedValueOnce(jp(id, empty, false));
    const opening = await render();
    expect(metrics(opening, labels.difference)).toEqual([
      ['−¥1,500', '¥500', '+¥2,000'],
      ['−1,500.25', '499.75', '+2,000'],
    ]);
    expect(metrics(opening, labels.taxable)).toEqual([
      ['¥0', '¥500', '+¥500'],
      ['0', '499.75', '+499.75'],
    ]);

    session.priceId = id;
    mocks.calculate
      .mockResolvedValueOnce(jp(other, id, false))
      .mockResolvedValueOnce(jp(other, empty, true));
    const prices = await pricePage({ mode: 'clear' });
    expect(metrics(prices, labels.difference)).toEqual([
      ['¥500', '−¥1,500', '−¥2,000'],
      ['499.75', '−1,500.25', '−2,000'],
    ]);
    expect(metrics(prices, labels.taxable)).toEqual([
      ['¥500', '¥0', '−¥500'],
      ['499.75', '0', '−499.75'],
    ]);
    expect(mocks.set).not.toHaveBeenCalled();
    expect(mocks.delete).not.toHaveBeenCalled();
  },
);

function usePriceReports() {
  mocks.calculate.mockImplementation(async (_user: string, req: { priceSnapshotId?: string }) =>
    priceReport(req.priceSnapshotId ?? empty),
  );
}

it('previews a replacement without changing the price cookie, opening declaration or workspace', async () => {
  session.priceId = other;
  session.openingIds.USD = 'c'.repeat(64);
  session.timeZone = 'Asia/Tokyo';
  usePriceReports();
  const html = await pricePage();
  const request = {
    jurisdiction: 'us',
    taxYear: 2025,
    methods: { default: 'FIFO' },
    openingBalanceId: session.openingIds.USD,
    timeZone: session.timeZone,
  };
  expect(mocks.calculate.mock.calls).toEqual([
    ['user', { ...request, priceSnapshotId: other }],
    ['user', { ...request, priceSnapshotId: id }],
  ]);
  expect(session.priceId).toBe(other);
  expect(mocks.set).not.toHaveBeenCalled();
  expect(mocks.delete).not.toHaveBeenCalled();
  expect(html).toContain('Price snapshot preview');
  expect(html).toContain('all years in both Japan and the US');
  expect(html).toContain('/price-snapshots/' + other);
  expect(html).toContain('/price-snapshots/' + id);
  expect(html).not.toContain('/opening-balances/');
  expect(html).toContain('Use these quotes for reports');
});

it('pins price warning pages to both reports and drops confirmation if prices drift', async () => {
  const current = priceReport(empty, (c) => {
    c.issues = withIssues(
      empty,
      Array.from({ length: 11 }, (_, i) => 'reward-' + i),
    ).issues;
  });
  const proposed = priceReport(id, (c) => {
    c.issues = [];
  });
  const load = async (from: string) => {
    mocks.calculate.mockResolvedValueOnce(current).mockResolvedValueOnce(proposed);
    return pricePage({ issuePage: '2', from, to: proposed.provenance.reportId });
  };
  const html = await load(current.provenance.reportId);
  expect(html).toContain('/price-snapshots/' + id + '/preview?mode=apply&amp;issuePage=1');
  expect(html).toContain('reward-10');
  expect(html).not.toContain('reward-9');
  const stale = await load(other);
  expect(stale).toContain('Prices or calculation inputs changed');
  expect(stale).not.toContain('<form');
});

it('rechecks both IDs and refuses to overwrite a selection changed in another tab', async () => {
  usePriceReports();
  const { beforeId, afterId } = (await previewSnapshot('prices', id, 'apply'))!;
  for (const [from, to] of [
    [other, afterId],
    [beforeId, other],
  ] as const)
    expect(await confirmPriceChange(id, 'apply', from, to)).toHaveProperty('error');
  session.priceId = other;
  expect(await confirmPriceChange(id, 'apply', beforeId, afterId)).toHaveProperty('error');
  expect(mocks.set).not.toHaveBeenCalled();
  session.priceId = null;
  expect(await confirmPriceChange(id, 'apply', beforeId, afterId)).toEqual({
    href: '/price-snapshots',
  });
  expect(mocks.set).toHaveBeenCalledExactlyOnceWith(
    'prices-user',
    id,
    expect.objectContaining({ path: '/', httpOnly: true, sameSite: 'lax' }),
  );
  expect(mocks.delete).not.toHaveBeenCalled();
});

it('clears only the reviewed selection and checks the empty price input', async () => {
  session.priceId = id;
  session.lang = 'ja';
  usePriceReports();
  const html = await pricePage({ mode: 'clear' });
  expect(html).toContain('価格セットの試算');
  expect(html).toContain('価格セットの選択なし');
  expect(html).toContain('価格の適用を解除');
  expect(html).not.toContain('期首残高');
  const { beforeId, afterId } = (await previewSnapshot('prices', id, 'clear'))!;
  session.priceId = other;
  expect(await confirmPriceChange(id, 'clear', beforeId, afterId)).toHaveProperty('error');
  expect(mocks.delete).not.toHaveBeenCalled();
  session.priceId = id;
  expect(await confirmPriceChange(id, 'clear', beforeId, afterId)).toEqual({
    href: '/price-snapshots',
  });
  expect(mocks.delete).toHaveBeenCalledExactlyOnceWith('prices-user');
  expect(mocks.set).not.toHaveBeenCalled();
});

it.each([
  [
    'ledger',
    (c: Calculation) => {
      c.provenance!.inputs.ledger = other;
    },
  ],
  [
    'opening balance',
    (c: Calculation) => {
      c.provenance!.inputs.openingPositions = other;
    },
  ],
  [
    'price input',
    (c: Calculation) => {
      c.provenance!.inputs.prices = other;
    },
  ],
  [
    'time zone',
    (c: Calculation) => {
      c.timeZone = 'Asia/Tokyo';
    },
  ],
  [
    'engine version',
    (c: Calculation) => {
      c.engineVersion += '-changed';
    },
  ],
  [
    'rule pack',
    (c: Calculation) => {
      c.rulePack.version += '-changed';
    },
  ],
] as const)(
  'rejects an inconsistent %s even with internally valid report IDs',
  async (_, modify) => {
    mocks.calculate
      .mockResolvedValueOnce(priceReport(empty))
      .mockResolvedValueOnce(priceReport(id, modify));
    const html = await pricePage();
    expect(html).toContain('Could not verify both calculations');
    expect(html).not.toContain('<form');
  },
);

it('keeps direct recovery available after a failed preview and never exposes API errors', async () => {
  session.priceId = id;
  mocks.calculate.mockRejectedValue(new Error('private sample'));
  const html = await pricePage({ mode: 'clear' });
  expect(html).not.toContain('private sample');
  expect(html).not.toContain('<form');
  expect(mocks.delete).not.toHaveBeenCalled();
  expect(await selectPrices(new FormData())).toEqual({ href: '/price-snapshots' });
  expect(mocks.delete).toHaveBeenCalledExactlyOnceWith('prices-user');
});

it('does not calculate or change prices for malformed requests, demo mode or read-only access', async () => {
  await expect(pricePage({ mode: ['apply', 'clear'] })).rejects.toThrow('404');
  expect(await confirmPriceChange('../invalid', 'apply', other, id)).toHaveProperty('error');
  for (const mode of ['demo', 'api']) {
    mocks.mode = mode;
    mocks.readOnly = mode === 'api';
    expect(await pricePage()).not.toContain('<form');
    expect(await confirmPriceChange(id, 'apply', other, id)).toHaveProperty('error');
    expect(await selectPrices(new FormData())).toHaveProperty('error');
  }
  expect(mocks.calculate).not.toHaveBeenCalled();
  expect(mocks.set).not.toHaveBeenCalled();
  expect(mocks.delete).not.toHaveBeenCalled();
});

function rewards(c: Calculation, prices: string[], provider = 'Example') {
  c.income = prices.map((value, i) => ({
    id: 'reward-' + i + '#0',
    eventId: 'reward-' + i,
    receivedAt: '2025-01-05T01:00:00Z',
    accountId: 'wallet',
    asset: 'DOT',
    quantity: '1',
    taxable: true,
    incomeType: 'staking',
    ruleRefs: [],
    value,
    valueSource: {
      kind: 'price_quote',
      asset: 'DOT',
      quote: {
        asset: 'DOT',
        currency: 'USD',
        unitPrice: value,
        source: provider,
        timestamp: '2025-01-05T00:00:00Z',
      },
    },
  }));
}

it('shows offsetting income changes at full precision including changed quote evidence', async () => {
  const before = priceReport(empty, (c) => rewards(c, ['1', '1', '1']));
  const after = priceReport(id, (c) => {
    rewards(c, ['1.000000000000000001', '0.999999999999999999', '1'], '<script>provider</script>');
    c.income.reverse();
  });
  mocks.calculate.mockResolvedValueOnce(before).mockResolvedValueOnce(after);
  const html = await pricePage();
  expect(html).toContain('Changed report lines · 3');
  expect(html).toContain('Change in value · +0.000000000000000001');
  expect(html).toContain('Change in value · −0.000000000000000001');
  expect(html).toContain('Change in value · 0</strong>');
  expect(html).toContain('1.000000000000000001 USD/DOT');
  expect(html).toContain('0.999999999999999999 USD/DOT');
  expect(html).toContain('&lt;script&gt;provider');
  expect(html).not.toContain('<script>provider');
  expect(html).toContain('reward-2#0');
  expect(html).toContain('Example');
  expect(mocks.set).not.toHaveBeenCalled();
});

it('distinguishes a replaced disposal lot from a repriced sale and an added expense', async () => {
  const after = report(id, (c) => {
    c.disposals[0]!.lotId = 'replacement-lot';
    c.expenses.push({
      id: 'fee#0',
      eventId: 'fee',
      accountId: 'wallet',
      asset: 'DOT',
      quantity: '1',
      paidAt: '2025-01-03T03:04:05Z',
      value: '0.00123',
      ruleRefs: [],
    });
  });
  mocks.calculate.mockResolvedValueOnce(report(empty)).mockResolvedValueOnce(after);
  const html = await render();
  expect(html).toContain('Changed report lines · 3');
  expect(html).toContain('replacement-lot');
  expect(html).toContain('Only in current');
  expect(html).toContain('Only in preview');
  expect(html).toContain('Cost basis');
  expect(html).toContain('Transaction amount in USD');
  expect(html).toContain('0.00123');
});

it('compares a changed basis and selling costs in Japanese on the same disposal', async () => {
  session.lang = 'ja';
  const after = report(id, (c) =>
    Object.assign(c.disposals[0]!, { costBasis: '450', sellingCosts: '0.005', gain: '449.995' }),
  );
  mocks.calculate.mockResolvedValueOnce(report(empty)).mockResolvedValueOnce(after);
  const html = await render();
  expect(html).toContain('変更のある明細 · 1');
  expect(html).toContain('売却手数料');
  expect(html).toContain('損益の差額 · +52.495');
  expect(html).toContain('449.995');
  expect(html).toContain('397.5');
});

it('ignores reordered identical lines and never pairs ambiguous duplicate identities', async () => {
  const before = priceReport(empty, (c) => rewards(c, ['1', '2']));
  const after = priceReport(id, (c) => {
    rewards(c, ['1', '2']);
    c.income.reverse();
  });
  mocks.calculate.mockResolvedValueOnce(before).mockResolvedValueOnce(after);
  expect(await pricePage()).toContain('No disposal, income or expense lines changed.');
  const withDuplicate = (prices: string, value: string) =>
    priceReport(prices, (c) => {
      rewards(c, ['1']);
      c.income.push({ ...c.income[0]!, value });
    });
  mocks.calculate
    .mockResolvedValueOnce(withDuplicate(empty, '2'))
    .mockResolvedValueOnce(withDuplicate(id, '3'));
  expect(await pricePage()).toContain('Changed report lines · 2');
});

it('pins line pages to both reports and hides confirmation for stale or ambiguous navigation', async () => {
  const before = priceReport(empty, (c) => rewards(c, Array(12).fill('1')));
  const after = priceReport(id, (c) => rewards(c, Array(12).fill('2')));
  const from = before.provenance.reportId,
    to = after.provenance.reportId;
  const show = (query: Record<string, string | string[]> = {}) => {
    mocks.calculate.mockResolvedValueOnce(before).mockResolvedValueOnce(after);
    return pricePage(query);
  };
  const first = await show();
  expect(first).toContain('linePage=2&amp;from=' + from + '&amp;to=' + to + '#line-changes');
  expect(first).not.toContain('reward-10#0');
  const second = await show({ linePage: '2', from, to });
  expect(second).toContain('reward-10#0');
  expect(second).not.toContain('reward-0#0');
  expect(second).toContain('id="line-changes" open=""');
  expect(second).toContain('<form');
  for (const invalid of [
    { linePage: '3' },
    { linePage: '0' },
    { linePage: ['1', '2'] },
    { issuePage: '1' },
    { from: id },
    { to: other },
  ]) {
    const stale = await show({ linePage: '2', from, to, ...invalid });
    expect(stale).not.toContain('<form');
    expect(stale).toContain('Open a fresh preview');
  }
});

it('explains a provider change at the same fee value separately from a numerical change', async () => {
  const fee = (provider: string) => (c: Calculation) => {
    c.expenses = [
      {
        id: 'fee#1',
        eventId: 'fee',
        asset: 'ETH',
        accountId: 'wallet',
        quantity: '1',
        value: '7',
        paidAt: '2025-03-01T00:00:00Z',
        ruleRefs: [],
        valueSource: {
          kind: 'price_quote',
          asset: 'ETH',
          quote: {
            asset: 'ETH',
            currency: 'USD',
            unitPrice: '7',
            source: provider,
            timestamp: '2025-03-01T00:00:00Z',
          },
        },
      },
    ];
  };
  mocks.calculate
    .mockResolvedValueOnce(priceReport(empty, fee('Previous provider')))
    .mockResolvedValueOnce(priceReport(id, fee('New provider')));
  const html = await pricePage();
  expect(html).toContain('Changed report lines · 1');
  expect(html).toContain('Previous provider');
  expect(html).toContain('New provider');
  expect(html).toContain('Change in value · 0</strong>');
  expect(mocks.set).not.toHaveBeenCalled();
});

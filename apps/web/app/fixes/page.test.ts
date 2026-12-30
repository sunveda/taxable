import { ENGINE_VERSION } from '@svdt/tax-engine';
import { IssueAssetLinks, BalanceWalletLinks } from './issue-groups';
import { createElement } from 'react';
import { IssueTypeLinks } from './issue-types';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Calculation, Issue } from '../../lib/api-types';
import Fixes from './page';

const { listOverrides, data } = vi.hoisted(() => ({
  listOverrides: vi.fn(),
  data: {
    evidence: undefined as Calculation['transferMatches'][number]['evidence'],
    issues: [] as Issue[],
    outcomes: [] as Calculation['overrides'],
    lang: 'en',
    readOnly: false,
    unavailable: false,
  },
}));
beforeEach(() => {
  data.issues = [];
  data.outcomes = [];
  data.evidence = undefined;
  data.lang = 'en';
  data.readOnly = false;
  data.unavailable = false;
  listOverrides.mockResolvedValue([]);
});
vi.mock('../../lib/backend', () => ({
  getBackend: () => ({ listOverrides, readOnly: data.readOnly }),
}));
vi.mock('../../lib/data', () => ({
  getCalculation: async () => ({
    session: { userId: 'owner', lang: data.lang, jurisdiction: 'us', taxYear: 2025 },
    calc: {
      engineVersion: ENGINE_VERSION,
      provenance: { reportId: 'report-v1' },
      issues: data.issues,
      transferMatches: [
        {
          transferId: 'match',
          withdrawalId: 'wallet:send',
          depositId: 'vault:receive',
          evidence: data.evidence,
        },
      ],
      reportingCurrency: 'USD',
      timeZone: 'UTC',
      overrides: [
        ...data.outcomes,
        { overrideId: 'basis', eventId: 'deposit-a', status: 'applied' },
        { overrideId: 'price', eventId: 'match', status: 'superseded' },
        { overrideId: 'orphan', eventId: 'removed', status: 'event_not_found' },
        { overrideId: 'source-price', eventId: 'vault:receive', status: 'event_not_found' },
        {
          overrideId: 'wrong-undo',
          eventId: 'deposit-a',
          status: 'not_applicable',
          reason: 'target_not_found',
        },
      ],
    },
    ...(data.unavailable && { calc: null, error: 'Calculation unavailable' }),
  }),
}));
vi.mock('../year-switcher', () => ({ YearSwitcher: () => null }));
vi.mock('../actions', () => ({ addOverride: vi.fn() }));

it.each([
  { eventId: 'deposit-b', undoVisible: true },
  { eventId: 'deposit-a', undoVisible: false },
])(
  'matches an undo from the latest history against its transaction ($eventId)',
  async ({ eventId, undoVisible }) => {
    const correction = {
      id: 'basis',
      eventId: 'deposit-a',
      createdAt: '2025-01-01T00:00:00Z',
      action: { type: 'set_cost_basis', costBasis: '120' },
    };
    listOverrides.mockResolvedValue([
      correction,
      {
        id: 'undo',
        eventId,
        createdAt: '2025-01-02T00:00:00Z',
        action: { type: 'revoke', overrideId: correction.id },
      },
    ]);
    const html = renderToStaticMarkup(await Fixes({ searchParams: Promise.resolve({}) }));
    expect(html.includes('name="overrideId" value="basis"')).toBe(undoVisible);
  },
);

it('links available sources and keeps missing or uncalculated targets as text', async () => {
  listOverrides.mockResolvedValue(
    [
      ['basis', 'deposit-a'],
      ['price', 'match'],
      ['orphan', 'removed'],
      ['new', 'pending'],
    ].map(([id, eventId]) => ({
      id,
      eventId,
      createdAt: '2025-01-01T00:00:00Z',
      action: { type: 'set_unit_price', asset: 'BTC', unitPrice: '120' },
    })),
  );
  const html = renderToStaticMarkup(await Fixes({ searchParams: Promise.resolve({}) }));
  const links = Array.from(html.matchAll(/href="\/transactions\?eventId=([^"]+)"/g), ([, id]) =>
    decodeURIComponent(id!),
  );
  expect(links).toEqual(['wallet:send', 'vault:receive', 'deposit-a']);
  expect(html).toContain('<code>removed</code>');
  expect(html).toContain('<code>pending</code>');
  expect(html).toContain('Status unavailable');
  expect(html).toContain('aria-label="Your corrections"');
});

it('explains a rejected undo alongside its correction history entry', async () => {
  listOverrides.mockResolvedValue([
    {
      id: 'wrong-undo',
      eventId: 'deposit-a',
      createdAt: '2025-01-01T00:00:00Z',
      action: { type: 'revoke', overrideId: 'missing' },
    },
  ]);
  const html = renderToStaticMarkup(await Fixes({ searchParams: Promise.resolve({}) }));
  expect(html).toContain('Choose a correction saved for this transaction to undo.');
  expect(html).not.toContain('target_not_found');
});

it('identifies a correction on a matched deposit and links both original transactions', async () => {
  listOverrides.mockResolvedValue([
    {
      id: 'source-price',
      eventId: 'vault:receive',
      createdAt: '2025-01-01T00:00:00Z',
      action: { type: 'set_unit_price', asset: 'BTC', unitPrice: '120' },
    },
  ]);
  const html = renderToStaticMarkup(await Fixes({ searchParams: Promise.resolve({}) }));
  expect(html).toContain('vault:receive is part of a matched transfer');
  expect(html).not.toContain('Transaction not found');
  expect(html).toContain('href="/transactions?eventId=wallet%3Asend"');
  expect(html).toContain('href="/transactions?eventId=vault%3Areceive"');
});

function problem(id: string, known = true, min = '-5', suggested = false): Issue {
  return {
    id,
    message: 'Check ' + id,
    eventIds: [id],
    kind: 'example',
    asset: null,
    taxYear: 2025,
    impactKnown: known,
    impact: { min, max: '0' },
    params: {},
    ...(suggested && {
      suggestedResolution: {
        message: 'Consider this quote',
        confidence: 0.5,
        params: {},
        override: { eventId: id, action: { type: 'set_unit_price', asset: 'ETH', unitPrice: '2' } },
      },
    }),
  };
}

async function queue(params: Record<string, string | string[]>) {
  return renderToStaticMarkup(await Fixes({ searchParams: Promise.resolve(params) }));
}

it('filters the full issue year before the 90% cutoff and keeps the other years reachable', async () => {
  data.issues = [
    problem('current', true, '-10000'),
    { ...problem('lead', true, '-90'), taxYear: 2023 },
    { ...problem('tail', true, '-10'), taxYear: 2023 },
    { ...problem('unknown', false), taxYear: 2023 },
    { ...problem('zero', true, '0'), taxYear: 2022 },
  ];
  const html = await queue({ issueYear: '2023', impact: 'target' });
  expect(html.match(/Check \w+/g)).toEqual(['Check lead']);
  expect(html).toContain('Issue year');
  expect(html).toContain('2023 (3)');
  expect(html).toContain('2025 (1)');
  expect(html.indexOf('2025 (1)')).toBeLessThan(html.indexOf('2023 (3)'));
  expect(html).toContain('1 with unknown impact');
  expect(html).toContain('href="/fixes?issueYear=2023&amp;impact=unknown"');
  expect(html).toContain('href="/fixes?issueYear=2023&amp;impact=amount"');
  expect(html).toContain('href="/fixes?impact=target"');
  expect((await queue({ issueYear: '2022', impact: 'review' })).match(/Check \w+/g)).toEqual([
    'Check zero',
  ]);
});

it('keeps issue year with scoped history, paging and suggestions but can clear just the year', async () => {
  data.readOnly = true;
  data.issues = Array.from({ length: 54 }, (_, i) => ({
    ...problem('item' + i, true, '-1', true),
    eventIds: ['source+id'],
    taxYear: i % 2 ? 2025 : 2024,
  }));
  const html = await queue({
    eventId: 'source+id',
    issueYear: '2024',
    suggestion: 'yes',
    page: '2',
    history: 'spam',
    decision: 'inactive',
  });
  expect(html.match(/Check item\d+/g)).toEqual(['Check item50', 'Check item52']);
  expect(html).toContain(
    'href="/fixes?eventId=source%2Bid&amp;issueYear=2024&amp;suggestion=yes&amp;history=spam&amp;decision=inactive"',
  );
  expect(html).toContain(
    'href="/fixes?eventId=source%2Bid&amp;suggestion=yes&amp;history=spam&amp;decision=inactive"',
  );
  expect(html).toContain('issueYear=2024&amp;suggestion=yes&amp;page=2#corrections');
});

it('keeps a stale issue year visible with zero results and never falls back to the reporting year', async () => {
  data.lang = 'ja';
  data.issues = [problem('different')];
  const html = await queue({ issueYear: '2020' });
  expect(html).toContain('確認項目の年分');
  expect(html).toContain('2020 (0)');
  expect(html).toContain('年分の絞り込みを解除');
  expect(html).not.toContain('Check different');
  expect(await queue({ issueYear: '' })).not.toContain('name="issueYear"');
  data.issues = [{ ...problem('earlier'), taxYear: 2020 }];
  expect(await queue({})).toContain('name="issueYear"');
});

it('rejects ambiguous or malformed issue years before loading private history', async () => {
  listOverrides.mockClear();
  for (const issueYear of [
    ['2023', '2024'],
    '0',
    '0000',
    '2024.0',
    '+2024',
    '2024\n',
    'private',
    ' 2024',
  ]) {
    await expect(queue({ issueYear })).rejects.toThrow(/404/);
  }
  expect(listOverrides).not.toHaveBeenCalled();
});

it('keeps unknown, nonzero and review-only impact distinct even for negative ranges and decimal zero', async () => {
  data.issues = [
    problem('unknown', false, '0'),
    problem('negative'),
    problem('zero', true, '-0.000'),
  ];
  for (const [impact, expected] of [
    ['unknown', 'unknown'],
    ['amount', 'negative'],
    ['review', 'zero'],
  ] as const) {
    const html = await queue({ impact });
    expect(html.match(/Check \w+/g)).toEqual(['Check ' + expected]);
    expect(html).toContain('href="/fixes"');
  }
});

it('keeps calculation order and filters all suggestions before slicing, preserving only supported options in links', async () => {
  data.readOnly = true;
  data.issues = Array.from({ length: 54 }, (_, i) => problem('row' + i, true, '-2', i % 2 === 0));
  const first = await queue({ impact: 'amount', suggestion: 'yes', ignored: 'private' });
  expect(first.match(/Check row\d+/g)).toEqual(
    Array.from({ length: 25 }, (_, i) => 'Check row' + i * 2),
  );
  expect(first).toContain('href="/fixes?impact=amount&amp;suggestion=yes&amp;page=2"');
  expect(first).not.toContain('private');
  expect(first).not.toContain('name="eventId"');
  const last = await queue({ impact: 'amount', suggestion: 'yes', page: '2' });
  expect(last.match(/Check row\d+/g)).toEqual(['Check row50', 'Check row52']);
  expect(last).toContain('href="/fixes?impact=amount&amp;suggestion=yes"');
  expect(last).not.toContain('page=3');
  data.issues = data.issues.slice(0, 2);
  expect(await queue({ suggestion: 'yes', page: '2' })).toContain('Check row0');
  expect(await queue({ suggestion: 'no' })).toContain('Check row1');
});

it('preserves correction history when no issues match, with a localized way back', async () => {
  data.issues = [problem('other')];
  data.lang = 'ja';
  listOverrides.mockResolvedValue([
    {
      id: 'basis',
      eventId: 'deposit-a',
      createdAt: '2025-01-01T00:00:00Z',
      action: { type: 'set_cost_basis', costBasis: '120' },
    },
  ]);
  const html = await queue({ impact: 'unknown' });
  expect(html).toContain('条件に一致する項目はありません。');
  expect(html).toContain('条件を解除');
  expect(html).toContain('deposit-a');
});

it('falls back to the ranked list for invalid and repeated filter values', async () => {
  data.issues = [problem('a'), problem('b', false)];
  const html = await queue({ impact: ['amount', 'review'], suggestion: 'unexpected', page: '2.5' });
  expect(html.match(/Check \w+/g)).toEqual(['Check a', 'Check b']);
  expect(html).not.toContain('unexpected');
});

function overviewLinks() {
  return renderToStaticMarkup(
    createElement(IssueTypeLinks, { issues: data.issues, lang: data.lang === 'ja' ? 'ja' : 'en' }),
  );
}

it('links every type in rank order beyond the overview limit, grouping unknown kinds under a fixed key', async () => {
  expect(overviewLinks()).toBe('');
  data.issues = [
    'missing_basis',
    'missing_basis',
    'missing_basis',
    'missing_price',
    'private/123',
    'constructor',
    '__proto__',
  ].map((kind, i) => ({ ...problem('row' + i), kind }));
  const links = overviewLinks();
  expect(Array.from(links.matchAll(/href="([^"]+)"/g), (m) => m[1])).toEqual([
    '/fixes?kind=missing_basis',
    '/fixes?kind=missing_price',
    '/fixes?kind=other',
  ]);
  expect(links).toContain('Missing cost basis <strong>3</strong>');
  expect(links).toContain('Other issues <strong>3</strong>');
  expect(links).not.toContain('private');
  const html = await queue({ kind: 'other' });
  expect(html.match(/Check row\d+/g)).toEqual(['Check row4', 'Check row5', 'Check row6']);
  expect(html).not.toContain('private');
});

it('counts the full queue and combines type, amount and suggestion before paging', async () => {
  data.readOnly = true;
  data.issues = Array.from({ length: 105 }, (_, i) => ({
    ...problem('row' + i, i !== 0, '-3', i % 4 === 0),
    kind: i % 2 === 0 ? 'missing_price' : 'missing_basis',
  }));
  data.issues.push({ ...problem('wrongType', true, '-3', true), kind: 'missing_basis' });
  const filters = { kind: 'missing_price', impact: 'amount', suggestion: 'yes' };
  const html = await queue(filters);
  expect(html).toContain('All types (106)');
  expect(html).toContain('Missing price (53)');
  expect(html).toContain('Missing cost basis (53)');
  expect(html.match(/Check row\d+/g)).toEqual(
    Array.from({ length: 25 }, (_, i) => 'Check row' + (i + 1) * 4),
  );
  const prefix = '/fixes?kind=missing_price&amp;impact=amount&amp;suggestion=yes';
  expect(html).toContain('href="' + prefix + '&amp;page=2"');
  const last = await queue({ ...filters, page: '5' });
  expect(last).toContain('href="' + prefix + '"');
  expect(last.match(/Check \w+/g)).toEqual(['Check row104']);
  expect(last).not.toContain('name="eventId"');
});

it('retains a zero-count selected type and a way back when corrections clear matches', async () => {
  data.lang = 'ja';
  for (const issues of [[{ ...problem('a'), kind: 'negative_balance' }], []]) {
    data.issues = issues;
    const html = await queue({ kind: 'missing_price', page: '3' });
    expect(html).toMatch(/<option value="missing_price" selected="">時価不明 \(0\)<\/option>/);
    expect(html).toContain('条件に一致する項目はありません。');
    expect(html).toContain('href="/fixes"');
    expect(html).not.toContain('page=2');
  }
  expect(await queue({})).not.toContain('name="kind"');
});

it('ignores repeated, inherited or unrecognized kind filters and keeps the impact filter', async () => {
  data.issues = [
    { ...problem('a'), kind: 'missing_price' },
    { ...problem('b', false), kind: 'negative_balance' },
  ];
  for (const kind of [
    ['missing_price', 'negative_balance'],
    'constructor',
    '__proto__',
    'arbitrary',
  ]) {
    const html = await queue({ kind, impact: 'amount' });
    expect(html.match(/Check \w+/g)).toEqual(['Check a']);
    expect(html).not.toContain('arbitrary');
  }
});

it('identifies two opening and currency problems in Japanese with no English fallback', async () => {
  data.lang = 'ja';
  data.issues = [
    { ...problem('first'), kind: 'opening_position_order', asset: 'BTC' },
    { ...problem('second'), kind: 'basis_currency_mismatch', params: { currency: 'USD' } },
  ];
  expect(overviewLinks()).toContain('期首残高の日付');
  const html = await queue({});
  expect(html).toContain('BTC の期首残高より前に取引があります。');
  expect(html).toContain('取得価額の通貨（USD）');
  expect(html).not.toContain('Check first');
  expect(html).not.toContain('Check second');
});

it('reviews either transfer source with its matched pair and only their correction history', async () => {
  data.issues = [
    { ...problem('direct'), eventIds: ['wallet:send'] },
    { ...problem('derived'), eventIds: ['match', 'vault:receive', 'wallet:send'] },
    { ...problem('opposite'), eventIds: ['vault:receive'] },
    problem('wallet:send:fee'),
    { ...problem('global'), eventIds: [] },
  ];
  listOverrides.mockResolvedValue(
    [
      ['price', 'match'],
      ['source-price', 'vault:receive'],
      ['basis', 'deposit-a'],
    ].map(([id, eventId]) => ({
      id,
      eventId,
      createdAt: '2025-01-01T00:00:00Z',
      action: { type: 'set_unit_price', asset: 'BTC', unitPrice: '120' },
      note: 'review-' + id,
    })),
  );
  for (const eventId of ['wallet:send', 'vault:receive']) {
    const html = await queue({ eventId });
    expect(html).toContain('Issues and corrections for this matched transfer');
    expect(html.match(/Check \w+/g)).toEqual(['Check direct', 'Check derived', 'Check opposite']);
    expect(html).toContain('All types (3)');
    expect(html).toContain('review-price');
    expect(html).toContain('review-source-price');
    expect(html).not.toContain('review-basis');
    expect(html).toContain('href="/transactions?eventId=wallet%3Asend"');
    expect(html).toContain('href="/transactions?eventId=vault%3Areceive"');
    expect(html).toContain('href="/fixes"');
    const empty = await queue({ eventId, kind: 'missing_price' });
    expect(empty).toContain('No issues match these filters.');
    expect(empty).toContain('review-price');
    expect(empty).not.toContain('review-basis');
  }
});

it('preserves an exact source through filtering and paging without using unrelated issues or notes', async () => {
  const eventId = '東京 & a+b?x#1';
  data.readOnly = true;
  data.issues = Array.from({ length: 53 }, (_, i) => ({
    ...problem('item' + i, i !== 0),
    eventIds: [i % 2 === 0 ? eventId : eventId + '1'],
  }));
  const html = await queue({ eventId, impact: 'amount' });
  expect(html).toContain('All types (27)');
  expect(html).toContain('27 linked issues');
  expect(html).toContain('name="eventId" value="東京 &amp; a+b?x#1"');
  const encoded = new URLSearchParams({ eventId }).toString();
  expect(html).toContain('href="/fixes?' + encoded + '&amp;impact=amount&amp;page=2"');
  const last = await queue({ eventId, impact: 'amount', page: '2' });
  expect(last.match(/Check item\d+/g)).toEqual(['Check item52']);
  expect(last).toContain('href="/fixes?' + encoded + '&amp;impact=amount"');
  expect(last).not.toContain('name="type"');
});

it('shows scoped empty states and distinguishes an unavailable correction history', async () => {
  data.issues = [problem('different')];
  data.lang = 'ja';
  const html = await queue({ eventId: 'missing' });
  expect(html).toContain('今回の計算結果に、選択した取引に関連する確認項目はありません。');
  expect(html).toContain('選択した取引に関連する修正はありません。');
  expect(html).toContain('すべての確認項目と修正履歴を表示');
  listOverrides.mockRejectedValueOnce(new Error('unavailable'));
  data.lang = 'en';
  const failure = await queue({ eventId: 'missing' });
  expect(failure).not.toContain('No corrections are linked');
  expect(failure).not.toContain('Check different');
  expect(failure).toContain('notice error');
});

it('rejects ambiguous or non-round-tripping source selections before reading correction history', async () => {
  listOverrides.mockClear();
  for (const eventId of [['wallet:send', 'vault:receive'], '', 'x\ny', 'x\ry', 'x\0y']) {
    await expect(queue({ eventId })).rejects.toThrow(/404/);
  }
  expect(listOverrides).not.toHaveBeenCalled();
});

it('limits history to the exact source and offers no undo when transfer matching is unavailable', async () => {
  data.unavailable = true;
  listOverrides.mockResolvedValue(
    ['vault:receive', 'wallet:send', 'match'].map((eventId, index) => ({
      id: 'correction' + index,
      eventId,
      createdAt: '2025-01-01T00:00:00Z',
      action: { type: 'set_unit_price', asset: 'ETH', unitPrice: '3' },
      note: 'prior-' + index,
    })),
  );
  const html = await queue({ eventId: 'vault:receive' });
  expect(html).toContain('Transfer matches are unavailable.');
  expect(html).toContain('Calculation unavailable');
  expect(html).toContain('prior-0');
  expect(html).not.toContain('prior-1');
  expect(html).not.toContain('prior-2');
  expect(html).not.toContain('name="overrideId"');
  expect(html).not.toContain('No issues are linked');
});

it('keeps precise withdrawal, deposit and inferred fee evidence together from either leg', async () => {
  data.evidence = {
    asset: 'BTC',
    fromAccountId: 'exchange',
    toAccountId: 'cold-wallet',
    withdrawnAt: '2024-12-31T23:50:00Z',
    depositedAt: '2025-01-01T00:15:00Z',
    sentQuantity: '1.000000000000000001',
    receivedQuantity: '1',
    feeQuantity: '0.000000000000000001',
  };
  for (const eventId of ['wallet:send', 'vault:receive']) {
    const html = await queue({ eventId });
    expect(html).toMatch(
      /Withdrawal.*1\.000000000000000001 BTC · exchange.*2024-12-31T23:50:00Z.*wallet:send.*Deposit.*1 BTC · cold-wallet.*2025-01-01T00:15:00Z.*vault:receive/,
    );
    expect(html).toMatch(/Fee inferred from the difference.*0\.000000000000000001 BTC/);
  }
  data.lang = 'ja';
  data.evidence = { ...data.evidence, sentQuantity: '1', feeQuantity: '0' };
  expect(await queue({ eventId: 'vault:receive' })).toMatch(
    /出金.*入金.*差額から推定した手数料.*>0 BTC</,
  );
  expect(await queue({ eventId: 'unrelated' })).not.toContain('exchange');
  expect(await queue({})).not.toContain('cold-wallet');
});

it('offers both original movements even with no warnings, only in a writable scoped review with evidence', async () => {
  const params = { eventId: 'vault:receive' };
  expect(await queue(params)).not.toContain('name="matchedTransfer"');
  data.evidence = null;
  expect(await queue(params)).not.toContain('name="matchedTransfer"');
  data.evidence = {
    asset: 'BTC',
    fromAccountId: 'exchange',
    toAccountId: 'wallet',
    withdrawnAt: '2025-01-01T00:00:00Z',
    depositedAt: '2025-01-01T00:15:00Z',
    sentQuantity: '1',
    receivedQuantity: '1',
    feeQuantity: '0',
  };
  for (const eventId of ['wallet:send', 'vault:receive']) {
    const html = await queue({ eventId });
    expect(html).toContain('Were these separate transactions?');
    expect(html).toContain('both USD and JPY reports');
    const forms =
      html
        .match(/<form[^>]*>.*?<\/form>/gs)
        ?.filter((form) => form.includes('name="matchedTransfer"')) ?? [];
    expect(forms).toHaveLength(2);
    for (const form of forms) {
      expect(form).toContain('name="matchedReport" value="report-v1"');
      expect(form).toContain('name="matchedTransfer" value="match"');
      expect(form).toContain('name="reportCurrency" value="USD"');
      expect(form).toContain('name="note"');
    }
    expect(forms[0]).toMatch(/wallet:send.*classify_withdrawal.*spent.*name="proceeds"/s);
    expect(forms[1]).toContain('max="2025-01-01"');
    expect(forms[1]).toMatch(/vault:receive.*set_cost_basis.*name="costBasis".*name="acquiredAt"/s);
  }
  data.lang = 'ja';
  expect(await queue(params)).toContain('入金の取得価額を保存');
  expect(await queue({})).not.toContain('name="matchedTransfer"');
  expect(await queue({ eventId: 'other' })).not.toContain('name="matchedTransfer"');
  data.readOnly = true;
  expect(await queue(params)).not.toContain('name="matchedTransfer"');
});

it('distinguishes an out-of-year transfer from a legacy pair without inventing a fee', async () => {
  const params = { eventId: 'wallet:send' };
  expect(await queue(params)).toContain('This report contains only the source transaction IDs.');
  data.evidence = null;
  const html = await queue(params);
  expect(html).toContain('Both transactions fall outside the report year.');
  expect(html).not.toContain('only the source transaction IDs');
  expect(html).not.toContain('<time');
  expect(html).toContain('href="/transactions?eventId=vault%3Areceive"');
});

it('links exact assets from the report in rank order without confusing fiat, absent or literal IDs', async () => {
  const links = () =>
    renderToStaticMarkup(createElement(IssueAssetLinks, { issues: data.issues, lang: 'en' }));
  expect(links()).toBe('');
  data.issues = ['fiat:USD', 'USD', null, 'none', 'fiat:USD', 'usd'].map((asset, index) => ({
    ...problem('r' + index),
    asset,
  }));
  const html = links();
  expect(html).toContain('Review issues by asset (6)');
  expect([...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toEqual([
    '/fixes?asset=id%3Afiat%3AUSD',
    '/fixes?asset=id%3AUSD',
    '/fixes?asset=none',
    '/fixes?asset=id%3Anone',
    '/fixes?asset=id%3Ausd',
  ]);
  for (const [asset, ids] of [
    ['id:fiat:USD', [0, 4]],
    ['id:USD', [1]],
    ['none', [2]],
    ['id:none', [3]],
    ['id:usd', [5]],
  ] as const) {
    const filtered = await queue({ asset });
    expect(filtered.match(/Check r\d/g)).toEqual(ids.map((i) => 'Check r' + i));
    expect(filtered).toContain('fiat:USD (2)');
    expect(filtered).toContain('No asset specified (1)');
  }
  data.lang = 'ja';
  expect(await queue({ asset: 'none' })).toContain('資産の指定なし (1)');
});

it('counts and pages exact assets within a transaction before applying other filters', async () => {
  data.readOnly = true;
  const id = '東京:token & a+b?#';
  data.issues = Array.from({ length: 54 }, (_, i) => ({
    ...problem('a' + i, true, '-3', true),
    asset: i % 2 === 0 ? id : 'other',
    kind: 'missing_price',
    eventIds: ['source'],
  }));
  data.issues.push({ ...problem('foreign'), asset: 'hidden' });
  data.issues.push({
    ...problem('differentKind', true, '-3', true),
    asset: id,
    eventIds: ['source'],
  });
  const params = {
    eventId: 'source',
    kind: 'missing_price',
    asset: 'id:' + id,
    impact: 'amount',
    suggestion: 'yes',
  };
  const html = await queue(params);
  expect(html).toContain('All assets (55)');
  expect(html).toContain('東京:token &amp; a+b?# (28)');
  expect(html).not.toContain('hidden (1)');
  expect(html).toContain(
    'href="/fixes?' +
      new URLSearchParams({ ...params, page: '2' }).toString().replaceAll('&', '&amp;') +
      '"',
  );
  const last = await queue({ ...params, page: '50' });
  expect(last.match(/Check \w+/g)).toEqual(['Check a50', 'Check a52']);
  expect(last).toContain('href="/fixes?eventId=source"');
  data.issues = [];
  const cleared = await queue(params);
  expect(cleared).toContain('東京:token &amp; a+b?# (0)');
  expect(cleared).toContain('No issues match these filters.');
});

it('rejects ambiguous asset queries and keeps stale choices from broadening the review', async () => {
  data.issues = [
    { ...problem('line'), asset: 'a\nb' },
    { ...problem('literal'), asset: 'a\\nb' },
  ];
  expect((await queue({ asset: 'id:a\\nb' })).match(/Check \w+/g)).toEqual(['Check line']);
  expect((await queue({ asset: 'id:a\\\\nb' })).match(/Check \w+/g)).toEqual(['Check literal']);
  expect(await queue({ asset: 'id:unknown' })).toContain('No issues match these filters.');
  expect((await queue({ asset: '' })).match(/Check \w+/g)).toHaveLength(2);
  listOverrides.mockClear();
  for (const asset of [['none', 'id:BTC'], 'id:', 'id:a\nb', 'invalid']) {
    await expect(queue({ asset })).rejects.toThrow(/404/);
  }
  expect(listOverrides).not.toHaveBeenCalled();
});

it('links only verified undos in both directions within a matched pair and preserves distinct notes', async () => {
  const eventId = 'wallet:send';
  const original = {
    id: 'a /# ?東京',
    eventId,
    createdAt: '2025-01-01T00:00:00Z',
    action: { type: 'set_cost_basis', costBasis: '75' },
    note: 'Original sample',
  };
  const undo = (id: string, source = eventId) => ({
    ...original,
    id,
    eventId: source,
    action: { type: 'revoke', overrideId: original.id },
    note: 'Note for ' + id,
  });
  const list = [
    original,
    undo('first'),
    undo('second'),
    undo('rejected'),
    undo('other-leg', 'vault:receive'),
    undo('new'),
    undo('stale'),
  ];
  listOverrides.mockResolvedValue(list);
  data.outcomes = list
    .filter((o) => o.id !== 'new')
    .map((o) => ({
      overrideId: o.id,
      eventId: o.id === 'stale' ? 'vault:receive' : o.eventId,
      status: o === original ? 'revoked' : o.id === 'rejected' ? 'not_applicable' : 'applied',
    }));
  const params = { eventId: 'vault:receive', kind: 'missing_price', asset: 'id:ETH' };
  const html = await queue(params);
  const rows = [...html.matchAll(/<li id="([^"]+)"[^>]*>(.*?)<\/li>/gs)].map(([, id, row]) => ({
    id,
    row: row!,
  }));
  const entry = (note: string) => rows.find((r) => r.row.includes(note))!;
  expect(rows).toHaveLength(7);
  expect(new Set(rows.map((r) => r.id)).size).toBe(7);
  const target = entry('Original sample');
  for (const key of ['first', 'second']) {
    const withdrawal = entry('Note for ' + key);
    expect(withdrawal.row).toContain('href="#' + target.id + '">Original correction');
    expect(target.row).toContain('href="#' + withdrawal.id + '">Withdrawal record');
  }
  expect(html.match(/href="#correction-/g)).toHaveLength(4);
  expect(target.row).not.toContain('Note for');
  expect(html).not.toContain('name="overrideId"');
  data.lang = 'ja';
  expect(await queue(params)).toContain('取り消し前の修正');
  data.unavailable = true;
  expect(await queue({ eventId })).not.toContain('href="#correction-');
});

it('withholds links and undo controls when the calculation assigns the correction ID to another transaction', async () => {
  listOverrides.mockResolvedValue([
    {
      id: 'basis',
      eventId: 'other',
      createdAt: '2025-01-01T00:00:00Z',
      action: { type: 'set_cost_basis', costBasis: '1' },
    },
  ]);
  const html = await queue({ eventId: 'other' });
  expect(html).not.toContain('>Applied<');
  expect(html).not.toContain('name="overrideId"');
  expect(html).not.toContain('href="#correction-');
});

it('keeps the exact saved time, note, status and undo with each entry in newest-first order', async () => {
  const at = '2025-05-09T12:34:56.000Z';
  const eventId = 'deposit-a';
  const note = 'source ' + 'x'.repeat(1800);
  const action = { type: 'set_cost_basis', costBasis: '800' };
  listOverrides.mockResolvedValue([
    { id: 'unconfirmed', eventId, action, note: 'Older note', createdAt: '2025-05-01T11:00:00Z' },
    { id: 'basis', eventId, action, note, createdAt: at },
  ]);
  const html = await queue({ eventId });
  const records = Array.from(
    html.matchAll(/<li id="correction-[^"]+"[^>]*>(.*?)<\/li>/gs),
    (m) => m[1],
  );
  expect(records).toHaveLength(2);
  expect(records[0]).toContain('dateTime="' + at + '"');
  expect(records[0]).toContain(note);
  expect(records[0]).toContain('original currency not recorded');
  expect(records[0]).toContain('>Applied<');
  expect(records[0]).toContain('name="overrideId" value="basis"');
  expect(records[1]).toContain('Older note');
  expect(records[1]).toContain('Status unavailable');
  expect(records[1]).not.toContain('name="overrideId"');
  data.lang = 'ja';
  data.readOnly = true;
  const ja = await queue({ eventId });
  expect(ja).toContain('適用状況を確認できません');
  expect(ja).toContain('元の通貨は未記録');
  expect(ja).not.toContain('name="overrideId"');
});

function balance(id: string, accountId?: string, asset = 'ETH'): Issue {
  return {
    ...problem(id),
    kind: 'negative_balance',
    asset,
    params: { asset, shortfall: '0.5', ...(accountId !== undefined && { accountId }) },
  };
}

it('groups balance warnings by recorded wallet in rank order and keeps literal, pooled and legacy IDs distinct', async () => {
  const links = () =>
    renderToStaticMarkup(createElement(BalanceWalletLinks, { issues: data.issues, lang: 'en' }));
  data.issues = [{ ...problem('other'), params: { accountId: 'private-other' } }];
  expect(links()).toBe('');
  const id = '東京 & +?#';
  data.issues.push(
    balance('first', id),
    balance('pool'),
    balance('literal', 'none'),
    balance('second', id, 'BTC'),
    balance('upper', 'NONE'),
  );
  const html = links();
  expect(html).toContain('Balance warnings by wallet (5)');
  expect(html).not.toContain('private-other');
  expect([...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toEqual(
    ['id:' + id, 'none', 'id:none', 'id:NONE'].map(
      (wallet) => '/fixes?' + new URLSearchParams({ wallet }).toString(),
    ),
  );
  for (const [wallet, expected] of [
    ['id:' + id, ['Check first', 'Check second']],
    ['none', ['Check pool']],
    ['id:none', ['Check literal']],
    ['id:NONE', ['Check upper']],
  ] as const) {
    const result = await queue({ wallet });
    expect(result.match(/Check \w+/g)).toEqual(expected);
    expect(result).toContain('東京 &amp; +?# (2)');
    expect(result).toContain('No wallet recorded (1)');
  }
  data.lang = 'ja';
  expect(await queue({ wallet: 'none' })).toContain('ウォレットの記録なし (1)');
});

it('keeps wallet, asset, source and impact filters together through pagination and a cleared queue', async () => {
  data.readOnly = true;
  const id = 'A=B & +#';
  data.issues = Array.from({ length: 27 }, (_, i) => ({
    ...balance('w' + i, id),
    eventIds: ['source'],
  }));
  data.issues.push(
    balance('unrelated', id),
    { ...balance('other', 'other'), eventIds: ['source'] },
    { ...balance('btc', id, 'BTC'), eventIds: ['source'] },
  );
  const params = {
    eventId: 'source',
    kind: 'negative_balance',
    asset: 'id:ETH',
    wallet: 'id:' + id,
    impact: 'amount',
  };
  const first = await queue(params);
  expect(first).toContain('A=B &amp; +# (28)');
  expect(first).toContain(
    'href="/fixes?' +
      new URLSearchParams({ ...params, page: '2' }).toString().replaceAll('&', '&amp;') +
      '"',
  );
  const last = await queue({ ...params, page: '55' });
  expect(last.match(/Check \w+/g)).toEqual(['Check w25', 'Check w26']);
  expect(last).toContain('href="/fixes?eventId=source"');
  data.issues = [];
  const empty = await queue(params);
  expect(empty).toContain('A=B &amp; +# (0)');
  expect(empty).toContain('No issues match these filters.');
});

it('rejects ambiguous wallet links before lookup and never broadens an unknown wallet selection', async () => {
  data.issues = [balance('line', 'a\nb'), balance('literal', 'a\\nb')];
  expect((await queue({ wallet: 'id:a\\nb' })).match(/Check \w+/g)).toEqual(['Check line']);
  expect((await queue({ wallet: 'id:a\\\\nb' })).match(/Check \w+/g)).toEqual(['Check literal']);
  expect(await queue({ wallet: 'id:missing' })).toContain('No issues match these filters.');
  listOverrides.mockClear();
  for (const wallet of [['none', 'id:a'], 'id:', 'id:a\nb', 'invalid'])
    await expect(queue({ wallet })).rejects.toThrow(/404/);
  expect(listOverrides).not.toHaveBeenCalled();
});

it('takes the ten largest estimates after the other filters and retains their scope', async () => {
  data.readOnly = true;
  const asset = 'ETH & BTC';
  const scoped = (issue: Issue) => ({ ...issue, asset, eventIds: ['batch & 1'] });
  const params = {
    eventId: 'batch & 1',
    asset: 'id:' + asset,
    suggestion: 'yes',
    impact: 'top',
    page: '20',
    junk: 'discard',
  };
  data.issues = [
    problem('outside', true, '-999', true),
    { ...scoped(problem('otherAsset', true, '-888', true)), asset: 'BTC' },
    scoped(problem('manual', true, '-777')),
    ...Array.from({ length: 12 }, (_, i) => scoped(problem('item' + i, true, '-2', true))),
    scoped(problem('unpriced', false, '-1000', true)),
    scoped(problem('review', true, '-0.00', true)),
  ];
  const html = await queue(params);
  expect(html.match(/Check \w+/g)).toEqual(Array.from({ length: 10 }, (_, i) => 'Check item' + i));
  expect(html).toContain('83.3%');
  expect(html).toContain('$20.00');
  expect(html).toContain('$24.00');
  expect(html).toContain('1 with unknown impact');
  for (const target of ['amount', 'unknown', 'target'])
    expect(html).toContain(
      'href="/fixes?eventId=batch+%26+1&amp;asset=id%3AETH+%26+BTC&amp;impact=' +
        target +
        '&amp;suggestion=yes"',
    );
  expect(html).not.toContain('discard');
  expect(html).not.toContain('page=20');
  expect(html).not.toContain('name="overrideId"');
  const targetHtml = await queue({ ...params, impact: 'target' });
  expect(targetHtml.match(/Check \w+/g)).toEqual(
    Array.from({ length: 11 }, (_, i) => 'Check item' + i),
  );
  expect(targetHtml).toContain('91.6%');
  expect(targetHtml).toContain('1 with unknown impact');
  expect(targetHtml).toContain(
    'href="/fixes?eventId=batch+%26+1&amp;asset=id%3AETH+%26+BTC&amp;impact=unknown&amp;suggestion=yes"',
  );
  data.issues = data.issues.slice(4);
  const next = await queue(params);
  expect(next).toContain('Check item10');
  expect(next).toContain('90.9%');
  expect(next).not.toContain('Check item11');
});

it('keeps a way to reach unknown amounts after the last estimate is fixed', async () => {
  data.lang = 'ja';
  data.issues = [problem('unpriced', false), problem('zero', true, '0')];
  const html = await queue({ impact: 'top' });
  expect(html).toContain('href="/fixes?impact=unknown"');
  expect(html).toContain('影響額不明 1件');
  expect(html).not.toContain('100%');
  expect(html).not.toContain('Check unpriced');
  expect(html).not.toContain('Check zero');
});

it('paginates the 90 percent list and recalculates its last page after corrections', async () => {
  data.readOnly = true;
  data.issues = Array.from({ length: 30 }, (_, i) => problem('row' + i));
  const first = await queue({ impact: 'target' });
  expect(first).toContain('href="/fixes?impact=target&amp;page=2"');
  const second = await queue({ impact: 'target', page: '2' });
  expect(second.match(/Check \w+/g)).toEqual(['Check row25', 'Check row26']);
  expect(second).toContain('90%');
  expect(second).toContain('href="/fixes?impact=target"');
  data.issues = data.issues.slice(0, 10);
  const after = await queue({ impact: 'target', page: '2' });
  expect(after.match(/Check \w+/g)).toHaveLength(9);
  expect(after).toContain('Check row0');
  data.lang = 'ja';
  data.issues = [problem('unpriced', false), problem('review', true, '0')];
  const empty = await queue({ impact: 'target' });
  expect(empty).toContain('影響額不明 1件');
  expect(empty).toContain('href="/fixes?impact=unknown"');
  expect(empty).not.toContain('Check unpriced');
  expect(empty).not.toContain('Check review');
});

it('allows withdrawing a dormant spam decision only with matching history and a writable session', async () => {
  listOverrides.mockResolvedValue([
    {
      id: 'spam',
      eventId: 'deposit-a',
      createdAt: '2025-01-01T00:00:00Z',
      action: {
        type: 'mark_spam',
        accountId: 'vault',
        asset: 'XYZ',
        quantity: '0.001',
        receivedAt: '2025-01-01T00:00:00Z',
      },
    },
  ]);
  const render = async () =>
    renderToStaticMarkup(await Fixes({ searchParams: Promise.resolve({}) }));
  const undo = 'name="overrideId" value="spam"';
  expect(await render()).not.toContain(undo);
  data.outcomes = [
    { overrideId: 'spam', eventId: 'deposit-a', status: 'not_applicable', reason: 'spam_return' },
  ];
  expect(await render()).toContain(undo);
  data.readOnly = true;
  expect(await render()).not.toContain(undo);
});

it('filters spam history by source, pairing only same-event undo records without hiding issues', async () => {
  const mark = {
    id: 'flag',
    eventId: 'vault & 2',
    createdAt: '2025-01-01T00:00:00Z',
    action: {
      type: 'mark_spam',
      accountId: 'vault',
      asset: 'XYZ',
      quantity: '1',
      receivedAt: '2024-12-01T00:00:00Z',
    },
    note: 'original flag',
  };
  const undo = {
    ...mark,
    id: 'undo',
    action: { type: 'revoke', overrideId: mark.id },
    note: 'valid undo',
  };
  listOverrides.mockResolvedValue([
    mark,
    undo,
    { ...mark, id: 'other', eventId: 'elsewhere', note: 'second flag' },
    { ...undo, id: 'bad', eventId: 'elsewhere', note: 'wrong target' },
    {
      ...mark,
      id: 'other-fix',
      action: { type: 'set_cost_basis', costBasis: '12' },
      note: 'manual basis',
    },
  ]);
  data.outcomes = [
    { overrideId: 'flag', eventId: mark.eventId, status: 'revoked' },
    { overrideId: 'undo', eventId: mark.eventId, status: 'applied' },
  ];
  data.issues = Array.from({ length: 26 }, (_, i) => ({
    ...problem('case' + i),
    eventIds: [mark.eventId],
  }));
  const params = { eventId: mark.eventId, impact: 'amount', page: '2' };
  const all = await queue(params);
  expect(all).toContain('Review spam decisions (1)');
  expect(all).toContain(
    'href="/fixes?eventId=vault+%26+2&amp;impact=amount&amp;history=spam&amp;page=2#corrections"',
  );
  const filtered = await queue({ ...params, history: 'spam' });
  expect(filtered).toContain(
    'href="/fixes?eventId=vault+%26+2&amp;impact=amount&amp;page=2#corrections"',
  );
  expect(filtered).toContain('Check case25');
  expect(filtered).toContain('name="history" value="spam"');
  expect(filtered).toContain('original flag');
  expect(filtered).toContain('valid undo');
  expect(filtered).toContain('href="#correction-ZmxhZw"');
  expect(filtered).not.toMatch(/manual basis|second flag|wrong target/);
  const inactive = await queue({ ...params, history: 'spam', decision: 'inactive' });
  expect(inactive).toContain('Inactive (1)');
  expect(inactive).toContain('Applied in this calculation (0)');
  expect(inactive).toContain('valid undo');
  expect(inactive).toContain('name="decision" value="inactive"');
  expect(inactive).toContain(
    'href="/fixes?eventId=vault+%26+2&amp;impact=amount&amp;history=spam&amp;decision=applied&amp;page=2#corrections"',
  );
  const empty = await queue({ ...params, history: 'spam', decision: 'applied' });
  expect(empty).toContain('No spam decisions with this status');
  expect(empty).not.toMatch(/original flag|valid undo/);
  expect(empty).toContain('Check case25');

  data.outcomes = [
    { overrideId: 'flag', eventId: mark.eventId, status: 'applied' },
    { overrideId: 'other', eventId: mark.eventId, status: 'applied' },
  ];
  const applied = await queue({ history: 'spam', decision: 'applied' });
  expect(applied).toContain('Applied in this calculation (1)');
  expect(applied).toContain('Status unavailable (1)');
  expect(applied).toContain('original flag');
  expect(applied).toContain('valid undo');
  expect(applied).not.toMatch(/second flag|wrong target|href="#correction-|name="overrideId"/);
  const unknown = await queue({ history: 'spam', decision: 'unknown' });
  expect(unknown).toContain('second flag');
  expect(unknown).not.toMatch(/original flag|wrong target|valid undo/);
  expect(await queue({ history: 'spam', decision: ['applied', 'unknown'] })).toContain(
    'second flag',
  );
  expect(await queue({ decision: 'applied' })).toContain('manual basis');

  data.unavailable = true;
  const stale = await queue({ history: 'spam' });
  expect(stale).toContain('Status unavailable (2)');
  expect(stale).toContain('Applied in this calculation (0)');
  expect(stale).toContain('valid undo');
  expect(stale).toContain('second flag');
  expect(stale).not.toMatch(/wrong target|manual basis|href="#correction-|name="overrideId"/);
  expect(await queue({ history: ['spam', 'spam'] })).toContain('manual basis');
});

it('distinguishes an empty spam view from inaccessible correction history', async () => {
  const filter = { history: 'spam' };
  expect(await queue(filter)).toContain('No spam decisions in this selection.');
  listOverrides.mockRejectedValueOnce(new Error('offline'));
  const failed = await queue(filter);
  expect(failed).toContain('Correction history could not be loaded.');
  expect(failed).not.toContain('No spam decisions');
  data.lang = 'ja';
  expect(await queue(filter)).toContain('選択範囲にスパムの指定履歴はありません。');
});

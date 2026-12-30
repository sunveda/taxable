import { hash } from 'node:crypto';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { SavedReportComparison } from '../../../lib/api-types';
import { ComparisonReports, ComparisonChanges } from './comparison-changes';

it('labels both archived downloads and distinguishes scope and currency from missing zones', () => {
  const html = renderToStaticMarkup(
    createElement(ComparisonReports, {
      result: {
        ...result,
        periods: {
          before: { jurisdiction: 'jp', taxYear: 2024, reportingCurrency: 'JPY' },
          after: {
            jurisdiction: 'us',
            taxYear: 2025,
            reportingCurrency: 'USD',
            timeZone: 'America/Chicago',
          },
        },
      },
      savedAfter: true,
      lang: 'ja',
    }),
  );
  expect(html).toContain('比較元のレポート · 日本 · 2024年分 · JPY');
  expect(html).toContain('比較先のレポート · 米国 · 2025年分 · America/Chicago · USD');
  expect(html).toContain('対象国または対象年が異なります');
  expect(html).toContain('表示通貨が異なります');
  expect(html).not.toContain('タイムゾーンが異なります');
  for (const id of [result.before, result.after])
    expect(html).toContain('/report/saved/' + id + '/download');
});

type Outcomes = NonNullable<SavedReportComparison['correctionOutcomes']>;
const result: SavedReportComparison = {
  before: 'a'.repeat(64),
  after: 'b'.repeat(64),
  changedInputs: ['overrides'],
  changes: [{ path: '/example', change: 'removed', before: 'original' }],
  totalChanges: 1,
  nextOffset: null,
};
const row: Outcomes['rows'][number] = {
  overrideId: 'a&<1>',
  eventId: '<event>',
  before: { status: 'applied', details: true },
  after: { status: 'event_not_found', reason: 'matched_transfer_source', details: true },
};
const changes = { added: 0, removed: 0, changed: 1, rows: [row] };

function render(outcomes?: Outcomes, savedAfter = true, lang: 'en' | 'ja' = 'en') {
  return renderToStaticMarkup(
    createElement(ComparisonChanges, {
      result: { ...result, ...(outcomes && { correctionOutcomes: outcomes }) },
      pathname: '/report/saved/compare',
      query: {},
      offset: '0',
      savedAfter,
      lang,
    }),
  );
}

it('encodes the correction ID and links each saved side to its own evidence', () => {
  const html = render(changes);
  expect(html).toContain('&lt;event&gt;');
  expect(html).toContain('View differences (1 of 1)');
  for (const id of [result.before, result.after]) {
    const side = id === result.before ? 'before' : 'after';
    const other = side === 'before' ? result.after : result.before;
    const anchor = hash('sha256', JSON.stringify([row.overrideId, row.eventId]));
    expect(html).toContain('id="outcome-' + side + '-' + anchor + '"');
    expect(html).toContain(
      '/report/saved/' +
        id +
        '/figures?correction=a%26%3C1%3E&amp;outcome=' +
        encodeURIComponent(side + ':' + other + ':0') +
        '#linked-corrections',
    );
  }
  expect(html).toContain('/example');
});

it('shows the Japanese transfer explanation but never links an unsaved preview', () => {
  const html = render(changes, false, 'ja');
  expect(html).toContain('振替の一部');
  expect(html).toContain('修正の詳細 · 変更前');
  expect(html).not.toContain('/report/saved/' + result.after);
  expect(html).toContain('outcome=preview%3A' + result.after + '%3A0');
  expect(html).not.toContain('id="outcome-after-');
  expect(html).not.toContain('event_not_found');
});

it('distinguishes missing evidence from a missing outcome, with separate preview guidance', () => {
  const outcomes = {
    added: 11,
    removed: 0,
    changed: 0,
    rows: [{ ...row, before: null, after: { status: 'applied' as const, details: false } }],
  };
  const html = render(outcomes);
  expect(html).not.toContain('/figures');
  expect(html).toContain('View differences (1 of 11)');
  expect(html).toContain('Download all changes as JSON');
  expect(render(outcomes, false)).toContain('save this calculation');
});

it('distinguishes unchanged outcomes from reports without a summary', () => {
  const html = render({ ...changes, changed: 0, rows: [] });
  expect(html).toContain('All correction statuses and reasons match');
  expect(html).not.toContain('<details');
  expect(render()).not.toContain('Correction outcomes');
  expect(render()).toContain('original');
});

const america = {
  jurisdiction: 'us',
  taxYear: 2025,
  timeZone: 'America/Chicago',
  reportingCurrency: 'USD',
} as const;

const japan = {
  jurisdiction: 'jp',
  taxYear: 2025,
  timeZone: 'Asia/Tokyo',
  reportingCurrency: 'JPY',
} as const;
it.each(['saved', 'preview', 'replay'])(
  'distinguishes the active workspace from either known %s report period',
  (mode) => {
    const render = (
      before: typeof america | typeof japan | null,
      after: typeof america | typeof japan | null,
      workspace = { jurisdiction: 'jp' as const, taxYear: 2025, timeZone: 'America/Denver' },
      lang: 'en' | 'ja' = 'en',
    ) =>
      renderToStaticMarkup(
        createElement(ComparisonReports, {
          result: { ...result, periods: { before, after } },
          savedAfter: mode === 'saved',
          replay: mode === 'replay',
          workspace,
          lang,
        }),
      );
    for (const html of [
      render(america, japan),
      render(japan, america),
      render(america, null),
      render(null, america),
    ]) {
      expect(html.match(/class="notice workspace-difference"/g)).toHaveLength(1);
      expect(html).toContain('Active workspace · Japan · Tax year 2025');
      expect(html).toContain('United States · Tax year 2025 · America/Chicago · USD');
    }
    const yearOnly = render(
      japan,
      japan,
      { jurisdiction: 'jp', taxYear: 2026, timeZone: 'America/Denver' },
      'ja',
    );
    expect(yearOnly).toContain('作業中の設定 · 日本 · 2026年分 · Asia/Tokyo');
    expect(yearOnly).toContain('日本 · 2025年分 · Asia/Tokyo · JPY');
    for (const html of [render(japan, japan), render(null, null), render(japan, null)]) {
      expect(html).not.toContain('workspace-difference');
    }
  },
);

it.each(['saved', 'preview', 'replay'])(
  'compares recorded zones to the effective workspace zone in a %s comparison',
  (mode) => {
    const render = (
      timeZone: string | null,
      zones: (string | undefined)[],
      lang: 'en' | 'ja' = 'en',
    ) => {
      const [before, after] = zones.map((zone) =>
        zone === undefined
          ? { jurisdiction: america.jurisdiction, taxYear: america.taxYear }
          : { ...america, timeZone: zone },
      );
      return renderToStaticMarkup(
        createElement(ComparisonReports, {
          result: { ...result, periods: { before: before ?? null, after: after ?? null } },
          savedAfter: mode === 'saved',
          replay: mode === 'replay',
          workspace: { jurisdiction: 'us', taxYear: 2025, timeZone },
          lang,
        }),
      );
    };
    const chicago = america.timeZone;
    const ny = 'America/New_York';
    for (const zones of [
      [chicago, chicago],
      [chicago, ny],
      [ny, chicago],
      [undefined, chicago],
      [chicago],
    ]) {
      const html = render(null, zones);
      expect(html.match(/class="notice workspace-difference"/g)).toHaveLength(1);
      expect(html).toContain('Active workspace · United States · Tax year 2025 · America/New_York');
      expect(html).toContain('United States · Tax year 2025 · America/Chicago · USD');
    }
    expect(render('America/Denver', [chicago, chicago], 'ja')).toContain(
      '作業中の設定 · 米国 · 2025年分 · America/Denver',
    );
    expect(render(chicago, [chicago, chicago])).not.toContain('workspace-difference');
    expect(render(null, [ny, undefined])).not.toContain('workspace-difference');
    expect(render(null, ['invalid/zone', undefined])).not.toContain('workspace-difference');
    expect(render(null, [undefined, undefined])).not.toContain('America/New_York');
  },
);

type Difference = SavedReportComparison['changes'][number];
const incomePath = '/summary/reported/miscellaneousIncome';
const changedYen = {
  path: incomePath,
  change: 'modified' as const,
  before: '-1500',
  after: '2500',
};
function renderAmounts(
  changes: Difference[],
  period: SavedReportComparison['periods'] = { before: japan, after: japan },
  mode = 'saved',
  lang: 'en' | 'ja' = 'en',
) {
  return renderToStaticMarkup(
    createElement(ComparisonChanges, {
      result: { ...result, periods: period, changes, totalChanges: changes.length },
      pathname: '/report/saved/compare',
      query: mode === 'replay' ? { lots: 'saved' } : {},
      offset: '0',
      savedAfter: mode === 'saved',
      lang,
    }),
  );
}

it.each(['saved', 'preview', 'replay'])(
  'shows the change from before to after on the four comparable %s yen amounts',
  (mode) => {
    const rows = [
      { ...changedYen, path: '/summary/reported/revenue', before: '2500', after: '4500' },
      { ...changedYen, path: '/summary/reported/necessaryExpenses', before: '4000', after: '2000' },
      changedYen,
      {
        ...changedYen,
        path: '/summary/reported/taxableMiscellaneousIncome',
        before: '0',
        after: '2500',
      },
    ];
    for (const lang of ['en', 'ja'] as const) {
      const html = renderAmounts(rows, undefined, mode, lang);
      expect(html.match(/class="comparison-delta"/g)).toHaveLength(4);
      expect(html).toContain(
        lang === 'en' ? 'Yen changes on this page' : 'このページの円単位の変更',
      );
      for (let i = 1; i <= 4; i++) {
        for (const item of ['yen-change-', 'yen-shortcut-']) {
          expect(html.split('href="#' + item + i + '"')).toHaveLength(2);
          expect(html.split('id="' + item + i + '"')).toHaveLength(2);
        }
      }
      const names =
        lang === 'en'
          ? [
              'Revenue (収入金額)',
              'Necessary expenses (必要経費)',
              'Revenue less necessary expenses',
              'Taxable amount',
            ]
          : ['収入金額', '必要経費', '収入金額から必要経費を差し引いた金額', '課税対象額'];
      const scope = lang === 'en' ? 'Japan · Tax year 2025 · JPY' : '日本 · 2025年分 · JPY';
      const headings = html.match(/<th scope="row".*?<\/th>/g) ?? [];
      expect(headings).toHaveLength(4);
      for (const [i, row] of rows.entries()) {
        const header = headings[i]!;
        expect(header).toContain('>' + names[i] + '<');
        expect(header).toContain('>' + scope + '<');
        expect(header.replaceAll('<wbr/>', '')).toContain('>' + row.path + '<');
      }
      const label = lang === 'en' ? 'After minus before' : '変更後 − 変更前';
      for (const value of ['+¥2,000', '−¥2,000', '+¥4,000', '+¥2,500'])
        expect(html).toContain(label + ' · ' + value);
      expect(html.match(/\/yen-print\?/g)).toHaveLength(mode === 'saved' ? 8 : 4);
    }
  },
);

it('preserves the selected change and absolute positions when a page has one comparable row', () => {
  const html = renderToStaticMarkup(
    createElement(ComparisonChanges, {
      result: {
        ...result,
        periods: { before: japan, after: japan },
        totalChanges: 102,
        nextOffset: null,
        changes: [{ ...changedYen, path: '/summary/ordinaryIncome' }, changedYen],
      },
      pathname: '/report/saved/compare',
      query: {},
      offset: '100',
      selectedChange: 102,
      savedAfter: true,
      lang: 'en',
    }),
  );
  expect(html).toContain('id="selected-change"');
  expect(html).toContain('id="yen-change-102"');
  expect(html).toContain('href="#yen-change-102"');
  expect(html).toContain('href="#yen-shortcut-102"');
  expect(html).not.toContain('yen-change-101');
  const nav = html.match(/<nav class="yen-jumps".*?<\/nav>/)?.[0];
  expect(nav).toContain('Tax year 2025');
  expect(nav).toContain('Revenue less necessary expenses');
  expect(nav).toContain('+¥4,000');
  expect(nav).not.toContain('Taxable amount');
});

it.each(['saved', 'preview', 'replay'])(
  'pairs readable yen with the exact original strings on both sides of a %s change',
  (mode) => {
    for (const lang of ['en', 'ja'] as const) {
      const html = renderAmounts([changedYen], undefined, mode, lang);
      const cells = html.match(/<td role="cell">.*?<\/td>/g) ?? [];
      const values = cells.filter((cell) => cell.includes('comparison-yen-value'));
      expect(values).toHaveLength(2);
      for (const [i, formatted] of ['−¥1,500', '¥2,500'].entries()) {
        const cell = values[i]!;
        const raw = i === 0 ? '-1500' : '2500';
        expect(cell).toContain('class="comparison-yen-value">' + formatted + '</span>');
        expect(cell).toContain('<code>&quot;' + raw + '&quot;</code>');
        if (i === 0 || mode === 'saved') {
          expect(cell).toContain('/yen-print?');
          expect(cell).toContain(' · ' + formatted + ' · ' + raw + ' · ');
        } else expect(cell).not.toContain('/yen-print?');
      }
    }
  },
);

it('keeps sixty digits, leading zero evidence and the sign of a raw negative zero', () => {
  const digits = '9'.repeat(60);
  const html = renderAmounts([{ ...changedYen, before: '-' + digits, after: '-0000' }]);
  expect(html).toContain('>−¥' + digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '</span>');
  expect(html).toContain('class="comparison-yen-value">¥0</span>');
  expect(html).toContain('<code>&quot;-0000&quot;</code>');
});

const gain = {
  change: 'modified' as const,
  path: '/summary/shortTerm/gain',
  before: '1500.00011',
  after: '1500.00010',
};

it.each(['saved', 'preview', 'replay'])(
  'shows exact US term gains, sub-cent differences and evidence on eligible %s sides',
  (mode) => {
    const rows = [gain, { ...gain, path: '/summary/longTerm/gain', before: '-1.2', after: '2.34' }];
    for (const lang of ['en', 'ja'] as const) {
      const html = renderAmounts(rows, { before: america, after: america }, mode, lang);
      expect(html).toContain(lang === 'en' ? 'Short-term gain' : '短期譲渡益');
      expect(html).toContain(lang === 'en' ? 'Long-term gain' : '長期譲渡益');
      expect(html).toContain(lang === 'en' ? 'Before rounding' : '丸め前');
      expect(html).toContain('America/Chicago · USD');
      expect(html).toContain('1,500.00011 USD');
      expect(html).toContain('>−1.2 USD<');
      expect(html).toContain('&quot;1500.00010&quot;');
      const label = lang === 'en' ? 'After minus before' : '変更後 − 変更前';
      expect(html).toContain(label + ' · −0.00001 USD');
      expect(html).toContain(label + ' · +3.54 USD');
      expect(html.match(/\/figures\?/g)).toHaveLength(mode === 'saved' ? 4 : 2);
      expect(html).not.toContain('yen-jumps');
    }
  },
);

it.each(['saved', 'preview', 'replay'])(
  'distinguishes gross proceeds, fees and basis for both US terms in a %s comparison',
  (mode) => {
    for (const [bucket, en, ja] of [
      ['shortTerm', 'Short-term', '短期'],
      ['longTerm', 'Long-term', '長期'],
    ]) {
      const rows = [
        { ...gain, path: '/summary/' + bucket + '/proceeds', before: '999', after: '1000.0010' },
        { ...gain, path: '/summary/' + bucket + '/sellingCosts', before: '0', after: '0.003' },
        { ...gain, path: '/summary/' + bucket + '/costBasis', before: '11', after: '10.998' },
      ];
      for (const lang of ['en', 'ja'] as const) {
        const html = renderAmounts(rows, { before: america, after: america }, mode, lang);
        for (const label of lang === 'en'
          ? ['Gross proceeds', 'Selling costs', 'Cost basis']
          : ['手数料控除前の譲渡価額', '売却手数料', '取得費']) {
          expect(html).toContain(
            [lang === 'en' ? en : ja, label, lang === 'en' ? 'Before rounding' : '丸め前'].join(
              ' · ',
            ),
          );
        }
        expect(html).toContain('1,000.001 USD');
        expect(html).toContain('&quot;1000.0010&quot;');
        for (const delta of ['+1.001', '+0.003', '−0.002']) expect(html).toContain(delta + ' USD');
        expect(html.match(/\/figures\?/g)).toHaveLength(mode === 'saved' ? 6 : 3);
        expect(html).not.toContain('yen-jumps');
      }
      for (const after of [
        null,
        { ...america, taxYear: 2024 },
        { ...america, timeZone: 'UTC' },
        { ...america, reportingCurrency: 'JPY' },
      ]) {
        expect(renderAmounts(rows, { before: america, after }, mode)).not.toContain(
          'comparison-delta',
        );
      }
    }
  },
);

const income = { ...gain, path: '/summary/ordinaryIncome', before: '1500.0049', after: '1500.005' };
const reported = {
  ...gain,
  path: '/summary/reportedOrdinaryIncome',
  before: '1500',
  after: '1500.01',
};

it.each(['saved', 'preview', 'replay'])(
  'separates the exact and saved rounded ordinary income changes for %s',
  (mode) => {
    for (const lang of ['en', 'ja'] as const) {
      const html = renderAmounts(
        [reported, income],
        { before: america, after: america },
        mode,
        lang,
      );
      const sections = html.match(/<nav class="us-jumps".*?<\/nav>/g);
      expect(sections).toHaveLength(1);
      const heading = lang === 'en' ? 'Ordinary income' : '通常所得';
      const exact = lang === 'en' ? 'Before rounding' : '丸め前';
      const rounded = lang === 'en' ? 'After rounding' : '丸め後';
      expect(sections![0]).toContain(heading);
      for (const [label, amount, index] of [
        [rounded, '+0.01', 1],
        [exact, '+0.0001', 2],
      ] as const) {
        expect(sections![0]).toContain(
          '<span>' + label + '</span> <strong>' + amount + ' USD</strong>',
        );
        expect(sections![0]).toContain('href="#us-change-' + index + '"');
        expect(html).toContain('href="#us-shortcut-' + index + '"');
        expect(html).toContain(heading + ' · ' + label);
        expect(html).toContain(' · ' + amount + ' USD</span>');
      }
      expect(html).toContain('1,500.0049 USD');
      expect(html).toContain('&quot;1500.005&quot;');
      const sides = mode === 'saved' ? 2 : 1;
      expect(html.match(/figures\?path=%2Fsummary%2FordinaryIncome/g)).toHaveLength(sides * 2);
      expect(html.match(/#reported-ordinary-income/g)).toHaveLength(sides);
    }
  },
);

it('uses only the saved ordinary income amounts that changed, even on a single-row page', () => {
  const periods = { before: america, after: america };
  const exact = renderAmounts([{ ...income, before: '1.004', after: '1.003' }], periods);
  expect(exact).toContain('−0.001 USD');
  expect(exact).not.toContain('After rounding');
  const rounded = renderAmounts([{ ...reported, before: '4.11', after: '4.10' }], periods);
  expect(rounded).toContain('−0.01 USD');
  expect(rounded).not.toContain('Before rounding');
  for (const after of [
    null,
    { ...america, timeZone: 'UTC' },
    { ...america, taxYear: 2024 },
    { ...america, reportingCurrency: 'JPY' },
  ]) {
    expect(renderAmounts([income, reported], { before: america, after })).not.toContain('us-jumps');
  }
  expect(
    renderAmounts(
      [
        { ...income, after: 1 },
        { ...income, path: income.path + '/0' },
        { ...reported, before: '1.001' },
        { ...reported, after: '1e3' },
      ],
      periods,
    ),
  ).not.toContain('comparison-delta');
});

it.each(['saved', 'preview', 'replay'])(
  'groups %s shortcuts by US holding period and links back to each exact difference',
  (mode) => {
    const rows = [
      { ...gain, path: '/summary/longTerm/sellingCosts', before: '0', after: '1.02' },
      { ...gain, path: '/summary/ordinaryIncome' },
      gain,
      { ...gain, path: '/summary/shortTerm/costBasis', before: '3.00', after: '3' },
      { ...gain, path: '/summary/shortTerm/proceeds', before: '2', after: '4' },
      { ...gain, path: '/summary/longTerm/gain', before: null },
    ];
    for (const lang of ['en', 'ja'] as const) {
      const html = renderAmounts(rows, { before: america, after: america }, mode, lang);
      const sections = html.match(/<nav class="us-jumps".*?<\/nav>/g);
      expect(sections).toHaveLength(3);
      const [short, long, ordinary] = sections!;
      expect(ordinary).toContain('us-change-2');
      expect(short).toContain(lang === 'en' ? 'Short-term' : '短期');
      expect(short).toContain(lang === 'en' ? 'Gross proceeds' : '手数料控除前の譲渡価額');
      expect(short).toContain('−0.00001 USD');
      expect(short).toContain('>0 USD<');
      expect(short).not.toContain('us-change-1"');
      expect(long).toContain(lang === 'en' ? 'Selling costs' : '売却手数料');
      expect(long).toContain('+1.02 USD');
      expect(long).not.toContain('us-change-3');
      for (const n of [1, 2, 3, 4, 5]) {
        for (const prefix of ['us-change-', 'us-shortcut-']) {
          expect(html.split('id="' + prefix + n + '"')).toHaveLength(2);
          expect(html.split('href="#' + prefix + n + '"')).toHaveLength(2);
        }
      }
      expect(html).not.toContain('us-change-6');
      expect(html).toContain(lang === 'en' ? 'Back to USD changes' : '米ドルの変更一覧に戻る');
    }
  },
);

it('preserves US change positions and the selected row on later pages', () => {
  const html = renderToStaticMarkup(
    createElement(ComparisonChanges, {
      result: {
        ...result,
        periods: { before: america, after: america },
        totalChanges: 102,
        nextOffset: null,
        changes: [{ ...gain, path: '/summary/ordinaryIncome' }, gain],
      },
      pathname: '/report/saved/compare',
      query: {},
      offset: '100',
      selectedChange: 102,
      savedAfter: true,
      lang: 'en',
    }),
  );
  expect(html).toContain('id="selected-change"');
  expect(html).toContain('id="us-change-102" tabindex="-1"');
  expect(html).toContain('href="#us-shortcut-102"');
  expect(html).toContain('href="#us-change-101"');
  const nav = html.match(/<nav class="us-jumps".*?<\/nav>/g);
  expect(nav).toHaveLength(2);
  expect(nav![1]).toContain('Ordinary income');
  expect(nav![0]).toContain('Tax year 2025');
  expect(nav![0]).toContain('America/Chicago');
  expect(nav![0]).not.toContain('Long-term');
  expect(
    renderAmounts([gain], { before: america, after: { ...america, taxYear: 2024 } }),
  ).not.toContain('us-jumps');
  expect(renderAmounts([changedYen])).not.toContain('us-jumps');
});

it('keeps exact signs and all digits across the supported gain range', () => {
  const compare = (before: string, after: string) =>
    renderAmounts([{ ...gain, before, after }], { before: america, after: america });
  const digits = '9'.repeat(60) + '.' + '9'.repeat(120);
  const integer = ('1' + '9'.repeat(60)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  expect(compare('-' + digits, digits)).toContain('+' + integer + '.' + '9'.repeat(119) + '8 USD');
  expect(compare('0', '0.' + '0'.repeat(119) + '1')).toContain('+0.' + '0'.repeat(119) + '1 USD');
  expect(compare('-0.00', '0')).toContain('After minus before · 0 USD');
});

it('does not compare incompatible periods or substitute form, missing or nondecimal gains', () => {
  const periods = { before: america, after: america };
  for (const after of [
    null,
    { ...america, taxYear: 2024 },
    { ...america, timeZone: 'America/New_York' },
    { ...america, reportingCurrency: 'JPY' },
    { ...america, jurisdiction: 'jp' as const },
  ]) {
    const html = renderAmounts([gain], { before: america, after });
    expect(html).not.toContain('comparison-delta');
    expect(html).toContain('/figures?');
  }
  for (const both of [
    { ...america, taxYear: 2027 },
    { ...america, taxYear: 2025.5 },
    { ...america, timeZone: 'broken' },
    { ...america, timeZone: '' },
  ])
    expect(renderAmounts([gain], { before: both, after: both })).not.toContain(
      'comparison-us-value',
    );
  const rows: Difference[] = [
    { ...gain, path: '/summary/form8949/0/gain' },
    { ...gain, path: '/summary/shortTerm/proceeds/net' },
    { ...gain, path: '/summary/shortTerm/netProceeds' },
    { ...gain, path: '/summary/disposals/proceeds' },
    { ...gain, path: '/summary/form8949Totals/partI/costBasis' },
    { change: 'added', path: gain.path, after: '42' },
    { change: 'removed', path: gain.path, before: '42' },
  ];
  for (const bad of [
    undefined,
    null,
    42,
    ' 1',
    '+1',
    '1.',
    '1e5',
    '1'.repeat(61),
    '0.' + '1'.repeat(121),
  ])
    rows.push({ ...gain, before: bad }, { ...gain, after: bad });
  expect(renderAmounts(rows, periods)).not.toContain('comparison-delta');
});

it('uses the compared year even when the active year differs', () => {
  const older = { ...japan, taxYear: 2024 };
  const html = renderAmounts([changedYen], { before: older, after: older });
  expect(html).toContain('Japan · Tax year 2024 · JPY');
  expect(html).not.toContain('Tax year 2025');
});

it('retains the last digit when two whole-yen inputs have a 61-digit difference', () => {
  const digits = '9'.repeat(60);
  const show = (before: string, after: string) => renderAmounts([{ ...changedYen, before, after }]);
  const total = '1' + '9'.repeat(59) + '8';
  expect(show('-' + digits, digits)).toContain('+¥' + total.replace(/\B(?=(\d{3})+(?!\d))/g, ','));
  expect(show('9007199254740993', '9007199254740992')).toContain('−¥1');
  expect(show('-0', '0')).toContain('After minus before · ¥0');
});

it('skips incomplete, mixed or unsupported periods and preserves individual links', () => {
  for (const after of [
    null,
    { ...japan, taxYear: 2024 },
    { ...japan, jurisdiction: 'us' as const },
    { ...japan, reportingCurrency: 'USD' },
    { ...japan, timeZone: 'UTC' },
    { ...japan, timeZone: '' },
  ]) {
    const html = renderAmounts([changedYen], { before: japan, after });
    expect(html).not.toContain('comparison-delta');
    expect(html).not.toContain('comparison-amount-name');
    expect(html).not.toContain('comparison-yen-value');
    expect(html).not.toContain('yen-jumps');
    expect(html).toContain(result.before + '/yen-print?');
  }
  const withoutZone = { jurisdiction: 'jp', taxYear: 2025, reportingCurrency: 'JPY' } as const;
  for (const both of [
    withoutZone,
    { ...japan, taxYear: 2100 },
    { ...japan, taxYear: 2025.5 },
    { ...japan, timeZone: 'UTC' },
  ])
    expect(renderAmounts([changedYen], { before: both, after: both })).not.toContain(
      'comparison-delta',
    );
});

it('does not invent differences for added, removed, unrelated or malformed values', () => {
  const rows: Difference[] = [
    { change: 'added', path: incomePath, after: '1' },
    { change: 'removed', path: incomePath, before: '1' },
    { ...changedYen, path: incomePath + '/extra' },
    { ...changedYen, path: '/summary/expenses' },
  ];
  for (const value of [null, 0, {}, '', '1.2', '1e4', ' 7', '8'.repeat(61)]) {
    rows.push({ ...changedYen, before: value }, { ...changedYen, after: value });
  }
  expect(renderAmounts(rows)).not.toContain('comparison-delta');
  expect(renderAmounts(rows)).not.toContain('comparison-amount-name');
  expect(renderAmounts(rows)).not.toContain('yen-jumps');
});

it.each(['saved', 'preview', 'replay'])(
  'targets whole-yen worksheet rows only on verified sides of a %s comparison',
  (mode) => {
    const jp = { jurisdiction: 'jp', taxYear: 2025, reportingCurrency: 'JPY' } as const;
    const fields = [
      'revenue',
      'necessaryExpenses',
      'miscellaneousIncome',
      'taxableMiscellaneousIncome',
    ];
    function show(periods?: SavedReportComparison['periods']) {
      const changes = [...fields, 'unknown', 'revenue/extra', 'revenue?path=other'].map(
        (field) => ({
          path: '/summary/reported/' + field,
          change: 'modified' as const,
          before: '-120',
          after: '0',
        }),
      );
      changes.push({
        path: '/summary/reported/revenue',
        change: 'modified',
        before: '1.5',
        after: '1e3',
      });
      return renderToStaticMarkup(
        createElement(ComparisonChanges, {
          result: { ...result, ...(periods ? { periods } : {}), changes, totalChanges: 108 },
          pathname: '/report/saved/compare',
          query: mode === 'replay' ? { lots: 'saved' } : {},
          offset: '100',
          savedAfter: mode === 'saved',
          lang: 'en',
        }),
      );
    }
    const html = show({ before: jp, after: jp });
    expect(html.match(/\/yen-print\?/g)).toHaveLength(mode === 'saved' ? 8 : 4);
    for (const field of fields) {
      const path = '/summary/reported/' + field;
      for (const side of ['before', 'after'] as const) {
        const other = side === 'before' ? result.after : result.before;
        const origin = mode === 'saved' ? side : mode;
        const href =
          '/report/saved/' +
          result[side] +
          '/yen-print?path=' +
          encodeURIComponent(path) +
          '&amp;comparison=' +
          encodeURIComponent(origin + ':' + other + ':100') +
          '#yen-' +
          field;
        expect(html.includes(href)).toBe(side === 'before' || mode === 'saved');
      }
    }
    expect(show()).not.toContain('/yen-print');
    expect(
      show({ before: { ...jp, reportingCurrency: 'USD' }, after: { ...jp, jurisdiction: 'us' } }),
    ).not.toContain('/yen-print');
    const mixed = show({ before: jp, after: null });
    expect(mixed).toContain(result.before + '/yen-print');
    expect(mixed).not.toContain(result.after + '/yen-print');
  },
);

it.each([true, false])(
  'links each subtotal only on the archived sides (both saved: %s)',
  (savedAfter) => {
    const paths = [
      '/summary/longTerm/sellingCosts',
      '/summary/form8949Totals/partI/gain',
      '/summary/income/staking',
      '/summary/expenses',
      '/summary/disposals/proceeds',
      '/summary/reportedOrdinaryIncome',
      '/summary/unknown',
    ];
    const html = renderToStaticMarkup(
      createElement(ComparisonChanges, {
        result: {
          ...result,
          changes: paths.map((path) => ({
            path,
            change: 'modified' as const,
            before: '111',
            after: '112',
          })),
          totalChanges: paths.length,
        },
        pathname: '/report/saved/compare',
        query: {},
        offset: '0',
        savedAfter,
        lang: 'en',
      }),
    );
    for (const id of [result.before, result.after]) {
      for (const path of paths) {
        const rounded = path === '/summary/reportedOrdinaryIncome';
        const origin = !savedAfter ? 'preview' : id === result.before ? 'before' : 'after';
        const other = id === result.before ? result.after : result.before;
        const pointer =
          encodeURIComponent(rounded ? '/summary/ordinaryIncome' : path) +
          '&amp;comparison=' +
          encodeURIComponent(origin + ':' + other + ':0' + (rounded ? ':rounded' : '')) +
          (rounded ? '#reported-ordinary-income' : '');
        expect(
          html.includes(
            'id="changed-' + (id === result.before ? 'before' : 'after') + '-' + path + '"',
          ),
        ).toBe((id === result.before || savedAfter) && path !== '/summary/unknown');
        const href = '/report/saved/' + id + '/figures?path=' + pointer;
        expect(html.includes(href)).toBe(
          (id === result.before || savedAfter) && path !== '/summary/unknown',
        );
      }
    }
  },
);

it.each(['en', 'ja'] as const)(
  'labels mobile values and keeps long records and lists on their original side in %s',
  (lang) => {
    const token = 'x'.repeat(165);
    const html = renderToStaticMarkup(
      createElement(ComparisonChanges, {
        result: {
          ...result,
          changes: [
            { path: '/income/0', change: 'added', after: { id: token, amount: '0.00000001' } },
            { path: '/notes', change: 'removed', before: [token] },
            { path: '/example', change: 'modified', before: null, after: false },
          ],
          totalChanges: 3,
        },
        pathname: '/report/saved/compare',
        query: {},
        offset: '0',
        savedAfter: true,
        lang,
      }),
    );
    expect(html).toContain('aria-labelledby="changed-outputs"');
    expect(html.match(/role="columnheader"/g)).toHaveLength(3);
    expect(html.match(/role="rowheader"/g)).toHaveLength(3);
    expect(html.match(/class="comparison-label" aria-hidden="true"/g)).toHaveLength(6);
    expect(html).toContain(
      lang === 'en'
        ? 'View record (2 fields) · After · /income/0'
        : 'レコードを表示（2項目） · 変更後 · /income/0',
    );
    expect(html).toContain(
      lang === 'en'
        ? 'View list (1 item) · Before · /notes'
        : 'リストを表示（1件） · 変更前 · /notes',
    );
    expect(html.split(token)).toHaveLength(3);
    expect(html).toContain('0.00000001');
    expect(html).toContain('<code>null</code>');
    expect(html).toContain('<code>false</code>');
  },
);

it('labels unknown impact separately from matches and cautions against assuming a fix', () => {
  const issueCounts = {
    beforeOnly: 3,
    both: 2,
    afterOnly: 1,
    unknownBefore: 4,
    unknownAfter: 1,
    becameKnown: 2,
    becameUnknown: 0,
  };
  const render = (lang: 'en' | 'ja', counts?: typeof issueCounts) =>
    renderToStaticMarkup(
      createElement(ComparisonReports, {
        result: { ...result, ...(counts && { issueCounts: counts }) },
        savedAfter: lang === 'ja',
        lang,
      }),
    );
  expect(render('en')).not.toContain('Fix queue comparison');
  const preview = render('en', issueCounts);
  expect(preview).toContain('Before only 3 · Both 2 · After only 1');
  expect(preview).toContain('4 → 1');
  expect(preview).toContain('impact became known for 2 and unknown for 0');
  expect(preview).toContain('may still need attention');
  expect(render('ja', issueCounts)).toContain('解決済みとは限りません');
  expect(render('ja', { ...issueCounts, beforeOnly: 0 })).not.toContain('解決済みとは限りません');
});

it('links to exact archived ranks and keeps preview ranks read-only', () => {
  const queue = {
    ...result,
    issueCounts: {
      beforeOnly: 0,
      afterOnly: 0,
      both: 1,
      unknownBefore: 1,
      unknownAfter: 0,
      becameKnown: 1,
      becameUnknown: 0,
    },
    issueChanges: [
      {
        kind: 'missing_price',
        asset: 'BTC',
        eventIds: ['event<&>'],
        before: { rank: 12, impactKnown: false },
        after: { rank: 3, impactKnown: true },
      },
    ],
  };
  const render = (savedAfter: boolean, replay = false) =>
    renderToStaticMarkup(
      createElement(ComparisonReports, {
        result: queue,
        savedAfter,
        replay,
        expandIssues: true,
        offset: '50',
        lang: 'en',
      }),
    );
  expect(render(true)).toContain(result.before + '/issues?rank=12');
  expect(render(true)).toContain(result.after + '/issues?rank=3');
  expect(render(true)).toContain('<details open');
  expect(render(true)).toContain('id="issue-before-12"');
  expect(render(true)).toContain('id="issue-after-3"');
  expect(decodeURIComponent(render(true))).toContain('fromIssue=12:before:' + result.after + ':50');
  expect(decodeURIComponent(render(true))).toContain('fromIssue=3:after:' + result.before + ':50');
  expect(decodeURIComponent(render(false))).toContain(
    'fromIssue=12:preview:' + result.after + ':50',
  );
  expect(decodeURIComponent(render(false, true))).toContain(
    'fromIssue=12:replay:' + result.after + ':50',
  );
  expect(render(false)).toContain('Current calculation #3');
  expect(render(false)).not.toContain(result.after + '/issues');
  expect(render(false)).toContain('event&lt;&amp;&gt;');
});

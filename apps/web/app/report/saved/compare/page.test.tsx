import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import CompareReports from './page';
import { comparisonReturn, issueReturn } from '../comparison-return';

const { compareSavedReports } = vi.hoisted(() => ({ compareSavedReports: vi.fn() }));
vi.mock('../../../../lib/backend', () => ({
  getBackend: () => ({ mode: 'api', compareSavedReports }),
}));
vi.mock('../../../../lib/session', () => ({
  getSession: async () => ({
    userId: 'owner',
    lang: 'en',
    jurisdiction: 'us',
    taxYear: 2025,
    timeZone: 'America/Denver',
  }),
}));

const before = 'a'.repeat(64);
const after = 'b'.repeat(64);

async function renderPage(offset: string) {
  return renderToStaticMarkup(
    await CompareReports({ searchParams: Promise.resolve({ before, after, offset }) }),
  );
}

it('uses the selected workspace zone even when both saved reports agree', async () => {
  const period = { jurisdiction: 'us', taxYear: 2025, timeZone: 'America/Chicago' };
  compareSavedReports.mockResolvedValueOnce({
    before,
    after,
    periods: { before: period, after: period },
    changedInputs: [],
    changes: [],
    nextOffset: null,
    totalChanges: 0,
  });
  const html = await renderPage('0');
  expect(html).toContain('Active workspace · United States · Tax year 2025 · America/Denver');
  expect(html).not.toContain('The reporting time zone changed.');
});

it('reverses a partial final page without changing its position', async () => {
  compareSavedReports.mockResolvedValue({
    before,
    after,
    changedInputs: [],
    nextOffset: null,
    totalChanges: 51,
    changes: [{ path: '/summary/ordinaryIncome', change: 'modified', before: '2', after: '3' }],
  });
  const html = await renderPage('50');
  expect(html).toContain('Changed output values (51 of 51)');
  expect(html.match(/<nav /g)).toHaveLength(1);
  expect(html).toContain('offset=0#changed-outputs');
  expect(html).toContain(
    'href="/report/saved/compare?before=' + after + '&amp;after=' + before + '&amp;offset=50"',
  );
});

it.each([
  [50, 0],
  [51, 50],
  [100, 50],
])('recovers to the last nonempty page of %i changes', async (totalChanges, lastOffset) => {
  compareSavedReports.mockResolvedValue({
    before,
    after,
    changedInputs: [],
    changes: [],
    nextOffset: null,
    totalChanges,
  });
  const html = await renderPage('9999999999');
  expect(html).toContain('No changes on this page.');
  expect(html).toContain(
    'href="/report/saved/compare?before=' +
      before +
      '&amp;after=' +
      after +
      '&amp;offset=' +
      lastOffset +
      '#changed-outputs">Go to the last page of changes',
  );
  expect(html).not.toContain('Previous changes');
});

it('keeps both reports on direct jumps and omits the offset from the complete file', async () => {
  compareSavedReports.mockResolvedValue({
    before,
    after,
    changedInputs: [],
    nextOffset: 150,
    totalChanges: 229,
    changes: Array.from({ length: 50 }, (_, i) => ({
      path: '/amount/' + i,
      change: 'added',
      after: i,
    })),
  });
  const html = await renderPage('100');
  const commands = html.split('<pre class="verification-commands">')[1]!.split('</pre>')[0]!;
  expect(commands).toContain('svdt-' + before + '.json');
  expect(commands).toContain('svdt-' + after + '.json');
  expect(commands).toContain('svdt-comparison-' + before + '-' + after + '.json');
  expect(commands).toContain('check-report-comparison');
  expect(commands).toContain(before + ' ' + after);
  expect(commands).not.toContain('offset');
  expect(html).toContain('Changed output values (101–150 of 229)');
  const pair = 'before=' + before + '&amp;after=' + after;
  const [top = '', bottom = ''] = html.split('</table>');
  expect(top.indexOf('<nav')).toBeLessThan(top.indexOf('<table'));
  for (const section of [top, bottom]) {
    expect(section).toContain('<nav class="comparison-pages" aria-labelledby="changed-outputs">');
    for (const offset of [0, 50, 150, 200])
      expect(section).toContain(
        'href="/report/saved/compare?' + pair + '&amp;offset=' + offset + '#changed-outputs"',
      );
  }
  expect(html).toContain('href="/report/saved/compare/download?' + pair + '"');
});

it('hides navigation and attachments when the response identifies a different report', async () => {
  compareSavedReports.mockResolvedValue({
    before: after,
    after: before,
    changedInputs: [],
    nextOffset: null,
    totalChanges: 0,
    changes: [],
  });
  const html = await renderPage('0');
  expect(html).toContain('role="alert"');
  expect(html).not.toContain('/download');
  expect(html).not.toContain('Reverse comparison');
});

it('shows no navigation for identical reports even for an out-of-range position', async () => {
  compareSavedReports.mockResolvedValue({
    before,
    after,
    changedInputs: [],
    nextOffset: null,
    totalChanges: 0,
    changes: [],
  });
  const html = await renderPage('200');
  expect(html).toContain('The output values are identical.');
  expect(html).not.toContain('Previous changes');
  expect(html).not.toContain('page of changes');
  expect(html).not.toContain('comparison-pages');
});

it.each([
  [1, 0],
  [50, 0],
  [51, 50],
  [101, 100],
])('focuses change %i on the page at offset %i', async (n, offset) => {
  compareSavedReports.mockResolvedValue({
    before,
    after,
    changedInputs: [],
    totalChanges: 101,
    nextOffset: offset === 100 ? null : offset + 50,
    changes: Array.from({ length: Math.min(50, 101 - offset) }, (_, i) => ({
      path: '/test/' + (offset + i),
      change: 'added',
      after: i,
    })),
  });
  const jump = async (change: string) =>
    renderToStaticMarkup(
      await CompareReports({ searchParams: Promise.resolve({ before, after, change }) }),
    );
  const html = await jump(String(n));
  expect(compareSavedReports).toHaveBeenLastCalledWith('owner', before, after, String(offset));
  expect(html).toContain('action="/report/saved/compare#selected-change"');
  expect(html).toContain('pattern="[1-9][0-9]{0,9}"');
  expect(html).toContain('name="before" value="' + before + '"');
  expect(html).toContain('name="after" value="' + after + '"');
  expect(html.match(/id="selected-change"/g)).toHaveLength(1);
  expect(html).toContain(
    'id="selected-change" tabindex="-1"><span class="change-position">#' +
      n +
      ' </span><code>/test/' +
      (n - 1) +
      '</code>',
  );
  if (n === 101) expect(await jump('102')).toContain('There is no change with this number.');
});

it('rejects ambiguous and invalid jump requests before reading a comparison', async () => {
  compareSavedReports.mockClear();
  for (const q of [
    { change: '1', offset: '0' },
    { change: ['1', '2'] },
    { change: '0' },
    { change: '1.2' },
    { change: '01' },
    { change: '1.0' },
    { change: '1e2' },
    { change: '10000000000' },
    { change: '-3' },
  ]) {
    const html = renderToStaticMarkup(
      await CompareReports({ searchParams: Promise.resolve({ before, after, ...q }) }),
    );
    expect(html).toContain('role="alert"');
  }
  expect(compareSavedReports).not.toHaveBeenCalled();
});

it.each(['first', 'c'.repeat(64)])(
  'returns to the original selected report at %s even after reversing or paging',
  async (cursor) => {
    const trace = async (reversed: boolean) => {
      const [left, right] = reversed ? [after, before] : [before, after];
      const marker = (reversed ? 'after.' : 'before.') + cursor;
      const swapped = (reversed ? 'before.' : 'after.') + cursor;
      compareSavedReports.mockReset().mockResolvedValue({
        before: left,
        after: right,
        changedInputs: [],
        changes: [{ path: '/test', change: 'added', after: 1 }],
        totalChanges: 101,
        nextOffset: 50,
      });
      const html = renderToStaticMarkup(
        await CompareReports({
          searchParams: Promise.resolve({
            before: left,
            after: right,
            history: marker,
            change: '1',
          }),
        }),
      );
      expect(compareSavedReports).toHaveBeenCalledExactlyOnceWith('owner', left, right, '0');
      expect(html).toContain(
        'href="/report/saved?before=' +
          before +
          (cursor === 'first' ? '' : '&amp;cursor=' + cursor) +
          '">Back to report selection</a>',
      );
      const pair = 'before=' + left + '&amp;after=' + right;
      expect(html).toContain(
        'href="/report/saved/compare?' +
          pair +
          '&amp;history=' +
          marker +
          '&amp;offset=50#changed-outputs"',
      );
      expect(html).toContain('name="history" value="' + marker + '"');
      expect(html).toContain(
        'href="/report/saved/compare?before=' +
          right +
          '&amp;after=' +
          left +
          '&amp;offset=0&amp;history=' +
          swapped +
          '"',
      );
      expect(html).toContain('href="/report/saved/compare/download?' + pair + '"');
    };
    await trace(false);
    await trace(true);
  },
);

it('does not reflect malformed or repeated history markers into comparison controls', async () => {
  const pair = { before, after, changedInputs: [], changes: [], totalChanges: 0, nextOffset: null };
  for (const history of [
    'before.https://invalid.example',
    'after.first.extra',
    'after.first.us.2008',
    'before.first.all.all',
    'after.first.us.2025.extra',
    'before.first.jp.2025&offset=9',
    'before.first.unknown.2024',
    'before.' + before.slice(1),
    'other.first',
    ['before.first', 'after.first'],
  ]) {
    compareSavedReports.mockResolvedValueOnce(pair);
    const html = renderToStaticMarkup(
      await CompareReports({ searchParams: Promise.resolve({ before, after, history }) }),
    );
    expect(html).toContain('href="/report/saved">Saved reports</a>');
    expect(html).not.toContain('history=');
    expect(html).not.toContain('Back to report selection');
  }
  compareSavedReports.mockResolvedValueOnce({ ...pair, after: before });
  const stale = renderToStaticMarkup(
    await CompareReports({
      searchParams: Promise.resolve({ before, after, history: 'after.first' }),
    }),
  );
  expect(stale).not.toContain('Back to report selection');
});

const selectedPages = [
  'before.first',
  'after.' + 'c'.repeat(64),
  'before.' + 'c'.repeat(64) + '.all.2025',
  'before.' + 'c'.repeat(64) + '.all.2025.newest',
];
it.each(selectedPages)(
  'retains the selected history page %s across amounts, issues and outcomes',
  async (history) => {
    compareSavedReports.mockReset().mockResolvedValue({
      before,
      after,
      changedInputs: [],
      nextOffset: null,
      totalChanges: 51,
      changes: [
        { path: '/summary/reportedOrdinaryIncome', change: 'changed', before: '1', after: '2' },
      ],
      correctionOutcomes: {
        added: 0,
        removed: 0,
        changed: 1,
        rows: [
          {
            overrideId: 'fix',
            eventId: 'event',
            before: { status: 'applied', details: true },
            after: { status: 'event_not_found', details: true },
          },
        ],
      },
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
          eventIds: ['event'],
          before: { rank: 12, impactKnown: false },
          after: { rank: 3, impactKnown: true },
        },
      ],
    });
    const html = renderToStaticMarkup(
      await CompareReports({
        searchParams: Promise.resolve({ before, after, history, offset: '50' }),
      }),
    );
    const urls = Array.from(
      html.matchAll(/href="([^"]+)"/g),
      (m) => new URL(m[1]!.replaceAll('&amp;', '&'), 'https://example.test'),
    );
    for (const [side, id, rank] of [
      ['before', before, 12],
      ['after', after, 3],
    ] as const) {
      const param = (key: string) =>
        urls
          .find(
            (u) => u.pathname.startsWith('/report/saved/' + id + '/') && u.searchParams.has(key),
          )
          ?.searchParams.get(key);
      const base =
        '/report/saved/compare?before=' +
        before +
        '&after=' +
        after +
        '&offset=50&history=' +
        history;
      expect(comparisonReturn(param('comparison'), id, '/summary/ordinaryIncome')?.href).toBe(
        base + '#changed-' + side + '-/summary/reportedOrdinaryIncome',
      );
      expect(issueReturn(param('fromIssue'), id, 12)?.href).toBe(
        base + '&issues=open#issue-' + side + '-' + rank,
      );
      expect(
        comparisonReturn(param('outcome'), id, { id: 'fix', eventId: 'event' })?.href,
      ).toContain(base + '&outcomes=open#outcome-' + side + '-');
    }
  },
);

it('rejects malformed history suffixes and does not attach saved history to previews', () => {
  const path = '/summary/ordinaryIncome';
  for (const suffix of [
    '',
    'before.',
    'before.first~after.first',
    'after.first&offset=1',
    'before.first.extra',
    'before.first.all.all.oldest.extra',
    'before.first.jp.2025.desc',
    'before.first.us.2025.',
    'before.first.all.all',
    'before.https://example.org',
    'unknown.first',
  ]) {
    expect(comparisonReturn('before:' + after + ':0~' + suffix, before, path)).toBeUndefined();
  }
  for (const mode of ['replay', 'preview']) {
    expect(comparisonReturn(mode + ':' + after + ':0~before.first', before, path)).toBeUndefined();
  }
});

it.each([
  ['jp.all', 'jurisdiction=jp'],
  ['all.all.oldest', 'order=oldest'],
  ['jp.2024.newest', 'jurisdiction=jp&amp;taxYear=2024&amp;order=newest'],
  ['all.2025', 'taxYear=2025'],
  ['us.2024', 'jurisdiction=us&amp;taxYear=2024'],
])('returns to filtered history after a reversal with %s', async (suffix, query) => {
  compareSavedReports.mockReset().mockResolvedValue({
    before,
    after,
    changedInputs: [],
    changes: [],
    totalChanges: 0,
    nextOffset: null,
  });
  const history = 'after.first.' + suffix;
  const html = renderToStaticMarkup(
    await CompareReports({ searchParams: Promise.resolve({ before, after, history }) }),
  );
  expect(html).toContain('href="/report/saved?before=' + after + '&amp;' + query + '"');
  expect(html).toContain('&amp;history=before.first.' + suffix + '"');
  expect(compareSavedReports).toHaveBeenCalledExactlyOnceWith('owner', before, after, '0');
});

import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import SavedQueue from './page';

const { downloadSavedCalculation, savedSource } = vi.hoisted(() => ({
  downloadSavedCalculation: vi.fn(),
  savedSource: vi.fn(),
}));
vi.mock('../../../../../lib/backend', () => ({
  getBackend: () => ({ mode: 'api', downloadSavedCalculation, savedSource }),
}));
vi.mock('../../../../../lib/session', () => ({
  getSession: async () => ({ userId: 'owner', lang: 'en' }),
}));

const id = 'a'.repeat(64);
const issue = {
  id: 'original<&>',
  kind: 'missing_price',
  asset: 'BTC',
  taxYear: 2025,
  impactKnown: true,
  impact: { min: '1.20', max: '1.2345678' },
  eventIds: ['match'],
};
const report = {
  provenance: { reportId: id },
  reportingCurrency: 'JPY',
  rulePack: { id: 'jp' },
  taxYear: 2025,
  timeZone: 'Asia/Tokyo',
  issues: [issue, { ...issue, id: 'second', impactKnown: false, eventIds: [] }],
  transferMatches: [{ transferId: 'match', withdrawalId: 'a', depositId: 'b/&' }],
};
const source = {
  eventId: 'b/&',
  sha256: 'c'.repeat(64),
  filename: 'test.csv',
  sourceRows: { header: ['amount'], rows: [{ line: 7, fields: ['0.98765'] }] },
};
function serve(value: unknown) {
  downloadSavedCalculation.mockResolvedValue({ json: async () => value });
}
beforeEach(() => {
  vi.resetAllMocks();
  serve(report);
  savedSource.mockResolvedValue(source);
});
async function view(query: Record<string, string | string[]> = {}, reportId = id) {
  return renderToStaticMarkup(
    await SavedQueue({
      params: Promise.resolve({ id: reportId }),
      searchParams: Promise.resolve(query),
    }),
  );
}
it('preserves saved rank, currency and precision, with no automatic CSV read', async () => {
  const first = await view();
  expect(downloadSavedCalculation).toHaveBeenCalledWith('owner', id, true);
  expect(first).toContain('Japan · Tax year 2025');
  expect(first).toContain('Asia/Tokyo · JPY');
  expect(first).toContain('Issue 1 of 2');
  expect(first).toContain('original&lt;&amp;&gt;');
  expect(first).toContain('1.20 – 1.2345678 JPY');
  expect(first).toContain('issues?rank=2');
  expect(first).toContain('source=2#saved-rows');
  const last = await view({ rank: '2' });
  expect(last).toContain('Impact unknown');
  expect(last).toContain('No transaction');
  expect(last).not.toContain('1.2345678');
  expect(last).toContain('issues?rank=1');
  expect(savedSource).not.toHaveBeenCalled();
});
it('identifies each transfer leg and keeps the issue and comparison when changing sources', async () => {
  const fromIssue = '1:before:' + 'b'.repeat(64) + ':50';
  const query = '&amp;fromIssue=' + encodeURIComponent(fromIssue) + '#saved-rows';
  const list = await view({ fromIssue });
  expect(list).toContain('Source 1 of 2 · Transfer withdrawal');
  expect(list).toContain('Source 2 of 2 · Transfer deposit');
  expect(list).not.toContain('Next source');
  expect(savedSource).not.toHaveBeenCalled();
  savedSource.mockResolvedValueOnce(null);
  const first = await view({ fromIssue, source: '1' });
  expect(first).toContain('No archived CSV');
  expect(first).toContain('Matched transfer · <code>match</code>');
  expect(first).toContain('issues?rank=1&amp;source=2' + query + '">Next source');
  expect(first).not.toContain('Previous source');
  const second = await view({ fromIssue, source: '2' });
  expect(second).toContain('issues?rank=1&amp;source=1' + query + '">Previous source');
  expect(second).not.toContain('Next source');
  expect(second).toContain('Source 2 of 2 · Transfer deposit · <code>b/&amp;</code></h2>');
  expect(savedSource.mock.calls).toEqual([
    ['owner', id, 'a'],
    ['owner', id, 'b/&'],
  ]);
});
it('keeps the first source position and never labels a direct event as a correction', async () => {
  serve({ ...report, issues: [{ ...issue, eventIds: ['b/&', 'b/&'] }] });
  const html = await view({ source: '1' });
  expect(html).toContain('Source 1 of 1 · Source transaction');
  expect(html).not.toMatch(/Matched transfer|Next source|Previous source|Direct correction/);
  expect(await view({ source: '2' })).toContain('role="alert"');
  expect(savedSource).toHaveBeenCalledTimes(1);
});
it('looks up only the selected transfer leg and binds the evidence to the same report', async () => {
  const html = await view({ rank: '1', source: '2' });
  expect(savedSource).toHaveBeenCalledWith('owner', id, 'b/&');
  expect(html).toContain('0.98765');
  expect(html).toContain(id + '/source-evidence?eventId=b%2F%26&amp;version=2');
  expect(html).toContain(id + '/download?verify=1');
  expect(html).toMatch(/check-issue-source .* [a-f0-9]{64} 1 2 [a-f0-9]{64}/);
  expect(html).toContain('-v2.json');
  for (const bad of [{ ...source, eventId: 'a' }, { ...source, sha256: 'x' }, null]) {
    savedSource.mockResolvedValueOnce(bad);
    const unavailable = await view({ source: '2' });
    expect(unavailable).toContain('No archived CSV');
    expect(unavailable).not.toMatch(/source-evidence|0.98765|check-issue-source/);
  }
});
it('returns to the original saved side or pinned preview across source, pager and jump links', async () => {
  const other = 'b'.repeat(64);
  for (const origin of ['before', 'after', 'preview', 'replay']) {
    const fromIssue = '2:' + origin + ':' + other + ':50';
    const first = await view({ rank: '1', source: '2', fromIssue });
    const target =
      origin === 'before' || origin === 'after'
        ? '/report/saved/compare?before=' +
          (origin === 'before' ? id : other) +
          '&amp;after=' +
          (origin === 'after' ? id : other)
        : '/report/saved/' + id + '/preview?after=' + other;
    expect(first).toContain(
      'href="' +
        target +
        '&amp;offset=50' +
        (origin === 'replay' ? '&amp;lots=saved' : '') +
        '&amp;issues=open#issue-' +
        (origin === 'after' ? 'after' : 'before') +
        '-2"',
    );
    const param = '&amp;fromIssue=' + encodeURIComponent(fromIssue);
    expect(first).toContain('source=2' + param + '#saved-rows');
    expect(first).toContain('issues?rank=2' + param);
    expect(first).toContain('name="fromIssue" value="' + fromIssue + '"');
    expect(await view({ rank: '2', fromIssue })).toContain('issues?rank=1' + param);
  }
});
it('drops malformed return context without following external URLs or reading another report', async () => {
  const token = 'before:' + 'b'.repeat(64) + ':0';
  for (const fromIssue of [
    ['1:' + token],
    '1:https://example.org',
    '0:' + token,
    '3:' + token,
    '01:' + token,
    '1:' + token + ':rounded',
    '1:' + token + '#bad',
    '1:unknown:' + id + ':0',
    '1:after:invalid:0',
  ]) {
    const html = await view({ fromIssue });
    expect(html).toContain('Issue 1 of 2');
    expect(html).not.toMatch(/fromIssue|Back to compared issue|example.org|issues=open/);
  }
  expect(downloadSavedCalculation.mock.calls.every(([, reportId]) => reportId === id)).toBe(true);
  expect(savedSource).not.toHaveBeenCalled();
});
it('rejects invalid indices, unrelated reports and missing archives before reading any CSV', async () => {
  for (const rank of ['', '0', '-1', '01', '1.5', '3', ['1', '1']]) {
    expect(await view({ rank })).toContain('role="alert"');
    expect(await view({ source: rank })).toContain('role="alert"');
  }
  expect(await view({ rank: '2', source: '1' })).toContain('role="alert"');
  serve({ ...report, provenance: { reportId: 'b'.repeat(64) } });
  expect(await view({ source: '1' })).toContain('role="alert"');
  downloadSavedCalculation.mockRejectedValueOnce(new Error('private'));
  expect(await view({ source: '1' })).toContain('role="alert"');
  serve({ ...report, issues: [] });
  expect(await view()).toContain('No issues were recorded');
  expect(await view({ rank: '1' })).toContain('role="alert"');
  expect(savedSource).not.toHaveBeenCalled();
});

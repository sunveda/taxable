import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import SavedReports from './page';

const { listSavedCalculations, getSession } = vi.hoisted(() => ({
  listSavedCalculations: vi.fn(),
  getSession: vi.fn(),
}));
vi.mock('../../../lib/backend', () => ({
  getBackend: () => ({ mode: 'api', listSavedCalculations }),
}));
vi.mock('../../../lib/session', () => ({ getSession }));

const first = 'a'.repeat(64);
const second = 'b'.repeat(64);
const third = 'c'.repeat(64);
const row = { id: first, jurisdiction: 'us', taxYear: 2025, savedAt: '2026-01-01T00:15:00Z' };
it.each(['en', 'ja'])(
  'uses recorded zones for the selected baseline and each option in %s',
  async (lang) => {
    getSession.mockResolvedValue({ lang, userId: 'owner', timeZone: 'America/Denver' });
    listSavedCalculations.mockReset().mockResolvedValue({
      data: [
        { ...row, timeZone: 'America/Chicago' },
        { ...row, id: second },
        { ...row, id: third, timeZone: 'invalid' },
      ],
      nextCursor: third,
    });
    const html = await renderToStaticMarkup(
      await SavedReports({ searchParams: Promise.resolve({ before: first }) }),
    );
    expect(html.match(/US · 2025 · America\/Chicago/g)).toHaveLength(2);
    expect(html.split(lang === 'ja' ? 'タイムゾーン不明' : 'Time zone unavailable')).toHaveLength(
      3,
    );
    expect(html).not.toContain('America/Denver');
    expect(html).not.toContain('invalid');
    expect(html).toContain('after=' + second + '&amp;history=before.first');
    expect(html.match(/ UTC<\/time>/g)).toHaveLength(3);
    expect(html).toContain('cursor=' + third + '&amp;before=' + first);
    expect(listSavedCalculations).toHaveBeenCalledTimes(1);
  },
);
it('never borrows a zone from the current page for an earlier baseline', async () => {
  getSession.mockResolvedValue({ lang: 'en', userId: 'owner', timeZone: 'Asia/Tokyo' });
  listSavedCalculations.mockReset().mockResolvedValue({
    data: [{ ...row, id: second, timeZone: 'America/Chicago' }],
    nextCursor: null,
  });
  const html = await renderToStaticMarkup(
    await SavedReports({ searchParams: Promise.resolve({ before: first, cursor: first }) }),
  );
  expect(html.match(/US · 2025 · America\/Chicago/g)).toHaveLength(1);
  expect(html).toContain(
    'before=' + first + '&amp;after=' + second + '&amp;history=before.' + first,
  );
  expect(listSavedCalculations).toHaveBeenCalledExactlyOnceWith('owner', first, first, {});
});
it.each(['en', 'ja'])('keeps the selected period while paging in %s', async (lang) => {
  getSession.mockResolvedValue({ lang, userId: 'owner', timeZone: 'America/Denver' });
  const render = async (baseline: unknown) => {
    listSavedCalculations.mockReset().mockResolvedValue({
      data: [{ ...row, id: second, timeZone: 'America/Chicago' }],
      nextCursor: third,
      baseline,
    });
    const html = await renderToStaticMarkup(
      await SavedReports({ searchParams: Promise.resolve({ before: first, cursor: first }) }),
    );
    expect(listSavedCalculations).toHaveBeenCalledExactlyOnceWith('owner', first, first, {});
    return html;
  };
  const selected = { ...row, jurisdiction: 'jp', taxYear: 2024, timeZone: 'Asia/Tokyo' };
  const html = await render(selected);
  expect(html).toContain('JP · 2024 · Asia/Tokyo');
  expect(html).toContain(
    'before=' + first + '&amp;after=' + second + '&amp;history=before.' + first,
  );
  expect(html).toContain('cursor=' + third + '&amp;before=' + first);
  expect(html).not.toContain('America/Denver');
  for (const missing of [null, { ...selected, id: third }]) {
    const fallback = await render(missing);
    expect(fallback).not.toContain('Asia/Tokyo');
    expect(fallback).toContain(
      lang === 'ja' ? '比較元のレポートを確認できません。' : 'The before report is unavailable.',
    );
    expect(fallback).not.toContain('/saved/compare?');
    expect(fallback).toContain('href="/report/saved?cursor=' + third + '"');
    expect(fallback).toContain('/report/saved?before=' + second);
  }
});

it.each(['en', 'ja'])(
  'can return to the first page with a selection or clear it in place in %s',
  async (lang) => {
    getSession.mockResolvedValue({ lang, userId: 'owner' });
    const reset = lang === 'ja' ? '比較元の選択を解除' : 'Clear before report';
    const back = lang === 'ja' ? '最初のページへ' : 'First page';
    async function render(before?: string, cursor?: string, baseline?: unknown) {
      listSavedCalculations.mockReset().mockResolvedValue({ data: [], nextCursor: null, baseline });
      return renderToStaticMarkup(
        await SavedReports({
          searchParams: Promise.resolve({ ...(before && { before }), ...(cursor && { cursor }) }),
        }),
      );
    }
    const selected = await render(first, second, row);
    expect(selected).toContain('href="/report/saved?cursor=' + second + '">' + reset + '</a>');
    expect(selected).toContain('href="/report/saved?before=' + first + '">' + back + '</a>');
    const legacy = await render(first, second);
    expect(legacy).toContain('href="/report/saved?before=' + first + '">' + back + '</a>');
    const missing = await render(first, second, null);
    expect(missing).toContain('href="/report/saved">' + back + '</a>');
    expect(missing).not.toContain(first);
    expect(missing).not.toContain(reset);
    const start = await render(first);
    expect(start).not.toContain(back);
    expect(start).toContain('href="/report/saved">' + reset + '</a>');
    const clear = await render();
    expect(clear).not.toContain(back);
    expect(clear).not.toContain(reset);
  },
);

it.each(['en', 'ja'])(
  'keeps filters when paging or choosing another report in %s',
  async (lang) => {
    getSession.mockResolvedValue({ lang, userId: 'owner' });
    const filters = { jurisdiction: 'us', taxYear: 2025 };
    const response = {
      data: [{ ...row, id: second }],
      nextCursor: third,
      filters,
      baseline: { ...row, jurisdiction: 'jp', taxYear: 2024 },
    };
    listSavedCalculations.mockReset().mockResolvedValue(response);
    const query = { jurisdiction: 'us', taxYear: '2025', cursor: first };
    const html = renderToStaticMarkup(
      await SavedReports({ searchParams: Promise.resolve({ ...query, before: first }) }),
    );
    expect(listSavedCalculations).toHaveBeenCalledExactlyOnceWith('owner', first, first, filters);
    expect(html).toContain('JP · 2024');
    expect(html).toContain('name="before" value="' + first + '"');
    expect(html).not.toContain('name="cursor"');
    const suffix = '&amp;jurisdiction=us&amp;taxYear=2025';
    expect(html).toContain('cursor=' + third + '&amp;before=' + first + suffix);
    expect(html).toContain('/report/saved?before=' + first + suffix + '"');
    expect(html).toContain('/report/saved?cursor=' + first + suffix + '"');
    expect(html).toContain('history=before.' + first + '.us.2025');
    expect(html).toContain('href="/report/saved?before=' + first + '"');
    const clear = renderToStaticMarkup(
      await SavedReports({ searchParams: Promise.resolve(query) }),
    );
    expect(clear).toContain('before=' + second + '&amp;cursor=' + first + suffix);
  },
);

it.each(['newest', 'oldest'])(
  'keeps %s order while paging, selecting a report and comparing',
  async (order) => {
    getSession.mockResolvedValue({ userId: 'owner', lang: 'en' });
    const filters = { order, jurisdiction: 'us' };
    listSavedCalculations.mockReset().mockResolvedValue({
      filters,
      data: [{ ...row, id: second }],
      nextCursor: third,
      baseline: row,
    });
    const render = async (before?: string) =>
      renderToStaticMarkup(
        await SavedReports({
          searchParams: Promise.resolve({ ...filters, cursor: first, ...(before && { before }) }),
        }),
      );
    const html = await render(first);
    expect(listSavedCalculations).toHaveBeenCalledExactlyOnceWith('owner', first, first, filters);
    expect(html).toContain('name="order"');
    expect(html).toContain('history=before.' + first + '.us.all.' + order);
    const suffix = '&amp;jurisdiction=us&amp;order=' + order;
    expect(html).toContain('cursor=' + third + '&amp;before=' + first + suffix);
    expect(html).toContain('href="/report/saved?before=' + first + suffix + '"');
    expect(await render()).toContain('before=' + second + '&amp;cursor=' + first + suffix);
  },
);

it.each(['en', 'ja'])(
  'offers the previous page with the current selection and filters in %s',
  async (lang) => {
    getSession.mockResolvedValue({ userId: 'owner', lang });
    const filters = { jurisdiction: 'us', taxYear: 2025, order: 'newest' };
    const label = lang === 'ja' ? '前の50件' : 'Previous 50 reports';
    const render = async (previousCursor?: string, cursor = second) => {
      listSavedCalculations.mockReset().mockResolvedValue({
        data: [{ ...row, id: third }],
        baseline: row,
        filters,
        previousCursor,
        nextCursor: null,
      });
      return renderToStaticMarkup(
        await SavedReports({
          searchParams: Promise.resolve({ ...filters, taxYear: '2025', before: first, cursor }),
        }),
      );
    };
    const html = await render(third);
    expect(html).toContain(label);
    expect(html).toContain(
      'href="/report/saved?cursor=' +
        third +
        '&amp;before=' +
        first +
        '&amp;jurisdiction=us&amp;taxYear=2025&amp;order=newest"',
    );
    expect(await render()).not.toContain(label);
    expect(await render('invalid')).not.toContain(label);
    expect(await render(second)).not.toContain(label);
    expect(await render(third, '')).not.toContain(label);
  },
);

it('requires confirmed chronological order and rejects visibly reversed results', async () => {
  getSession.mockResolvedValue({ userId: 'owner', lang: 'en' });
  const render = async (response: unknown) => {
    listSavedCalculations.mockReset().mockResolvedValue(response);
    return renderToStaticMarkup(
      await SavedReports({ searchParams: Promise.resolve({ order: 'newest' }) }),
    );
  };
  const filters = { order: 'newest' };
  const later = { ...row, id: second, savedAt: '2026-12-01T00:15:00Z' };
  for (const result of [
    { data: [] },
    { filters: { order: 'oldest' }, data: [row] },
    { filters, data: [row, later] },
  ]) {
    const html = await render(result);
    expect(html).toContain('role="alert"');
    expect(html).not.toContain('/download');
  }
  expect(await render({ filters, data: [later, row] })).toContain('/download');
  expect(await render({ filters, data: [] })).toContain('No saved reports yet.');
});

it('rejects invalid or repeated archive filters before making a request', async () => {
  getSession.mockResolvedValue({ userId: 'owner', lang: 'en' });
  listSavedCalculations.mockReset();
  for (const params of [
    { order: ['newest', 'oldest'] },
    { order: 'desc' },
    { jurisdiction: 'uk' },
    { jurisdiction: ['us', 'jp'] },
    { taxYear: ['2024', '2025'] },
    { taxYear: ' 2025' },
    { taxYear: '2008' },
    { taxYear: '2101' },
    { taxYear: '2025.0' },
  ]) {
    const html = renderToStaticMarkup(
      await SavedReports({ searchParams: Promise.resolve(params) }),
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('Clear filters');
  }
  expect(listSavedCalculations).not.toHaveBeenCalled();
});

it('distinguishes an empty filtered archive from an API which did not apply the filters', async () => {
  getSession.mockResolvedValue({ userId: 'owner', lang: 'en' });
  const filters = { jurisdiction: 'jp' };
  const render = async (result: unknown) => {
    listSavedCalculations
      .mockReset()
      .mockResolvedValue({ nextCursor: null, ...(result as object) });
    return renderToStaticMarkup(
      await SavedReports({ searchParams: Promise.resolve({ ...filters, taxYear: '' }) }),
    );
  };
  expect(await render({ filters, data: [] })).toContain('No saved reports match these filters.');
  for (const result of [
    { data: [] },
    { filters: { ...filters, taxYear: 2024 }, data: [] },
    { filters, data: [row] },
  ]) {
    const html = await render(result);
    expect(html).toContain('role="alert"');
    expect(html).not.toContain('/download');
    expect(html).not.toContain('No saved reports');
  }
});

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
  expect(html).toContain('before=' + first + '&amp;after=' + second);
  expect(listSavedCalculations).toHaveBeenCalledExactlyOnceWith('owner', first, first);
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
    expect(listSavedCalculations).toHaveBeenCalledExactlyOnceWith('owner', first, first);
    return html;
  };
  const selected = { ...row, jurisdiction: 'jp', taxYear: 2024, timeZone: 'Asia/Tokyo' };
  const html = await render(selected);
  expect(html).toContain('JP · 2024 · Asia/Tokyo');
  expect(html).toContain('before=' + first + '&amp;after=' + second);
  expect(html).toContain('cursor=' + third + '&amp;before=' + first);
  expect(html).not.toContain('America/Denver');
  for (const missing of [null, { ...selected, id: third }]) {
    const fallback = await render(missing);
    expect(fallback).not.toContain('Asia/Tokyo');
    expect(fallback).toContain(
      lang === 'ja' ? '比較元のレポートを確認できません。' : 'The before report is unavailable.',
    );
    expect(fallback).not.toContain('/saved/compare?');
    expect(fallback).toContain('/report/saved?before=' + second);
  }
});

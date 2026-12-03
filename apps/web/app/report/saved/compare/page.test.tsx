import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import CompareReports from './page';

const { compareSavedReports } = vi.hoisted(() => ({ compareSavedReports: vi.fn() }));
vi.mock('../../../../lib/backend', () => ({
  getBackend: () => ({ mode: 'api', compareSavedReports }),
}));
vi.mock('../../../../lib/session', () => ({
  getSession: async () => ({ userId: 'owner', lang: 'en' }),
}));

const before = 'a'.repeat(64);
const after = 'b'.repeat(64);

async function renderPage(offset: string) {
  return renderToStaticMarkup(
    await CompareReports({ searchParams: Promise.resolve({ before, after, offset }) }),
  );
}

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
      '">Go to the last page of changes',
  );
  expect(html).not.toContain('Previous changes');
});

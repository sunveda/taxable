import { expect, it, vi } from 'vitest';
import { GET } from './route';

const { downloadSavedComparison } = vi.hoisted(() => ({ downloadSavedComparison: vi.fn() }));
vi.mock('../../../../../lib/backend', () => ({ getBackend: () => ({ downloadSavedComparison }) }));
vi.mock('../../../../../lib/session', () => ({
  getSession: async () => ({ userId: 'owner', lang: 'en' }),
}));

it('rejects a paged response from an API that ignores the download option', async () => {
  const before = 'a'.repeat(64);
  const after = 'b'.repeat(64);
  const page = new ReadableStream({
    start(controller) {
      controller.enqueue(
        new TextEncoder().encode(JSON.stringify({ before, after, changes: [], nextOffset: 50 })),
      );
    },
    cancel: () => new Promise<void>(() => {}),
  });
  downloadSavedComparison.mockResolvedValue(new Response(page));
  const response = await GET(
    new Request(`http://localhost/report/saved/compare/download?before=${before}&after=${after}`),
  );
  expect(downloadSavedComparison).toHaveBeenCalledWith('owner', before, after);
  expect(response.status).toBe(502);
  expect(response.headers.get('Content-Disposition')).toBeNull();
  expect(await response.text()).toContain('continue reviewing the changes page by page');
});

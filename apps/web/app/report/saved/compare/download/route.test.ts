import { expect, it, vi } from 'vitest';
import { GET } from './route';

const { downloadSavedComparison } = vi.hoisted(() => ({ downloadSavedComparison: vi.fn() }));
vi.mock('../../../../../lib/backend', () => ({ getBackend: () => ({ downloadSavedComparison }) }));
vi.mock('../../../../../lib/session', () => ({ getSession: async () => ({ userId: 'owner' }) }));

it('rejects a paged response from an API that ignores the download option', async () => {
  const before = 'a'.repeat(64);
  const after = 'b'.repeat(64);
  downloadSavedComparison.mockResolvedValue(
    Response.json({ before, after, changes: [], nextOffset: 50 }),
  );
  const response = await GET(
    new Request(`http://localhost/report/saved/compare/download?before=${before}&after=${after}`),
  );
  expect(downloadSavedComparison).toHaveBeenCalledWith('owner', before, after);
  expect(response.status).toBe(502);
  expect(response.headers.get('Content-Disposition')).toBeNull();
  expect(await response.text()).toBe('');
});

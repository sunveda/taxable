import { hash } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { GET } from './route';

const { getStatementSource } = vi.hoisted(() => ({ getStatementSource: vi.fn() }));
vi.mock('../../../../lib/session', () => ({
  getSession: async () => ({ userId: 'current-user', lang: 'en' }),
}));
vi.mock('../../../../lib/backend', () => ({
  getBackend: () => ({ mode: 'api', getStatementSource }),
}));

it.each([null, '0'.repeat(64)])(
  'withholds unverified source bytes when the digest is %s',
  async (digest) => {
    const headers = new Headers();
    if (digest) headers.set('X-Content-SHA256', digest);
    getStatementSource.mockResolvedValue(new Response('unexpected source bytes', { headers }));
    const id = '00000000-0000-4000-8000-000000000001';
    const result = await GET(new Request('http://localhost/'), { params: Promise.resolve({ id }) });
    expect(getStatementSource).toHaveBeenCalledWith('current-user', id);
    expect(result.status).toBe(502);
    expect(result.headers.has('Content-Disposition')).toBe(false);
    expect(await result.text()).toBe('The file checksum does not match the saved statement.');
  },
);

it('withholds a different CSV even when the service supplies its matching digest', async () => {
  const bytes = 'another original CSV';
  getStatementSource.mockResolvedValueOnce(
    new Response(bytes, {
      headers: { 'X-Content-SHA256': hash('sha256', bytes) },
    }),
  );
  const id = '00000000-0000-4000-8000-000000000001';
  const response = await GET(new Request('http://localhost/?sha256=' + '0'.repeat(64)), {
    params: Promise.resolve({ id }),
  });
  expect(response.status).toBe(502);
  expect(response.headers.has('Content-Disposition')).toBe(false);
});

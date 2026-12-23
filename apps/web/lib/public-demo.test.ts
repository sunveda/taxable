import { afterEach, expect, it, vi } from 'vitest';
import { GET } from '../app/transactions/export/route';
import { getBackend } from './backend';
import { getSession } from './session';

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ cookies: async () => new Map() }));

const settings = {
  SVDT_API_URL: 'https://synthetic.invalid',
  SVDT_API_KEY: 'fixture-only-key',
  SVDT_USER_ID: 'private-example',
};
function runtime(lambda?: string, packaged?: string) {
  vi.stubEnv('AWS_LAMBDA_FUNCTION_NAME', lambda);
  vi.stubEnv('SVDT_PUBLIC_DEMO', packaged);
  for (const key of Object.keys(settings)) vi.stubEnv(key, undefined);
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each([
  ['AWS', 'svdt-taxable-web', undefined],
  ['packaged server', undefined, '1'],
] as const)(
  'keeps the %s demo read-only and refuses any private user configuration',
  async (_name, lambda, packaged) => {
    runtime(lambda, packaged);
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    expect(getBackend()).toMatchObject({ mode: 'demo', readOnly: true });
    expect((await getSession()).userId).toBe('demo');
    const download = () => GET(new Request('http://localhost/transactions/export'));
    expect((await download()).headers.get('content-disposition')).toContain(
      'svdt-demo-ledger.json',
    );
    for (const mask of [1, 2, 3, 4, 5, 6, 7]) {
      for (const [index, [key, value]] of Object.entries(settings).entries())
        vi.stubEnv(key, mask & (1 << index) ? value : undefined);
      const message = 'The public demo cannot use private API settings.';
      expect(() => getBackend()).toThrow(new Error(message));
      await expect(getSession()).rejects.toThrow(new Error(message));
      await expect(download()).rejects.toThrow(new Error(message));
    }
    expect(request).not.toHaveBeenCalled();
  },
);

it('retains writable local samples and a private configured API outside the public package', async () => {
  runtime();
  expect(getBackend()).toMatchObject({ mode: 'demo', readOnly: false });
  for (const [key, value] of Object.entries(settings)) vi.stubEnv(key, value);
  expect(getBackend()).toMatchObject({ mode: 'api', readOnly: false });
  expect((await getSession()).userId).toBe(settings.SVDT_USER_ID);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { publicRevision } from './check-public-revision.mjs';
import { checkDeployment } from './check-deployment.mjs';

const url = 'http://localhost:3000';
const page = (backend = 'demo', calculation = 'ready') =>
  `<html><body data-svdt-backend="${backend}" data-svdt-calculation="${calculation}"><h1>Overview</h1></body></html>`;
const html = (body) =>
  new globalThis.Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } });

for (const mode of ['demo', 'api']) {
  test(`checks each page using ${mode}`, async () => {
    const paths = [];
    await checkDeployment(url, mode, async (target, options) => {
      paths.push(target.pathname);
      assert.equal(options.redirect, 'manual');
      return html(page(mode));
    });
    assert.deepEqual(paths, ['/', '/import', '/report']);
  });
}

test('rejects invalid modes before fetching', async () => {
  await assert.rejects(checkDeployment(url, 'unknown', assert.fail), /demo or api/);
});

for (const [name, response, error] of [
  ['a redirect', () => new globalThis.Response(null, { status: 302 }), /HTTP 302/],
  ['a gateway error', () => new globalThis.Response(null, { status: 504 }), /HTTP 504/],
  ['plain text', () => new globalThis.Response(page()), /HTML/],
  ['a different backend', () => html(page('api')), /expected demo/],
  ['a generic success page', () => html('<html><body><h1>OK</h1></body></html>'), /expected demo/],
  ['a failed calculation', () => html(page('demo', 'failed')), /calculation/],
  ['an incomplete stream', () => html(page().split('</h1>')[0]), /rendering/],
]) {
  test(`rejects ${name} even if the other pages work`, async () => {
    await assert.rejects(
      checkDeployment(url, 'demo', async ({ pathname }) =>
        pathname === '/report' ? response() : html(page()),
      ),
      error,
    );
  });
}

test('an API deployment cannot silently fall back to sample data', async () => {
  await assert.rejects(
    checkDeployment(url, 'api', async () => html(page())),
    /expected api/,
  );
});

test('public checks require a read-only demo on every page', async () => {
  const marked = page().replace('<body ', '<body data-svdt-access="read-only" ');
  await checkDeployment(url, 'public-demo', async () => html(marked));
  for (const invalid of [
    page(),
    marked.replace('read-only', 'writable'),
    marked.replace('backend="demo"', 'backend="api"'),
  ]) {
    await assert.rejects(
      checkDeployment(url, 'public-demo', async ({ pathname }) =>
        html(pathname === '/import' ? invalid : marked),
      ),
      /\/import .*?(read-only|expected demo)/,
    );
  }
});

test('returns only the inspected revision for a public function', () => {
  for (const names of [[], ['PORT', 'SVDT_PUBLIC_DEMO']]) {
    assert.equal(
      publicRevision(JSON.stringify({ readable: true, names, revision: 'a-b-c' })),
      'a-b-c',
    );
  }
});

test('any private setting blocks the upload without printing configuration', () => {
  for (const name of ['SVDT_API_URL', 'SVDT_API_KEY', 'SVDT_USER_ID']) {
    const input = JSON.stringify({
      readable: true,
      names: ['SENSITIVE_SAMPLE', name],
      revision: 'a-b-c',
    });
    assert.throws(() => publicRevision(input), {
      message: 'Remove private API settings from the public web function before deployment.',
    });
  }
});

test('missing, unreadable and malformed configuration cannot authorize an upload', () => {
  const config = { readable: true, names: [], revision: 'a-b-c' };
  for (const change of [
    { readable: false },
    { readable: undefined },
    { names: null },
    { names: [42] },
    { revision: undefined },
    { revision: 'a b' },
    { revision: '' },
  ])
    assert.throws(() => publicRevision(JSON.stringify({ ...config, ...change })), /Cannot verify/);
  assert.throws(() => publicRevision('SENSITIVE_SAMPLE'), {
    message: 'Invalid Lambda configuration response.',
  });
});

const publicPage = page().replace('<body ', '<body data-svdt-access="read-only" ');
const serve =
  (markup, path = '/import') =>
  async ({ pathname }) =>
    html(pathname === path ? publicPage.replace('</body>', markup + '</body>') : publicPage);

for (const [path, markup] of [
  ['/', '<input type="file" name="private-sample">'],
  ['/import', '<form><input hidden TYPE = FiLe disabled></form>'],
  ['/report', "<input data-note='>' type='f&#105;le'>"],
]) {
  test(`rejects a file picker on ${path} despite read-only markers`, async () => {
    await assert.rejects(checkDeployment(url, 'public-demo', serve(markup, path)), {
      message: path + ' contains a file input in public demo mode',
    });
  });
}

test('allows local uploads and ignores inert markup in public page text', async () => {
  await checkDeployment(url, 'demo', serve('<input type=file>'));
  await checkDeployment(
    url,
    'public-demo',
    serve(
      '<!-- <input type=file> --><script>const text = "<input type=file>"</script>' +
        '<p>&lt;input type=file&gt;</p><input data-type="file" type="text">',
    ),
  );
});

test('requires real body markers and a rendered heading, not examples inside scripts', async () => {
  const fake = '<script>const sample = `' + publicPage + '`;</script>';
  for (const incomplete of ['<body><h1>Title</h1>', publicPage.replace('<h1>Overview</h1>', '')]) {
    await assert.rejects(checkDeployment(url, 'public-demo', async () => html(fake + incomplete)));
  }
});

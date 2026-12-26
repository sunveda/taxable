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

const japan = 'svdt_lang=ja; svdt_jurisdiction=jp';
const us = 'svdt_lang=en; svdt_jurisdiction=us';
function publicPage(cookie) {
  assert.ok(cookie === japan || cookie === us);
  return page()
    .replace('<html>', cookie === japan ? '<html lang="ja">' : '<html lang="en">')
    .replace(
      '<body ',
      `<body data-svdt-access="read-only" data-svdt-jurisdiction="${cookie === japan ? 'jp' : 'us'}" `,
    );
}

test('public checks visit every entry point with both sample profiles using GET only', async () => {
  const paths = [
    '/',
    '/import',
    '/report',
    '/transactions',
    '/fixes',
    '/settings',
    '/opening-balances',
    '/price-snapshots',
    '/broker-statements',
    '/broker-statements/unreported',
    '/report/basis',
    '/report/identify',
    '/report/saved',
    '/report/saved/compare',
  ];
  const visited = [];
  await checkDeployment(url, 'public-demo', async (target, options) => {
    assert.equal(target.origin, url);
    assert.equal(options.redirect, 'manual');
    assert.equal(options.method ?? 'GET', 'GET');
    assert.equal(options.body, undefined);
    visited.push([options.headers.cookie, target.pathname]);
    return html(publicPage(options.headers.cookie));
  });
  assert.deepEqual(
    visited,
    [japan, us].flatMap((cookie) => paths.map((path) => [cookie, path])),
  );
});

test('requires read-only access and the requested profile even on the final US page', async () => {
  const marked = publicPage(us);
  for (const invalid of [
    page(),
    marked.replace('read-only', 'writable'),
    marked.replace('backend="demo"', 'backend="api"'),
    marked.replace('lang="en"', 'lang="ja"'),
    marked.replace('jurisdiction="us"', 'jurisdiction="jp"'),
    publicPage(japan),
  ]) {
    await assert.rejects(
      checkDeployment(url, 'public-demo', async ({ pathname }, { headers }) =>
        html(
          pathname === '/report/saved/compare' && headers.cookie === us
            ? invalid
            : publicPage(headers.cookie),
        ),
      ),
      /\/report\/saved\/compare .*?(read-only|expected demo|en\/us)/,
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

const serve =
  (markup, path = '/import') =>
  async ({ pathname }, { headers }) => {
    const content = publicPage(headers?.cookie ?? japan);
    return html(pathname === path ? content.replace('</body>', markup + '</body>') : content);
  };

for (const markup of [
  '<form method=POST><input name=note value=private-sample></form>',
  '<form hidden><button>Save</button></form>',
  '<form method=get><button formmethod=POST>Undo</button></form>',
  '<input type=submit formmethod=post form=filter>',
]) {
  test(`blocks unexpected public form: ${markup}`, async () => {
    await assert.rejects(checkDeployment(url, 'public-demo', serve(markup, '/fixes')), {
      message: '/fixes contains an unexpected form in public demo mode',
    });
  });
}

test('permits explicit GET filters and marked preferences, plus local edits', async () => {
  await checkDeployment(
    url,
    'public-demo',
    serve(
      '<form method=GET></form><form method=post data-svdt-preference=true></form>',
      '/settings',
    ),
  );
  await checkDeployment(url, 'demo', serve('<form method=post></form>'));
});

for (const [path, markup] of [
  ['/broker-statements', '<form method=post><input type=file></form>'],
  ['/opening-balances', '<form data-svdt-preference=true><input type=file></form>'],
  ['/price-snapshots', '<input hidden type=file>'],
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
  const fake = '<script>const sample = `' + publicPage(japan) + '`;</script>';
  for (const incomplete of [
    '<body><h1>Title</h1>',
    publicPage(japan).replace('<h1>Overview</h1>', ''),
  ]) {
    await assert.rejects(checkDeployment(url, 'public-demo', async () => html(fake + incomplete)));
  }
});

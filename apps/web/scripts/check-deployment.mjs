import { pathToFileURL } from 'node:url';
import { parse } from 'parse5';

const corePaths = ['/', '/import', '/report'];
// Include direct entry points even when the public navigation hides their upload links.
const publicPaths = [
  ...corePaths,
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
const publicProfiles = [
  { lang: 'ja', jurisdiction: 'jp' },
  { lang: 'en', jurisdiction: 'us' },
];

function attribute(node, name) {
  return node.attrs.find((item) => item.name === name)?.value;
}

// Inspect server-rendered controls without executing the page or reading input values.
function inspectPage(html, path, backend, profile) {
  const document = parse(html, { sourceCodeLocationInfo: true });
  const root = document.childNodes.find((node) => node.tagName === 'html');
  const body = root.childNodes.find((node) => node.tagName === 'body');
  if (!body || attribute(body, 'data-svdt-backend') !== backend)
    throw new Error(`${path} did not confirm the expected ${backend} backend`);
  if (profile && attribute(body, 'data-svdt-access') !== 'read-only')
    throw new Error(`${path} did not confirm read-only access`);
  if (attribute(body, 'data-svdt-calculation') !== 'ready')
    throw new Error(`${path} did not complete a calculation`);

  if (
    profile &&
    (attribute(root, 'lang') !== profile.lang ||
      attribute(body, 'data-svdt-jurisdiction') !== profile.jurisdiction)
  )
    throw new Error(`${path} did not render the ${profile.lang}/${profile.jurisdiction} demo`);

  let heading = false;
  let unexpectedForm = false;
  const pending = [body];
  while (pending.length) {
    const element = pending.pop();
    if (element.tagName === 'h1' && element.sourceCodeLocation?.endTag) heading = true;
    if (
      profile &&
      element.tagName === 'input' &&
      attribute(element, 'type')?.toLowerCase() === 'file'
    )
      throw new Error(`${path} contains a file input in public demo mode`);
    // Public server actions are limited to language, year and display settings.
    // A submit button can override its enclosing form's method.
    if (
      profile &&
      ((element.tagName === 'form' &&
        attribute(element, 'method')?.toLowerCase() !== 'get' &&
        attribute(element, 'data-svdt-preference') !== 'true') ||
        (['button', 'input'].includes(element.tagName) &&
          attribute(element, 'formmethod')?.toLowerCase() === 'post'))
    )
      unexpectedForm = true;
    for (const child of element.childNodes) if (child.tagName) pending.push(child);
  }
  if (unexpectedForm) throw new Error(`${path} contains an unexpected form in public demo mode`);
  if (!heading || !root.sourceCodeLocation?.endTag)
    throw new Error(`${path} did not finish rendering`);
}

// Only report bounded status information. Page bodies can contain financial data.
export async function checkDeployment(base, expected, request = globalThis.fetch) {
  const backend = expected === 'public-demo' ? 'demo' : expected;
  if (backend !== 'api' && backend !== 'demo')
    throw new Error('Expected backend must be demo or api, or public-demo for read-only hosting.');
  const isPublic = expected === 'public-demo';
  for (const profile of isPublic ? publicProfiles : [null]) {
    for (const path of isPublic ? publicPaths : corePaths) {
      const response = await request(new URL(path, base), {
        redirect: 'manual',
        ...(profile && {
          headers: {
            cookie: `svdt_lang=${profile.lang}; svdt_jurisdiction=${profile.jurisdiction}`,
          },
        }),
        signal: globalThis.AbortSignal.timeout(30_000),
      });
      if (response.status !== 200) throw new Error(`${path} returned HTTP ${response.status}`);
      if (response.headers.get('content-type')?.split(';')[0].trim() !== 'text/html')
        throw new Error(`${path} did not return HTML`);
      inspectPage(await response.text(), path, backend, profile);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , base, expected] = process.argv;
  await checkDeployment(base, expected);
  console.log(
    expected === 'public-demo'
      ? `${publicPaths.length} read-only pages verified for both Japanese and US sample calculations.`
      : `Overview, import and report rendered with ${expected} calculations.`,
  );
}

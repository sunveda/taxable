import { pathToFileURL } from 'node:url';
import { parse } from 'parse5';

function attribute(node, name) {
  return node.attrs.find((item) => item.name === name)?.value;
}

// Inspect server-rendered controls without executing the page or reading input values.
function inspectPage(html, path, backend, isPublic) {
  const document = parse(html, { sourceCodeLocationInfo: true });
  const root = document.childNodes.find((node) => node.tagName === 'html');
  const body = root.childNodes.find((node) => node.tagName === 'body');
  if (!body || attribute(body, 'data-svdt-backend') !== backend)
    throw new Error(`${path} did not confirm the expected ${backend} backend`);
  if (isPublic && attribute(body, 'data-svdt-access') !== 'read-only')
    throw new Error(`${path} did not confirm read-only access`);
  if (attribute(body, 'data-svdt-calculation') !== 'ready')
    throw new Error(`${path} did not complete a calculation`);

  let heading = false;
  const pending = [body];
  while (pending.length) {
    const element = pending.pop();
    if (element.tagName === 'h1' && element.sourceCodeLocation?.endTag) heading = true;
    if (
      isPublic &&
      element.tagName === 'input' &&
      attribute(element, 'type')?.toLowerCase() === 'file'
    )
      throw new Error(`${path} contains a file input in public demo mode`);
    for (const child of element.childNodes) if (child.tagName) pending.push(child);
  }
  if (!heading || !root.sourceCodeLocation?.endTag)
    throw new Error(`${path} did not finish rendering`);
}

// Only report bounded status information. Page bodies can contain financial data.
export async function checkDeployment(base, expected, request = globalThis.fetch) {
  const backend = expected === 'public-demo' ? 'demo' : expected;
  if (backend !== 'api' && backend !== 'demo')
    throw new Error('Expected backend must be demo or api, or public-demo for read-only hosting.');
  for (const path of ['/', '/import', '/report']) {
    const response = await request(new URL(path, base), {
      redirect: 'manual',
      signal: globalThis.AbortSignal.timeout(30_000),
    });
    if (response.status !== 200) throw new Error(`${path} returned HTTP ${response.status}`);
    if (response.headers.get('content-type')?.split(';')[0].trim() !== 'text/html')
      throw new Error(`${path} did not return HTML`);
    inspectPage(await response.text(), path, backend, expected === 'public-demo');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , base, expected] = process.argv;
  await checkDeployment(base, expected);
  console.log(`Overview, import and report rendered with ${expected} calculations.`);
}

import { pathToFileURL } from 'node:url';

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
    const html = await response.text();
    const body = html.match(/<body\b[^>]*>/)?.[0] ?? '';
    if (!body.includes(` data-svdt-backend="${backend}"`))
      throw new Error(`${path} did not confirm the expected ${backend} backend`);
    if (expected === 'public-demo' && !body.includes(' data-svdt-access="read-only"'))
      throw new Error(`${path} did not confirm read-only access`);
    if (!body.includes(' data-svdt-calculation="ready"'))
      throw new Error(`${path} did not complete a calculation`);
    if (!/<h1\b[^>]*>[^]*?<\/h1>/.test(html) || !html.includes('</html>'))
      throw new Error(`${path} did not finish rendering`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , base, expected] = process.argv;
  await checkDeployment(base, expected);
  console.log(`Overview, import and report rendered with ${expected} calculations.`);
}

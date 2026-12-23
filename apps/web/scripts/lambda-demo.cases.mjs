import assert from 'node:assert/strict';
import test from 'node:test';
import { demoBackend } from '../lib/demo-backend.ts';

test('a Lambda demo refuses both ledger writes and keeps the sample readable', async (t) => {
  const original = process.env.AWS_LAMBDA_FUNCTION_NAME;
  t.after(() => {
    if (original === undefined) delete process.env.AWS_LAMBDA_FUNCTION_NAME;
    else process.env.AWS_LAMBDA_FUNCTION_NAME = original;
  });
  process.env.AWS_LAMBDA_FUNCTION_NAME = 'svdt-taxable-web';
  const id = 'synthetic-demo';
  const imports = globalThis.structuredClone(await demoBackend.listImports(id));
  assert.equal(imports[0].accountName, 'sample');
  assert.equal(demoBackend.readOnly, true);
  const correction = {
    eventId: 'demo:bitflyer:1',
    action: { type: 'set_unit_price', asset: 'BTC', unitPrice: '14000000' },
  };
  const refused = { status: 403, code: 'read_only_demo' };
  await assert.rejects(
    demoBackend.importCsv(id, {
      account: 'sample',
      filename: 'example.csv',
      content: new Uint8Array(),
    }),
    refused,
  );
  await assert.rejects(demoBackend.addOverride(id, correction), refused);
  assert.deepEqual(await demoBackend.listImports(id), imports);
  assert.deepEqual(await demoBackend.listOverrides(id), []);
  delete process.env.AWS_LAMBDA_FUNCTION_NAME;
  assert.equal(demoBackend.readOnly, false);
  await demoBackend.addOverride(id, correction);
  assert.equal((await demoBackend.listOverrides(id)).length, 1);
});

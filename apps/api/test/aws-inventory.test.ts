import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inventoryRollup, inventoryTables } from '@svdt/db';
import { afterEach, expect, it, vi } from 'vitest';
import { capture } from '../src/aws-inventory';

const id = 'aaaaaaaa-0000-4000-8000-000000000001';
const request = { svdt: 'database-inventory', tenantIds: [id] };
const single = { svdt: 'tenant-inventory', tenantId: id };
const target = 'arn:aws:lambda:ap-southeast-2:831738147814:function:svdt-taxable-api:42';
const digest = 'A'.repeat(43) + '=';
const one = {
  format: 'svdt-tenant-v1',
  tables: Object.fromEntries(
    inventoryTables.map((key) => [
      key,
      { count: key === 'tenants' ? 1 : 0, sha256: 'b'.repeat(64) },
    ]),
  ),
};
const totals = inventoryRollup();
totals.add(id, one.tables as Parameters<typeof totals.add>[1]);
const aggregate = { format: 'svdt-database-v1', tables: totals.finish() };
const details = { ...aggregate, format: 'svdt-database-detail-v1', byTenant: [one.tables] };
const success = { StatusCode: 200, ExecutedVersion: '42' };
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function files(input: unknown) {
  const dir = mkdtempSync(join(tmpdir(), 'svdt inventory '));
  dirs.push(dir);
  const source = join(dir, 'input.json'),
    output = join(dir, 'output.json');
  writeFileSync(source, JSON.stringify(input));
  return { dir, source, output, args: ['42', digest, source, output] };
}

it('rejects unrelated IAM operations and invalid rosters before contacting AWS', () => {
  const verify = vi.fn(() => target),
    run = vi.fn();
  for (const input of [
    { svdt: 'bootstrap' },
    { svdt: 'migrate' },
    { svdt: 'create-key', name: 'test' },
    { svdt: 'readiness' },
    { ...request, tenantIds: [id, id.toUpperCase()] },
    { ...request, requestContext: {} },
    { ...single, detail: true },
    { ...request, detail: false },
    { ...single, tenantId: 'bad' },
  ]) {
    expect(() => capture(files(input).args, verify, run)).toThrow();
  }
  expect(verify).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
});

it('captures only the validated private request and publishes each matching format without private staging files', () => {
  for (const [input, expected] of [
    [single, one],
    [request, aggregate],
    [{ ...request, detail: true }, details],
  ] as const) {
    const { args, source, output, dir } = files(input);
    capture(
      args,
      (version, hash) => {
        expect([version, hash]).toEqual(['42', digest]);
        writeFileSync(source, JSON.stringify({ svdt: 'migrate' }));
        return target;
      },
      (arn, payload, result) => {
        expect(arn).toBe(target);
        expect(JSON.parse(readFileSync(payload, 'utf8'))).toEqual(input);
        expect(statSync(payload).mode & 0o777).toBe(0o600);
        writeFileSync(result, JSON.stringify(expected));
        return success;
      },
    );
    expect(JSON.parse(readFileSync(output, 'utf8'))).toEqual(expected);
    expect(statSync(output).mode & 0o777).toBe(0o600);
    expect(readdirSync(dir).sort()).toEqual(['input.json', 'output.json']);
  }
});

it('discards failed, wrong-version and malformed results and rejects roster or format mismatches', () => {
  const { args, dir } = files({ ...request, detail: true });
  for (const [meta, body] of [
    [{ ...success, StatusCode: 202 }, details],
    [{ ...success, FunctionError: 'Unhandled' }, details],
    [{ ...success, ExecutedVersion: '43' }, details],
    [{ StatusCode: 200 }, details],
    [success, one],
    [success, aggregate],
    [success, { ...details, private: 'extra' }],
    [success, { ...details, byTenant: [one.tables, one.tables] }],
    [
      success,
      { ...details, byTenant: [{ ...one.tables, users: { count: 1, sha256: 'c'.repeat(64) } }] },
    ],
    [success, undefined],
  ]) {
    expect(() =>
      capture(
        args,
        () => target,
        (_arn, _req, result) => {
          writeFileSync(result, JSON.stringify(body) ?? '{');
          return meta;
        },
      ),
    ).toThrow();
    expect(readdirSync(dir)).toEqual(['input.json']);
  }
  for (const input of [single, { ...request, tenantIds: [id, id.slice(0, -1) + '2'] }]) {
    expect(() =>
      capture(
        files(input).args,
        () => target,
        (_arn, _req, result) => {
          writeFileSync(result, JSON.stringify(aggregate));
          return success;
        },
      ),
    ).toThrow();
  }
});

it('never replaces an existing, symlinked or concurrently created output', () => {
  const { args, output, dir } = files(request);
  expect(() =>
    capture(
      args,
      () => target,
      (_arn, _req, result) => {
        writeFileSync(output, 'keep');
        writeFileSync(result, JSON.stringify(aggregate));
        return success;
      },
    ),
  ).toThrow();
  const verify = vi.fn(() => target);
  expect(() => capture(args, verify)).toThrow();
  expect(readFileSync(output, 'utf8')).toBe('keep');
  const link = join(dir, 'link');
  symlinkSync(join(dir, 'missing'), link);
  expect(() => capture([...args.slice(0, 3), link], verify)).toThrow();
  expect(verify).not.toHaveBeenCalled();
});

it('runs the CLI against a fake AWS executable and hides request data, failures and diagnostics', () => {
  const { dir, output } = files(single);
  const cli = fileURLToPath(new URL('../src/aws-inventory.ts', import.meta.url));
  writeFileSync(
    join(dir, 'aws'),
    `#!/usr/bin/env node
const fs=require('node:fs'), assert=require('node:assert/strict');
const args=process.argv.slice(2);
const value=k=>args[args.indexOf(k)+1];
assert.equal(value('--region'),'ap-southeast-2');
console.error('private diagnostics');
const arn='${target}';
if(args[1]==='get-function-configuration'){
  assert.equal(value('--qualifier'),'42');
  console.log(JSON.stringify({arn,version:'42',sha256:'${digest}',state:'Active',runtime:'nodejs22.x',handler:'index.handler',architectures:['arm64'],package:'Zip'}));
}else{
  assert.equal(args[1],'invoke');
  assert.equal(value('--function-name'),arn);
  assert.equal(value('--invocation-type'),'RequestResponse');
  assert.ok(!args.join(' ').includes('${id}'));
  const path=value('--payload');
  assert.ok(path.startsWith('fileb://'));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.slice(8))),${JSON.stringify(single)});
  fs.writeFileSync(args.at(-1),'${JSON.stringify(one)}');
  if(process.env.FAIL_AWS==='yes')process.exit(1);
  console.log(JSON.stringify(${JSON.stringify(success)}));
}`,
    { mode: 0o700 },
  );
  for (const fail of ['yes', 'no']) {
    const command = spawnSync(
      process.execPath,
      ['--import', 'tsx', cli, '42', digest, 'input.json', 'output.json'],
      {
        encoding: 'utf8',
        env: { ...process.env, INIT_CWD: dir, PATH: dir + ':' + process.env.PATH, FAIL_AWS: fail },
      },
    );
    expect(command.status).toBe(fail === 'yes' ? 1 : 0);
    expect(command.stdout + command.stderr).not.toMatch(
      /private diagnostics|aaaaaaaa|bbbbbbbb|inventory-.*json/,
    );
    if (fail === 'yes') expect(readdirSync(dir).sort()).toEqual(['aws', 'input.json']);
    else expect(JSON.parse(readFileSync(output, 'utf8'))).toEqual(one);
  }
}, 20000);

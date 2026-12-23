import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { inventoryVersion } from './verify-inventory-version.mjs';
import { publishInventoryVersion } from './publish-inventory-version.mjs';

const api = 'arn:aws:lambda:ap-southeast-2:831738147814:function:svdt-taxable-api';
const digest = createHash('sha256').update('reviewed fixture').digest('base64');
const valid = {
  arn: api + ':42',
  version: '42',
  sha256: digest,
  state: 'Active',
  runtime: 'nodejs22.x',
  handler: 'index.handler',
  architectures: ['arm64'],
  package: 'Zip',
};

test('only describes the exact SunVeda API version and returns its qualified ARN', () => {
  let calls = 0;
  const result = inventoryVersion('42', digest, (command, args) => {
    calls++;
    assert.equal(command, 'aws');
    assert.deepEqual(args.slice(0, 8), [
      'lambda',
      'get-function-configuration',
      '--region',
      'ap-southeast-2',
      '--function-name',
      api,
      '--qualifier',
      '42',
    ]);
    assert.ok(!args.join(' ').includes('Environment'));
    return JSON.stringify(valid);
  });
  assert.equal(result, api + ':42');
  assert.equal(calls, 1);
});

test('rejects unpinned versions, aliases and invalid digests before contacting AWS', () => {
  let calls = 0;
  const describe = () => {
    calls++;
    return JSON.stringify(valid);
  };
  for (const version of ['', '0', '042', '$LATEST', 'prod', '42:43', '42\n', '-1', ' 42', 42])
    assert.throws(() => inventoryVersion(version, digest, describe));
  for (const bad of [
    '',
    undefined,
    'abc',
    digest.slice(0, -1),
    'a'.repeat(43) + '=',
    'a'.repeat(64),
  ])
    assert.throws(() => inventoryVersion('42', bad, describe));
  assert.equal(calls, 0);
});

test('rejects substituted or incomplete configuration even when the digest matches', () => {
  for (const change of [
    { arn: api },
    { arn: api + ':43' },
    { arn: valid.arn.replace('831738147814', '000000000000') },
    { arn: valid.arn.replace('ap-southeast-2', 'us-west-2') },
    { arn: valid.arn.replace('-api:', '-web:') },
    { version: '$LATEST' },
    { version: '43' },
    { version: 42 },
    { handler: 'old.handler' },
    { state: 'Inactive' },
    { package: 'Image' },
    { runtime: 'nodejs20.x' },
    { architectures: ['x86_64'] },
    { architectures: ['arm64', 'foo'] },
    { sha256: createHash('sha256').update('other').digest('base64') },
    ...Object.keys(valid).map((field) => ({ [field]: undefined })),
  ])
    assert.throws(() =>
      inventoryVersion('42', digest, () => JSON.stringify({ ...valid, ...change })),
    );
});

test('manual publication pins the package and configuration then verifies the numbered version', () => {
  const commands = [];
  const run = (bin, args, opts) => {
    commands.push(args[1]);
    assert.equal(bin, 'aws');
    assert.equal(args[args.indexOf('--function-name') + 1], api);
    assert.equal(args[args.indexOf('--region') + 1], 'ap-southeast-2');
    assert.deepEqual(opts.stdio, ['ignore', 'pipe', 'pipe']);
    if (args[1] === 'publish-version') {
      assert.equal(args[args.indexOf('--code-sha256') + 1], digest);
      assert.equal(args[args.indexOf('--revision-id') + 1], 'release-37');
      return JSON.stringify({ arn: valid.arn, version: '42', sha256: digest });
    }
    assert.equal(args[args.indexOf('--qualifier') + 1], '42');
    if (args[1] === 'wait') {
      assert.equal(args[2], 'published-version-active');
      return '';
    }
    return JSON.stringify(valid);
  };
  assert.equal(publishInventoryVersion(['--publish', digest, 'release-37'], run), valid.arn);
  assert.deepEqual(commands, ['publish-version', 'wait', 'get-function-configuration']);
});

test('never publishes on missing opt-in, invalid revision or incomplete trusted inputs', () => {
  let calls = 0;
  for (const input of [
    [],
    [digest, 'release'],
    ['--publish', digest],
    ['--publish', 'invalid', 'release'],
    ['--publish', digest, 'a\nb'],
    ['--publish', digest, '--flag'],
    ['--publish', digest, 'rev', 'other'],
  ]) {
    assert.throws(() =>
      publishInventoryVersion(input, () => {
        calls++;
      }),
    );
  }
  assert.equal(calls, 0);
});

test('failed publication, wrong response, wait failure and changed configuration never return a target', () => {
  const input = ['--publish', digest, 'release-37'];
  for (const variant of ['conflict', 'alias', 'arn', 'checksum', 'wait', 'runtime']) {
    const commands = [];
    assert.throws(() =>
      publishInventoryVersion(input, (_bin, args) => {
        commands.push(args[1]);
        if (args[1] === 'publish-version') {
          if (variant === 'conflict') throw Error('changed revision');
          return JSON.stringify({
            version: variant === 'alias' ? '$LATEST' : '42',
            arn: variant === 'arn' ? api : valid.arn,
            sha256: variant === 'checksum' ? 'other' : digest,
          });
        }
        if (args[1] === 'wait') {
          if (variant === 'wait') throw Error('timeout');
          return '';
        }
        return JSON.stringify({ ...valid, runtime: 'different' });
      }),
    );
    assert.deepEqual(
      commands,
      variant === 'runtime'
        ? ['publish-version', 'wait', 'get-function-configuration']
        : variant === 'wait'
          ? ['publish-version', 'wait']
          : ['publish-version'],
    );
  }
});

test('the CLI prints only a verified ARN and suppresses private diagnostics', () => {
  const dir = mkdtempSync(join(tmpdir(), 'inventory-cli-'));
  try {
    const cli = fileURLToPath(new URL('./verify-inventory-version.mjs', import.meta.url));
    writeFileSync(
      join(dir, 'aws'),
      '#!/bin/sh\necho private-error >&2\necho "$RESPONSE"\nexit "$EXIT"\n',
      { mode: 0o700 },
    );
    const run = (response, exit = '0') =>
      spawnSync(process.execPath, [cli, '42', digest], {
        encoding: 'utf8',
        env: { PATH: dir, RESPONSE: response, EXIT: exit },
      });
    const success = run(JSON.stringify(valid));
    assert.equal(success.status, 0);
    assert.equal(success.stdout, valid.arn + '\n');
    assert.equal(success.stderr, '');
    for (const result of [
      run('private-response'),
      run(JSON.stringify(valid), '1'),
      run('null'),
      run('{}'),
    ]) {
      assert.equal(result.status, 1);
      assert.equal(result.stdout, '');
      assert.doesNotMatch(result.stderr, /private|arn:|42/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

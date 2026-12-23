import { execFileSync } from 'node:child_process';
import { linkSync, lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inventoryVersion } from '../scripts/verify-inventory-version.mjs';
import { inventoryAction } from './operator';
import { inventoryResponse } from './verification-comparison';

function readJson(path: string): unknown {
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path)));
}

function invoke(target: string, request: string, response: string): unknown {
  const metadata = execFileSync(
    'aws',
    [
      'lambda',
      'invoke',
      '--region',
      'ap-southeast-2',
      '--function-name',
      target,
      '--invocation-type',
      'RequestResponse',
      '--payload',
      'fileb://' + request,
      '--cli-read-timeout',
      '90',
      '--output',
      'json',
      '--no-cli-pager',
      response,
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 },
  );
  return JSON.parse(metadata);
}

export function capture(args: string[], verify = inventoryVersion, run = invoke) {
  const [version, digest, input, output] = args;
  if (args.length !== 4 || !version || !digest || !input || !output) throw new Error();
  const cwd = process.env.INIT_CWD ?? process.cwd();
  const destination = resolve(cwd, output);
  if (lstatSync(destination, { throwIfNoEntry: false })) throw new Error();
  // Never send the caller's file directly. The same handler accepts mutating operator commands.
  const action = inventoryAction.parse(readJson(resolve(cwd, input)));
  const target = verify(version, digest);
  const dir = mkdtempSync(join(dirname(destination), '.inventory-'));
  try {
    const request = join(dir, 'request.json');
    const response = join(dir, 'response.json');
    writeFileSync(request, JSON.stringify(action), { mode: 0o600, flag: 'wx' });
    const metadata = run(target, request, response);
    if (
      !metadata ||
      typeof metadata !== 'object' ||
      'FunctionError' in metadata ||
      !('StatusCode' in metadata) ||
      metadata.StatusCode !== 200 ||
      !('ExecutedVersion' in metadata) ||
      metadata.ExecutedVersion !== version
    )
      throw new Error();
    const result = inventoryResponse(action, readJson(response));
    const validated = join(dir, 'validated.json');
    writeFileSync(validated, JSON.stringify(result) + '\n', { mode: 0o600, flag: 'wx' });
    // Publish a complete validated file, without clobbering a concurrent capture.
    linkSync(validated, destination);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    capture(process.argv.slice(2));
    console.log(
      'Saved the verified version’s inventory. Compare it with the independent source capture.',
    );
  } catch {
    console.error(
      'Inventory capture failed. Check the request, new output path, verified release and invocation. Do not use an unverified result.',
    );
    process.exitCode = 1;
  }
}

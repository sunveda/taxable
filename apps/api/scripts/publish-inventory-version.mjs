import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { api, checkDigest, inventoryVersion, region } from './verify-inventory-version.mjs';

// Manual operator action only. The deploy role does not have PublishVersion.
export function publishInventoryVersion(args, aws = execFileSync) {
  const [action, digest, revision] = args;
  if (
    args.length !== 3 ||
    action !== '--publish' ||
    typeof revision !== 'string' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(revision)
  )
    throw new Error('Invalid publication request');
  checkDigest(digest);
  const target = ['--region', region, '--function-name', api];
  const options = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 };
  // Both preconditions must be checked atomically by Lambda, even after a successful deploy.
  const result = JSON.parse(
    aws(
      'aws',
      [
        'lambda',
        'publish-version',
        ...target,
        '--code-sha256',
        digest,
        '--revision-id',
        revision,
        '--query',
        '{arn:FunctionArn,version:Version,sha256:CodeSha256}',
        '--output',
        'json',
        '--no-cli-pager',
      ],
      options,
    ),
  );
  if (
    typeof result?.version !== 'string' ||
    !/^[1-9][0-9]*$/.test(result.version) ||
    result.arn !== api + ':' + result.version ||
    result.sha256 !== digest
  )
    throw new Error('Invalid publication result');
  aws(
    'aws',
    [
      'lambda',
      'wait',
      'published-version-active',
      ...target,
      '--qualifier',
      result.version,
      '--no-cli-pager',
    ],
    { ...options, timeout: 180000 },
  );
  return inventoryVersion(result.version, digest, aws);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(publishInventoryVersion(process.argv.slice(2)));
  } catch {
    console.error(
      'No verified release. A version may already exist. Check the SunVeda API versions before retrying. Do not invoke an unverified release.',
    );
    process.exitCode = 1;
  }
}

import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const region = 'ap-southeast-2';
export const api = 'arn:aws:lambda:ap-southeast-2:831738147814:function:svdt-taxable-api';

// The digest must come from a trusted release known to support the requested
// inventory operation. Reading it from the candidate itself proves nothing.
export function checkDigest(digest) {
  if (
    typeof digest !== 'string' ||
    !/^[a-zA-Z0-9+/]{43}=$/.test(digest) ||
    Buffer.from(digest, 'base64').toString('base64') !== digest
  )
    throw new Error('Expected a deployment package SHA-256 in Base64.');
}

export function inventoryVersion(version, digest, describe = execFileSync) {
  if (typeof version !== 'string' || !/^[1-9][0-9]*$/.test(version))
    throw new Error('Expected a numbered Lambda version.');
  checkDigest(digest);
  const arn = api + ':' + version;
  const config = JSON.parse(
    describe(
      'aws',
      [
        'lambda',
        'get-function-configuration',
        '--region',
        region,
        '--function-name',
        api,
        '--qualifier',
        version,
        '--query',
        '{arn:FunctionArn,version:Version,sha256:CodeSha256,state:State,runtime:Runtime,handler:Handler,architectures:Architectures,package:PackageType}',
        '--output',
        'json',
        '--no-cli-pager',
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 },
    ),
  );
  if (
    config?.arn !== arn ||
    config.version !== version ||
    config.sha256 !== digest ||
    config.state !== 'Active' ||
    config.handler !== 'index.handler' ||
    config.package !== 'Zip' ||
    config.runtime !== 'nodejs22.x' ||
    !Array.isArray(config.architectures) ||
    config.architectures.length !== 1 ||
    config.architectures[0] !== 'arm64'
  )
    throw new Error('The published API version does not match the expected release.');
  return arn;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 4) throw new Error('Expected version and digest');
    console.log(inventoryVersion(process.argv[2], process.argv[3]));
  } catch {
    // AWS diagnostics and malformed responses may include private configuration.
    console.error(
      'Cannot verify the numbered SunVeda API version and release checksum. Do not invoke it.',
    );
    process.exitCode = 1;
  }
}

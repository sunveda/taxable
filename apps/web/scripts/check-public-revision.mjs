import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// The CLI supplies names only. Never log its input, even when parsing fails.
export function publicRevision(input) {
  let config;
  try {
    config = JSON.parse(input);
  } catch {
    throw new Error('Invalid Lambda configuration response.');
  }
  if (
    config?.readable !== true ||
    !Array.isArray(config.names) ||
    !config.names.every((name) => typeof name === 'string') ||
    typeof config.revision !== 'string' ||
    !/^[a-zA-Z0-9_-]+$/.test(config.revision)
  )
    throw new Error('Cannot verify the web function configuration and revision.');
  if (['SVDT_API_KEY', 'SVDT_API_URL', 'SVDT_USER_ID'].some((key) => config.names.includes(key)))
    throw new Error('Remove private API settings from the public web function before deployment.');
  return config.revision;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(publicRevision(readFileSync(0, 'utf8')));
}

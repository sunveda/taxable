import { resolve } from 'node:path';
import { exportKrakenArchive, syncKraken } from './archive';
import { krakenClient } from './client';

const args = process.argv.slice(2);
const usage =
  'Usage: pnpm --filter @svdt/api kraken:sync <archive-directory> [--full | --export-only]';
if (args.length === 1 && args[0] === '--help') {
  console.log(usage);
} else {
  try {
    const [dir, option] = args;
    if (
      !dir ||
      dir.startsWith('-') ||
      args.length > 2 ||
      (option && option !== '--full' && option !== '--export-only')
    )
      throw new Error(usage);
    process.umask(0o077);
    if (option === '--export-only') {
      console.log(JSON.stringify(exportKrakenArchive(resolve(dir))));
    } else {
      const key = process.env.KRAKEN_API_KEY;
      const secret = process.env.KRAKEN_API_SECRET;
      if (!key || !secret)
        throw new Error('Set KRAKEN_API_KEY and KRAKEN_API_SECRET for this process.');
      const result = await syncKraken(
        resolve(dir),
        key,
        krakenClient(key, secret),
        option === '--full',
      );
      console.log(JSON.stringify(result));
    }
  } catch (error) {
    // Schema failures can include exchange data; keep the terminal diagnostic free of payloads.
    console.error(
      error instanceof Error && error.name !== 'ZodError' && error.name !== 'SyntaxError'
        ? error.message
        : 'Invalid Kraken response. Archive refresh failed.',
    );
    process.exitCode = 1;
  }
}

import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { compareReports } from './report-comparison';
import { verifyReport } from './report-provenance';

const [command, ...args] = process.argv.slice(2);
async function read(path: string): Promise<unknown> {
  return JSON.parse(await readFile(resolve(process.env.INIT_CWD ?? process.cwd(), path), 'utf8'));
}
try {
  if (command === 'verify' && (args.length === 1 || args.length === 2)) {
    const { provenance } = verifyReport(await read(args[0]!), args[1]);
    console.log(provenance.reportId);
  } else if (command === 'compare' && args.length === 2) {
    const [before, after] = await Promise.all(args.map(read));
    console.log(JSON.stringify(compareReports(before, after), null, 2));
  } else {
    throw new Error('Usage: report verify FILE [EXPECTED_REPORT_ID] | report compare BEFORE AFTER');
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Unable to read calculation.');
  process.exitCode = 1;
}

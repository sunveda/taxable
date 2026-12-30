import { lstat, readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  checkBrokerStatement,
  checkReportBrokerHistory,
  checkReportBrokerStatement,
  checkReportBrokerWorksheet,
} from './report-broker-statement';
import { checkCorrectionSource, checkReportCorrections } from './report-corrections';
import {
  compareArchiveSummaries,
  compareDatabaseDetails,
  compareDatabaseInventories,
  compareTenantInventories,
  compareUploadSummaries,
} from './verification-comparison';
import { compareLedgerExports } from './ledger-comparison';
import { checkReportComparison, compareReports } from './report-comparison';
import { checkIssueSource } from './report-issue-source';
import { checkReportWorksheets } from './report-worksheets';
import { checkReportLots } from './report-lots';
import { checkFigureEvidence } from './report-figure-evidence';
import { digest, verifyReport } from './report-provenance';
import { checkStatementComparison } from './report-statement-comparison';
import { checkSourceCsv } from './report-source-csv';

const [command, ...args] = process.argv.slice(2);
function localFile(path: string) {
  return readFile(resolve(process.env.INIT_CWD ?? process.cwd(), path));
}
async function read(path: string): Promise<unknown> {
  return JSON.parse((await localFile(path)).toString('utf8'));
}
async function checkLotPackage(directory: string, expectedId: string) {
  const root = resolve(process.env.INIT_CWD ?? process.cwd(), directory);
  async function file(name: string) {
    const path = join(root, name);
    try {
      if (!(await lstat(path)).isFile()) throw new Error();
      return await readFile(path);
    } catch (cause) {
      if (
        (name === 'lot-reductions.csv' || name === 'lot-identifications.csv') &&
        (cause as NodeJS.ErrnoException).code === 'ENOENT'
      )
        return null;
      throw new Error('Expected a readable regular file for ' + name + '.', { cause });
    }
  }
  const [json, holdings, lots, reductions, identifications] = await Promise.all([
    file('calculation.json'),
    file('holdings.csv'),
    file('lots.csv'),
    file('lot-reductions.csv'),
    file('lot-identifications.csv'),
  ]);
  if (!json || !holdings || !lots) throw new Error('Incomplete lot package.');
  let report: unknown;
  try {
    report = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json));
  } catch {
    throw new Error('Expected valid UTF-8 JSON in calculation.json.');
  }
  return checkReportLots(report, expectedId, { holdings, lots, reductions, identifications });
}

async function comparisonFile(path: string, side: 'Before' | 'After' | 'Roster' | 'Comparison') {
  try {
    const file = resolve(process.env.INIT_CWD ?? process.cwd(), path);
    const info = await stat(file, { bigint: true });
    if (!info.isFile()) throw new Error();
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(file));
    return { info, data: JSON.parse(text) as unknown };
  } catch {
    throw new Error(`${side} must be a readable UTF-8 JSON file.`);
  }
}
const comparisons = new Map<string, (before: unknown, after: unknown) => { match: boolean }>([
  ['compare-ledgers', compareLedgerExports],
  ['compare-uploads', compareUploadSummaries],
  ['compare-archives', compareArchiveSummaries],
  ['compare-databases', compareDatabaseInventories],
  ['compare-tenants', compareTenantInventories],
] as const);
try {
  const detail = command === 'compare-database-details';
  const compare = comparisons.get(command ?? '');
  if ((compare && args.length === 2) || (detail && args.length === 3)) {
    const before = await comparisonFile(args.at(-2)!, 'Before');
    const after = await comparisonFile(args.at(-1)!, 'After');
    if (before.info.dev === after.info.dev && before.info.ino === after.info.ino)
      throw new Error('Provide two distinct input files.');
    const summary = compare
      ? compare(before.data, after.data)
      : compareDatabaseDetails(
          (await comparisonFile(args[0]!, 'Roster')).data,
          before.data,
          after.data,
        );
    console.log(JSON.stringify(summary));
    if (!summary.match) process.exitCode = 2;
  } else if (command === 'verify' && (args.length === 1 || args.length === 2)) {
    const { provenance } = verifyReport(await read(args[0]!), args[1]);
    console.log(provenance.reportId);
  } else if (command === 'check-report-comparison' && args.length === 5) {
    const before = await comparisonFile(args[0]!, 'Before');
    const after = await comparisonFile(args[1]!, 'After');
    const download = await comparisonFile(args[2]!, 'Comparison');
    const summary = checkReportComparison(before.data, after.data, download.data, {
      before: args[3]!,
      after: args[4]!,
    });
    console.log(JSON.stringify(summary));
  } else if (command === 'compare' && args.length === 2) {
    const [before, after] = await Promise.all(args.map(read));
    console.log(JSON.stringify(compareReports(before, after), null, 2));
  } else if (command === 'check-evidence' && args.length >= 4 && args.length <= 7) {
    const [evidence, report, csv] = await Promise.all([
      read(args[0]!),
      read(args[1]!),
      localFile(args[2]!),
    ]);
    const figure = checkFigureEvidence(evidence, report);
    if (figure.reportId !== args[3]) throw new Error('The report ID differs from the expected ID.');
    const source = checkSourceCsv(evidence, csv, args[6]);
    if (args[4] !== undefined && source.sha256 !== args[4])
      throw new Error('The original file differs from the expected CSV SHA-256.');
    if (args[5] !== undefined && digest(evidence) !== args[5])
      throw new Error('The evidence document differs from the selection on the saved figure page.');
    console.log(JSON.stringify({ ...figure, ...source }));
  } else if (command === 'check-figure' && args.length === 2) {
    const [evidence, report] = await Promise.all(args.map(read));
    console.log(JSON.stringify(checkFigureEvidence(evidence, report)));
  } else if (
    command === 'check-report-broker-statement' &&
    (args.length === 5 || args.length === 6)
  ) {
    const [report, snapshot, csv, schedule] = await Promise.all([
      read(args[0]!),
      read(args[1]!),
      localFile(args[2]!),
      args[5] === undefined ? undefined : localFile(args[5]),
    ]);
    console.log(
      JSON.stringify(
        checkReportBrokerStatement(report, snapshot, csv, args[3]!, args[4]!, schedule),
      ),
    );
  } else if (command === 'check-issue-source' && args.length === 7) {
    const [file, calculation, original, id, rank, source, selection] = args as [
      string,
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    if (![rank, source].every((value) => /^[1-9][0-9]{0,9}$/.test(value)))
      throw new Error('Expected positive, one-based issue rank and source position.');
    const [evidence, report, csv] = await Promise.all([
      read(file),
      read(calculation),
      localFile(original),
    ]).catch(() => {
      throw new Error('Cannot read the issue evidence, report or original CSV.');
    });
    console.log(
      JSON.stringify(
        checkIssueSource(evidence, report, csv, id, Number(rank), Number(source), selection),
      ),
    );
  } else if (command === 'check-correction-source' && args.length === 6) {
    const [evidence, report, csv] = await Promise.all([
      read(args[0]!),
      read(args[1]!),
      localFile(args[2]!),
    ]);
    console.log(
      JSON.stringify(checkCorrectionSource(evidence, report, csv, args[3]!, args[4]!, args[5]!)),
    );
  } else if (command === 'check-report-worksheets' && args.length === 2) {
    const root = resolve(process.env.INIT_CWD ?? process.cwd(), args[0]!);
    console.log(JSON.stringify(await checkReportWorksheets(root, args[1]!)));
  } else if (command === 'check-report-lots' && args.length === 2) {
    console.log(JSON.stringify(await checkLotPackage(args[0]!, args[1]!)));
  } else if (command === 'check-report-corrections' && args.length === 2) {
    const [directory, expectedId] = args as [string, string];
    const [report, csv, sources] = await Promise.all([
      read(join(directory, 'calculation.json')),
      localFile(join(directory, 'overrides.csv')),
      localFile(join(directory, 'correction-sources.csv')).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      }),
    ]);
    console.log(JSON.stringify(checkReportCorrections(report, csv, expectedId, sources)));
  } else if (command === 'check-report-corrections' && (args.length === 3 || args.length === 4)) {
    const [report, csv, sources] = await Promise.all([
      read(args[0]!),
      localFile(args[1]!),
      args[3] === undefined ? undefined : localFile(args[3]),
    ]);
    console.log(JSON.stringify(checkReportCorrections(report, csv, args[2]!, sources)));
  } else if (command === 'check-report-broker-history' && args.length === 3) {
    const [report, history] = await Promise.all([read(args[0]!), localFile(args[1]!)]);
    console.log(JSON.stringify(checkReportBrokerHistory(report, history, args[2]!)));
  } else if (command === 'check-report-broker-worksheet' && args.length === 3) {
    const [packageDir, originalsDir, reportId] = args as [string, string, string];
    const [report, snapshots, schedule] = await Promise.all([
      read(join(packageDir, 'calculation.json')),
      read(join(packageDir, 'worksheet-statements.json')),
      localFile(join(packageDir, 'worksheet-source-lines.csv')),
    ]);
    const result = await checkReportBrokerWorksheet(report, snapshots, schedule, reportId, (id) =>
      localFile(join(originalsDir, `broker-statement-${id}.csv`)),
    );
    console.log(JSON.stringify(result));
  } else if (command === 'check-statement-comparison' && args.length === 2) {
    const packagePath = resolve(process.env.INIT_CWD ?? process.cwd(), args[0]!);
    console.log(JSON.stringify(await checkStatementComparison(packagePath, args[1]!)));
  } else if (command === 'check-broker-statement' && args.length === 4) {
    const [snapshot, csv] = await Promise.all([read(args[0]!), localFile(args[1]!)]);
    console.log(JSON.stringify(checkBrokerStatement(snapshot, csv, args[2]!, args[3]!)));
  } else if (command === 'check-source-csv' && (args.length === 2 || args.length === 3)) {
    const [evidence, csv] = await Promise.all([read(args[0]!), localFile(args[1]!)]);
    console.log(JSON.stringify(checkSourceCsv(evidence, csv, args[2])));
  } else {
    throw new Error(
      'Usage: report verify FILE [EXPECTED_REPORT_ID] | report compare BEFORE AFTER | report check-report-comparison BEFORE.json AFTER.json CHANGES.json EXPECTED_BEFORE_ID EXPECTED_AFTER_ID | report compare-ledgers BEFORE.json AFTER.json | report compare-uploads BEFORE.json AFTER.json | report compare-archives BEFORE.json AFTER.json | report compare-tenants BEFORE.json AFTER.json | report compare-databases BEFORE.json AFTER.json | report compare-database-details ROSTER.json BEFORE.json AFTER.json | report check-statement-comparison ZIP_OR_DIR EXPECTED_SHA256 | report check-broker-statement SNAPSHOTS.json ORIGINAL.csv EXPECTED_STATEMENT_ID EXPECTED_CSV_SHA256 | report check-report-broker-statement REPORT.json SNAPSHOTS.json ORIGINAL.csv EXPECTED_REPORT_ID STATEMENT_ID [SOURCE_LINES.csv] | report check-issue-source EVIDENCE.json REPORT.json ORIGINAL.csv EXPECTED_REPORT_ID RANK SOURCE_NUMBER EXPECTED_SELECTION_SHA256 | report check-correction-source EVIDENCE.json REPORT.json ORIGINAL.csv EXPECTED_REPORT_ID CORRECTION_ID EXPECTED_EVIDENCE_SHA256 | report check-report-lots PACKAGE_DIR EXPECTED_REPORT_ID | report check-report-worksheets PACKAGE_DIR EXPECTED_REPORT_ID | report check-report-corrections PACKAGE_DIR EXPECTED_REPORT_ID | report check-report-corrections REPORT.json OVERRIDES.csv EXPECTED_REPORT_ID [CORRECTION_SOURCES.csv] | report check-report-broker-history REPORT.json HISTORY.csv EXPECTED_REPORT_ID | report check-report-broker-worksheet PACKAGE_DIR ORIGINALS_DIR EXPECTED_REPORT_ID | report check-source-csv EVIDENCE.json ORIGINAL.csv [EXPECTED_IMPORTER_ID] | report check-figure EVIDENCE.json REPORT.json | report check-evidence EVIDENCE.json REPORT.json ORIGINAL.csv EXPECTED_REPORT_ID [EXPECTED_CSV_SHA256 [EXPECTED_EVIDENCE_SHA256 [EXPECTED_IMPORTER_ID]]]',
    );
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Unable to read calculation.');
  process.exitCode = 1;
}

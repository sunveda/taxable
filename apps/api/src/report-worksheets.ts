import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { worksheetFiles, worksheetSchedules } from '@svdt/importers/worksheet-schedules';
import { z } from 'zod';
import { CalculationSchema, UnreportedWorksheet } from './schemas';
import { verifyReport } from './report-provenance';

const worksheetReport = z.object({
  reconciliation: CalculationSchema.shape.reconciliation
    .unwrap()
    .pick({
      statementId: true,
      form8949Worksheet: true,
    })
    .partial({ form8949Worksheet: true })
    .optional(),
  unreportedSalesWorksheet: UnreportedWorksheet.pick({
    accountName: true,
    entries: true,
  }).optional(),
});

async function regularFile(directory: string, name: string) {
  const path = join(directory, name);
  try {
    if (!(await lstat(path)).isFile()) throw new Error();
    return await readFile(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new Error('Expected a readable regular file for ' + name + '.', { cause: error });
  }
}

// Verify the retained report ID before examining the worksheet schedules.
// Only fixed filenames are read. No statement/account identifiers are echoed.
export async function checkReportWorksheets(directory: string, expectedId: string) {
  const json = await regularFile(directory, 'calculation.json');
  if (!json) throw new Error('Missing calculation.json.');
  let document: unknown;
  try {
    document = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json));
  } catch {
    throw new Error('Expected valid UTF-8 JSON in calculation.json.');
  }
  const { payload, provenance } = verifyReport(document, expectedId);
  const parsed = worksheetReport.safeParse(payload);
  if (!parsed.success) throw new Error('Invalid worksheet data in calculation.json.');
  const { files, complete } = worksheetSchedules(parsed.data);
  if (!complete) throw new Error('Cannot verify malformed draft amounts or adjustments.');
  if (!Object.keys(files).length) throw new Error('This report has no available worksheet.');
  const compared = [];
  for (const name of worksheetFiles) {
    const expected = files[name];
    const actual = await regularFile(directory, name);
    if (expected === undefined) {
      if (actual !== null) throw new Error('Unexpected ' + name + '.');
      continue;
    }
    if (actual === null) throw new Error('Missing ' + name + '.');
    if (!actual.equals(Buffer.from(expected)))
      throw new Error(name + ' differs from the saved calculation.');
    compared.push(name);
  }
  return { reportId: provenance.reportId, filesCompared: compared };
}

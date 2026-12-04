import { hash } from 'node:crypto';
import { parseBrokerStatement } from '@svdt/importers';
import { readFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';
import { ApiError } from '../../../../../lib/api-types';

const { downloadSavedCalculation, getStatement, getStatementSource } = vi.hoisted(() => ({
  downloadSavedCalculation: vi.fn(),
  getStatement: vi.fn(),
  getStatementSource: vi.fn(),
}));
vi.mock('../../../../../lib/backend', () => ({
  getBackend: () => ({ downloadSavedCalculation, getStatement, getStatementSource }),
}));
vi.mock('../../../../../lib/session', () => ({
  getSession: async () => ({ userId: 'owner', lang: 'en' }),
}));

const stored = JSON.parse(
  readFileSync(
    new URL('../../../../../../api/test/fixtures/us-2025-calculation-v0.4.0.json', import.meta.url),
    'utf8',
  ),
);
const id = stored.provenance.reportId;
const download = (query = '') =>
  GET(new Request('http://localhost/report/saved/' + id + '/accountant-package' + query), {
    params: Promise.resolve({ id }),
  });
const csv =
  'kind,asset,quantity,date_sold,proceeds_usd,basis_usd,coverage\r\nsale,BTC,0.01,2025-06-01,902.50,500,covered';
const checksum = hash('sha256', csv);
const statement = {
  id: '809fcfde-811a-472d-a24c-168e57d05b97',
  sha256: checksum,
  accountName: 'broker',
  taxYear: 2025,
  lineCount: 1,
  lines: parseBrokerStatement(csv, 2025),
};
const reconciliation = {
  statementId: statement.id,
  statementSha256: checksum,
  accountName: 'broker',
  lines: [],
  unpairedDisposals: [],
};
const entry = { id: statement.id, sha256: checksum, replacedBy: null };
const worksheet = {
  accountName: 'broker',
  statementIds: [statement.id],
  statementEvidence: [entry],
  entries: [],
};
function archive(fields: object) {
  downloadSavedCalculation.mockResolvedValueOnce(Response.json({ ...stored, ...fields }));
}
describe('archived accountant package', () => {
  beforeEach(() => vi.resetAllMocks());

  it('verifies a shared upload once and omits the superseded source from the current worksheet', async () => {
    const previous = { id: 'previous', sha256: '1'.repeat(64), replacedBy: statement.id };
    archive({
      reconciliation,
      unreportedSalesWorksheet: { ...worksheet, statementEvidence: [previous, entry] },
    });
    getStatement.mockResolvedValueOnce(statement);
    getStatementSource.mockResolvedValueOnce(new Response(csv));
    const response = await download();
    expect(response.status).toBe(200);
    expect(getStatement).toHaveBeenCalledTimes(1);
    expect(getStatementSource).toHaveBeenCalledTimes(1);
    expect(getStatementSource).toHaveBeenCalledWith('owner', statement.id);
    const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
    expect(strFromU8(files['README.txt']!)).toContain('check-report-broker-statement');
    expect(JSON.parse(strFromU8(files['worksheet-statements.json']!))).toEqual([statement]);
    expect(JSON.parse(strFromU8(files['broker-statement.json']!))).toEqual(statement);
    expect(Object.keys(files).some((key) => key.startsWith('originals/'))).toBe(false);
  });

  it.each([false, true])(
    'bundles the exact selected uploads with a separately selected predecessor: %s',
    async (reconcilePrevious) => {
      const previous = {
        ...entry,
        id: '49de11ab-b28e-4b49-8d39-d6cb9a22c579',
        replacedBy: statement.id,
      };
      const records = [statement, { ...statement, id: previous.id }];
      const bytes = Buffer.from('\uFEFF' + csv + '\r\n');
      const sha256 = hash('sha256', bytes);
      archive({
        reconciliation: {
          ...reconciliation,
          statementId: reconcilePrevious ? previous.id : statement.id,
          statementSha256: sha256,
        },
        unreportedSalesWorksheet: {
          ...worksheet,
          statementEvidence: [
            { ...previous, sha256 },
            { ...entry, sha256 },
          ],
        },
      });
      getStatement.mockImplementation(async (_userId, id) => ({
        ...records.find((r) => r.id === id),
        sha256,
      }));
      getStatementSource.mockImplementation(async () => new Response(bytes));
      const response = await download('?originals=1');
      expect(response.status).toBe(200);
      expect(response.headers.get('Content-Disposition')).toContain(
        '-accountant-with-originals.zip',
      );
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
      const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
      const ids = reconcilePrevious ? [previous.id, statement.id] : [statement.id];
      expect(
        Object.keys(files)
          .filter((key) => key.startsWith('originals/'))
          .sort(),
      ).toEqual(ids.map((id) => 'originals/broker-statement-' + id + '.csv').sort());
      for (const id of ids)
        expect(Buffer.from(files['originals/broker-statement-' + id + '.csv']!)).toEqual(bytes);
      const guide = strFromU8(files['README.txt']!);
      expect(guide).toContain('"$package_dir/originals"');
      const reconciledId = reconcilePrevious ? previous.id : statement.id;
      expect(guide).toContain(
        `"$package_dir/originals/broker-statement-${reconciledId}.csv" "$expected_report_id" "${reconciledId}" "$package_dir/broker-source-lines.csv"`,
      );
      expect(guide).not.toContain('"$snapshot_file"');
      expect(getStatementSource).toHaveBeenCalledTimes(ids.length);
    },
  );

  it('prints the reconciliation command for a report without an account-wide worksheet', async () => {
    archive({ reconciliation });
    getStatement.mockResolvedValueOnce(statement);
    getStatementSource.mockResolvedValueOnce(new Response(csv));
    const response = await download('?originals=1');
    expect(response.status).toBe(200);
    const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
    const commands = strFromU8(files['README.txt']!)
      .split('\n')
      .filter((line) => line.startsWith('pnpm '));
    expect(commands).toContain(
      `pnpm --filter @svdt/api --silent report check-report-broker-statement "$package_dir/calculation.json" "$package_dir/broker-statement.json" "$package_dir/originals/broker-statement-${statement.id}.csv" "$expected_report_id" "${statement.id}" "$package_dir/broker-source-lines.csv"`,
    );
    expect(commands.some((line) => line.includes('check-report-broker-worksheet'))).toBe(false);
  });

  it.each([
    {},
    { reconciliation: { ...reconciliation, statementSha256: undefined } },
    {
      reconciliation,
      unreportedSalesWorksheet: {
        accountName: 'broker',
        statementIds: [statement.id, statement.id],
        entries: [],
      },
    },
    {
      unreportedSalesWorksheet: {
        ...worksheet,
        statementIds: ['../unexpected'],
        statementEvidence: [{ ...entry, id: '../unexpected' }],
      },
    },
  ])('withholds the originals bundle for missing or invalid saved selections', async (fields) => {
    archive(fields);
    const response = await download('?originals=1');
    expect(response.status).toBe(409);
    expect(response.headers.has('Content-Disposition')).toBe(false);
    expect(getStatementSource).not.toHaveBeenCalled();
  });

  it('withholds the entire originals bundle if the final source was altered', async () => {
    const other = '49de11ab-b28e-4b49-8d39-d6cb9a22c579';
    archive({
      reconciliation,
      unreportedSalesWorksheet: {
        ...worksheet,
        statementIds: [statement.id, other],
        statementEvidence: [entry, { ...entry, id: other }],
      },
    });
    getStatement.mockImplementation(async (_userId, id) => ({ ...statement, id }));
    getStatementSource.mockImplementation(
      async (_userId, id) => new Response(id === other ? csv + ' ' : csv),
    );
    const response = await download('?originals=1');
    expect(response.status).toBe(409);
    expect(response.headers.has('Content-Disposition')).toBe(false);
  });

  it.each(['?originals=0', '?originals=1&originals=1'])(
    'rejects invalid originals selection %s',
    async (query) => {
      expect((await download(query)).status).toBe(400);
      expect(downloadSavedCalculation).not.toHaveBeenCalled();
    },
  );

  it.each([{ reconciliation }, { unreportedSalesWorksheet: worksheet }])(
    'withholds same-length rows altered after saving',
    async (fields) => {
      archive(fields);
      getStatement.mockResolvedValueOnce({
        ...statement,
        lines: [{ ...statement.lines[0], proceeds: '900.00' }],
      });
      getStatementSource.mockResolvedValueOnce(new Response(csv));
      const response = await download();
      expect(response.status).toBe(409);
      expect(response.headers.has('Content-Disposition')).toBe(false);
      expect(await response.text()).toContain('broker statement');
    },
  );

  it('checks a legacy reconciliation against the checksum from its account worksheet', async () => {
    const earlier = { ...reconciliation, statementSha256: undefined };
    archive({ reconciliation: earlier, unreportedSalesWorksheet: worksheet });
    getStatement.mockResolvedValueOnce({ ...statement, sha256: hash('sha256', csv + '\n') });
    const response = await download();
    expect(response.status).toBe(409);
    expect(response.headers.has('Content-Disposition')).toBe(false);
    expect(getStatementSource).not.toHaveBeenCalled();
  });

  it('withholds replaced bytes even when the normalized values still match', async () => {
    archive({ reconciliation });
    getStatement.mockResolvedValueOnce(statement);
    getStatementSource.mockResolvedValueOnce(new Response(csv + '\n'));
    expect((await download()).status).toBe(409);
  });

  it('rejects disagreeing worksheet checksums before fetching any original', async () => {
    archive({
      reconciliation,
      unreportedSalesWorksheet: {
        ...worksheet,
        statementEvidence: [{ ...entry, sha256: '0'.repeat(64) }],
      },
    });
    expect((await download()).status).toBe(409);
    expect(getStatement).not.toHaveBeenCalled();
    expect(getStatementSource).not.toHaveBeenCalled();
  });

  it.each([
    { entries: [] },
    { entries: [entry, entry] },
    { entries: [entry, { ...entry, replacedBy: entry.id }] },
    { entries: [entry, { ...entry, id: 'old', replacedBy: 'missing' }] },
    { entries: [entry, { ...entry, id: 'old', replacedBy: entry.id, sha256: 'invalid' }] },
    { entries: [{ ...entry, replacedBy: 'another' }] },
  ])('rejects incomplete or ambiguous current evidence', async ({ entries }) => {
    archive({ unreportedSalesWorksheet: { ...worksheet, statementEvidence: entries } });
    getStatement.mockResolvedValue(statement);
    getStatementSource.mockImplementation(async () => new Response(csv));
    expect((await download()).status).toBe(409);
    expect(getStatement).not.toHaveBeenCalled();
  });

  it('includes every statement named by an account worksheet beyond a list page', async () => {
    const ids = Array.from({ length: 53 }, (_, i) => 'statement-' + i);
    const json = JSON.stringify({
      ...stored,
      unreportedSalesWorksheet: { accountName: 'broker', statementIds: ids, entries: [] },
    });
    downloadSavedCalculation.mockResolvedValue(new Response(json));
    getStatement.mockImplementation(async (owner: string, statementId: string) => {
      expect(owner).toBe('owner');
      return {
        id: statementId,
        accountName: 'broker',
        taxYear: 2025,
        sha256: 'a'.repeat(64),
        lineCount: 0,
        lines: [],
      };
    });
    const response = await download();
    expect(response.status).toBe(200);
    expect(getStatementSource).not.toHaveBeenCalled();
    expect(downloadSavedCalculation).toHaveBeenCalledWith('owner', id, true);
    const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
    expect(strFromU8(files['calculation.json']!)).toBe(json);
    expect(
      JSON.parse(strFromU8(files['worksheet-statements.json']!)).map((s: { id: string }) => s.id),
    ).toEqual(ids);
  });

  it.each([undefined, { ...stored.provenance, reportId: '0'.repeat(64) }])(
    'withholds the ZIP when the returned calculation lacks the requested report ID',
    async (provenance) => {
      getStatement.mockClear();
      downloadSavedCalculation.mockResolvedValueOnce(
        Response.json({
          ...stored,
          provenance,
          unreportedSalesWorksheet: {
            accountName: 'broker',
            statementIds: ['unexpected'],
            entries: [],
          },
        }),
      );
      const response = await download();
      expect(response.status).toBe(502);
      expect(response.headers.has('Content-Disposition')).toBe(false);
      expect(await response.text()).toContain('could not be verified');
      expect(getStatement).not.toHaveBeenCalled();
    },
  );

  it('explains an integrity failure without recommending the unverified archive', async () => {
    downloadSavedCalculation.mockRejectedValueOnce(
      new ApiError(409, 'invalid_saved_calculation', 'verification failed'),
    );
    const response = await download();
    expect(response.status).toBe(409);
    expect(response.headers.has('Content-Disposition')).toBe(false);
    const text = await response.text();
    expect(text).toContain('could not be verified');
    expect(text).not.toContain('download the original JSON');
  });

  it('rejects a partial statement without serving a ZIP', async () => {
    downloadSavedCalculation.mockResolvedValue(
      new Response(
        JSON.stringify({
          ...stored,
          unreportedSalesWorksheet: { accountName: 'broker', statementIds: ['old'], entries: [] },
        }),
      ),
    );
    getStatement.mockResolvedValue({
      id: 'old',
      accountName: 'broker',
      taxYear: 2025,
      lineCount: 2,
      lines: [],
    });
    const response = await download();
    expect(response.status).toBe(409);
    expect(response.headers.has('Content-Disposition')).toBe(false);
    expect(await response.text()).toContain('download the original JSON');
  });
});

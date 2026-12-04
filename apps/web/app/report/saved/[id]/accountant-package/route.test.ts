import { readFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import { GET } from './route';
import { ApiError } from '../../../../../lib/api-types';

const { downloadSavedCalculation, getStatement } = vi.hoisted(() => ({
  downloadSavedCalculation: vi.fn(),
  getStatement: vi.fn(),
}));
vi.mock('../../../../../lib/backend', () => ({
  getBackend: () => ({ downloadSavedCalculation, getStatement }),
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
const download = () =>
  GET(new Request('http://localhost/report/saved/' + id + '/accountant-package'), {
    params: Promise.resolve({ id }),
  });
describe('archived accountant package', () => {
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

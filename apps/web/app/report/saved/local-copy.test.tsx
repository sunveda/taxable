import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { worksheetSchedules } from '@svdt/importers/worksheet-schedules';
import { LocalCopy, compareLocalCopy, compareWorksheetCopies } from './local-copy';
import { t } from '../../../lib/i18n';

const id = 'a'.repeat(64);
const original = '{"通貨":"円","amount":"1.01"}\n';

function reference(body = original, status = 200, type = 'application/json') {
  const fetch = vi.fn(
    async () => new Response(body, { status, headers: { 'Content-Type': type } }),
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

afterEach(() => vi.unstubAllGlobals());

it('does not fetch a report when rendering a localized file picker', () => {
  const get = reference();
  for (const lang of ['en', 'ja'] as const) {
    const messages = t(lang).report.localCopy;
    const html = renderToStaticMarkup(<LocalCopy id={id} messages={messages} />);
    expect(html).toContain(messages.title);
    expect(html).toContain('type="file"');
    expect(html).toContain('role="status"');
    expect(html).not.toContain('<form');
  }
  expect(get).not.toHaveBeenCalled();
});

it('only requests the verified report without sending any file data', async () => {
  const get = reference(original, 200, 'application/json; charset=utf-8');
  const signal = new AbortController().signal;
  expect(await compareLocalCopy(id, new File([original], 'private.json'), signal)).toBe(true);
  expect(get).toHaveBeenCalledExactlyOnceWith('/report/saved/' + id + '/download?verify=1', {
    cache: 'no-store',
    redirect: 'error',
    signal,
  });
});

it.each([original.trim(), original.replace('1.01', '1.00'), '\uFEFF' + original, original + ' '])(
  'checks the exact original bytes',
  async (changed) => {
    reference();
    expect(await compareLocalCopy(id, new Blob([changed]), new AbortController().signal)).toBe(
      false,
    );
  },
);

it('does not load a mismatched file into memory', async () => {
  reference();
  const local = new Blob(['x']);
  const read = vi.spyOn(local, 'arrayBuffer');
  expect(await compareLocalCopy(id, local, new AbortController().signal)).toBe(false);
  expect(read).not.toHaveBeenCalled();
});

it('rejects a missing reference, verification failure, partial or non-JSON response', async () => {
  for (const [status, type, body] of [
    [502, 'application/json', original],
    [200, 'text/html', original],
    [206, 'application/json', original],
    [200, 'application/json', ''],
  ] as const) {
    reference(body, status, type);
    await expect(
      compareLocalCopy(id, new Blob([body]), new AbortController().signal),
    ).rejects.toThrow();
  }
});

it('rejects malformed IDs before any request', async () => {
  const get = reference();
  await expect(
    compareLocalCopy('../bad', new Blob(), new AbortController().signal),
  ).rejects.toThrow();
  expect(get).not.toHaveBeenCalled();
});

const saved = {
  provenance: { reportId: id },
  unreportedSalesWorksheet: {
    accountName: '取引所',
    entries: [
      {
        disposalId: '売却',
        status: 'draft',
        columns: {
          box: 'I',
          description: '1 XYZ',
          dateAcquired: '2025-01-02',
          dateSold: '2025-03-02',
          proceeds: '11.10',
          costBasis: '10.50',
          gain: '0.60',
          adjustment: null,
          adjustmentCode: null,
        },
      },
    ],
  },
} as const;
const schedule = 'unreported-sales-worksheet.csv';
const totals = 'unreported-draft-totals.csv';
const csv = worksheetSchedules(saved).files;
const rows = new File([csv[schedule]!], schedule);
const sums = new File([csv[totals]!], totals);

function worksheets(files: File[]) {
  return compareWorksheetCopies(id, files, new AbortController().signal);
}

it('compares a full set in schedule order with one verified request and no upload', async () => {
  const get = reference(JSON.stringify(saved));
  await expect(worksheets([sums, rows])).resolves.toEqual({
    status: 'allMatch',
    checks: [
      { name: schedule, result: 'same' },
      { name: totals, result: 'same' },
    ],
  });
  expect(get).toHaveBeenCalledExactlyOnceWith('/report/saved/' + id + '/download?verify=1', {
    cache: 'no-store',
    redirect: 'error',
    signal: expect.any(AbortSignal),
  });
});

it('rejects unrelated or renamed files before fetching or reading any selection', async () => {
  const get = reference();
  const foreign = new File(['private'], 'statement-private.csv');
  const read = vi.spyOn(foreign, 'arrayBuffer');
  await expect(worksheets([rows, sums, foreign])).resolves.toEqual({ status: 'unsupported' });
  expect(read).not.toHaveBeenCalled();
  expect(get).not.toHaveBeenCalled();
});

it('reports missing, extra and duplicate filenames without claiming a complete match', async () => {
  reference(JSON.stringify(saved));
  await expect(
    worksheets([rows, rows, new File([''], 'draft-8949-worksheet.csv')]),
  ).resolves.toEqual({
    status: 'review',
    checks: [
      { name: 'draft-8949-worksheet.csv', result: 'extra' },
      { name: schedule, result: 'duplicate' },
      { name: totals, result: 'missing' },
    ],
  });
});

it('flags a one-cent edit while retaining the row result', async () => {
  reference(JSON.stringify(saved));
  const change = new File([csv[totals]!.replace('0.60', '0.61')], totals);
  await expect(worksheets([rows, change])).resolves.toEqual({
    status: 'review',
    checks: [
      { name: schedule, result: 'same' },
      { name: totals, result: 'changed' },
    ],
  });
});

it('does not require subtotals when no sale contributes a draft', async () => {
  const noDrafts = {
    ...saved,
    unreportedSalesWorksheet: {
      accountName: 'X',
      entries: [{ status: 'reported', disposalId: '1' }],
    },
  } as const;
  reference(JSON.stringify(noDrafts));
  const only = new File([worksheetSchedules(noDrafts).files[schedule]!], schedule);
  await expect(worksheets([only])).resolves.toEqual({
    status: 'allMatch',
    checks: [{ name: schedule, result: 'same' }],
  });
});

it('distinguishes unavailable worksheets from unverifiable references', async () => {
  reference(JSON.stringify({ provenance: { reportId: id } }));
  await expect(worksheets([rows])).resolves.toEqual({ status: 'unavailable' });
  for (const invalid of [
    JSON.stringify(saved).replace(id, 'b'.repeat(64)),
    JSON.stringify(saved).replace('0.60', 'bad'),
    '{',
  ]) {
    reference(invalid);
    await expect(worksheets([rows, sums])).rejects.toThrow();
  }
});

it('stops before reading another file on cancellation', async () => {
  reference(JSON.stringify(saved));
  const controller = new AbortController();
  const first = new File([rows], schedule);
  vi.spyOn(first, 'arrayBuffer').mockImplementation(() => {
    controller.abort();
    return rows.arrayBuffer();
  });
  const other = new File([sums], totals);
  const read = vi.spyOn(other, 'arrayBuffer');
  await expect(compareWorksheetCopies(id, [first, other], controller.signal)).rejects.toThrow();
  expect(read).not.toHaveBeenCalled();
});

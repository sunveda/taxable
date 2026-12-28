import { it, expect, vi } from 'vitest';
import { previewBrokerStatement } from './preview-broker-statement';
import { maxStatementBytes } from './upload-limits';

const header =
  'kind,asset,quantity,date_sold,proceeds_usd,basis_usd,coverage,date_acquired,basis_reported,sale_transaction_id';
const sale = 'sale,PRIVATE,1.2011,2026-04-03,555.23,,covered,2024-02-29,yes,private-ref';
const file = (text: string) => new File([text], 'private.csv');
const check = (...rows: string[]) =>
  previewBrokerStatement(file([header, ...rows].join('\r\n')), 2026);

it('returns only counts after checking all rows, distinguishing omitted and zero basis', async () => {
  const text = [
    '\uFEFF' + header,
    sale,
    'aggregate,COIN,4,,10.05,0,unknown,,,',
    sale.replace(',,covered', ',000.000,noncovered'),
    sale.replace(',,covered', ',0.0001,covered'),
  ].join('\n');
  expect(await previewBrokerStatement(file(text), 2026)).toEqual({
    ok: true,
    sales: 3,
    aggregates: 1,
    missingBasis: 1,
    zeroBasis: 2,
    unknownCoverage: 1,
  });
});

it('provides one safe code and physical start line per invalid record and limits displayed examples', async () => {
  const report = await check(
    sale,
    'sale,"PRIVATE\nASSET",0,2026-01-01,5,,unknown,,,',
    sale.replace('sale', 'other'),
    sale.replace('1.2011', '0'),
    sale.replace('2026', '2025'),
    sale.replace('2024', '2027'),
    sale.replace('555.23', '=SUM(1)'),
    sale.replace(',,covered', ',-3,covered'),
    sale.replace('yes', 'bad'),
    sale.replace('private-ref', 'x'.repeat(257)),
  );
  if (report.ok || report.reason !== 'issues') throw Error('expected issues');
  expect(report.count).toBe(9);
  expect(report.examples).toHaveLength(5);
  expect(JSON.stringify(report)).not.toMatch(/PRIVATE|private|1\.2011|555\.23|SUM|sales/);
  expect(await report.file.text()).toBe(
    'issue,source_line\r\nasset,3\r\nkind,5\r\nquantity,6\r\ndate_sold,7\r\ndate_acquired,8\r\nproceeds_usd,9\r\nbasis_usd,10\r\nbasis_reported,11\r\nsale_transaction_id,12\r\n',
  );
});

it('stops on invalid headers, quotes, encoding and row bounds without guessing record boundaries', async () => {
  for (const [text, code, line] of [
    [header + ',kind\n' + sale, 'columns', 1],
    [header, 'row_count', 1],
    [header + '\n' + sale + '\n"bad', 'unclosed_csv_quote', 3],
    [header + '\nsa"le,private', 'invalid_csv_quote', 2],
    [header + '\n' + (sale + '\n').repeat(1001), 'row_count', 1],
  ] as const)
    expect(await previewBrokerStatement(file(text), 2026)).toEqual({
      ok: false,
      reason: 'structure',
      code,
      line,
    });
  expect(
    await previewBrokerStatement(new File([new Uint8Array([255])], 'private.csv'), 2026),
  ).toEqual({ ok: false, reason: 'encoding' });
  expect(
    await previewBrokerStatement(file(header + '\n' + (sale + '\n').repeat(1000)), 2026),
  ).toMatchObject({ ok: true, sales: 1000 });
});

it('checks year and byte limit before reading and hides file errors', async () => {
  for (const missing of [null, file(''), file('x'.repeat(maxStatementBytes + 1))]) {
    const read = missing && vi.spyOn(missing, 'arrayBuffer');
    expect(await previewBrokerStatement(missing, 2026)).toEqual({ ok: false, reason: 'file' });
    if (read) expect(read).not.toHaveBeenCalled();
  }
  const source = file(sale);
  const read = vi.spyOn(source, 'arrayBuffer').mockRejectedValue(new Error('private'));
  expect(await previewBrokerStatement(source, 2024)).toEqual({ ok: false, reason: 'year' });
  expect(read).not.toHaveBeenCalled();
  expect(await previewBrokerStatement(source, 2026)).toEqual({ ok: false, reason: 'failed' });
});

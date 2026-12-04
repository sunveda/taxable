import { hash } from 'node:crypto';
import { fingerprintReport } from '@svdt/tax-engine/report-provenance';
import { describe, expect, it } from 'vitest';
import {
  checkBrokerStatement,
  checkReportBrokerHistory,
  checkReportBrokerStatement,
  checkReportBrokerWorksheet,
} from '../src/report-broker-statement';

const csv = Buffer.from(
  '\uFEFFkind,asset,quantity,date_sold,proceeds_usd,basis_usd,coverage,sale_transaction_id\r\n\r\nsale,BTC,0.010000000000000001,2025-08-01,-0.50,0,covered,"order,1"\r\naggregate,ETH,2,,123.00,,unknown,',
);
const sha256 = hash('sha256', csv);
const id = '4be877df-a807-4dd7-ab72-610fdfe34bb3';
const statement = {
  id,
  sha256,
  accountName: 'broker',
  taxYear: 2025,
  lineCount: 2,
  createdAt: '2025-12-31T12:00:00Z',
  lines: [
    {
      sourceLine: 3,
      kind: 'sale',
      asset: 'BTC',
      quantity: '0.010000000000000001',
      dateSold: '2025-08-01',
      proceeds: '-0.50',
      costBasis: '0',
      coverage: 'covered',
      dateAcquired: null,
      basisReported: null,
      saleTransactionId: 'order,1',
    },
    {
      sourceLine: 4,
      kind: 'aggregate',
      asset: 'ETH',
      quantity: '2',
      dateSold: null,
      proceeds: '123.00',
      costBasis: null,
      coverage: 'unknown',
      dateAcquired: null,
      basisReported: null,
    },
  ],
};
const verify = (snapshot: unknown) => checkBrokerStatement(snapshot, csv, id, sha256);

describe('offline broker statement verification', () => {
  it('checks the physical lines and exact decimal strings of a single or selected worksheet snapshot', () => {
    const valid = { statementId: id, sha256, rowCount: 2 };
    expect(verify(statement)).toEqual(valid);
    expect(verify([{ ...statement, id: 'other' }, statement])).toEqual(valid);
  });

  it('requires an unambiguous statement ID', () => {
    for (const snapshots of [[], [statement, statement], [{ ...statement, id: 'other' }]]) {
      expect(() => verify(snapshots)).toThrow('exactly one');
    }
  });

  it.each([
    { lineCount: 1 },
    { lines: statement.lines.slice(0, 1) },
    { lines: [...statement.lines].reverse() },
    ...[
      { sourceLine: 2 },
      { quantity: '0.01' },
      { costBasis: null },
      { saleTransactionId: 'another' },
      { unverified: 'added' },
    ].map((change) => ({ lines: [{ ...statement.lines[0], ...change }, statement.lines[1]] })),
  ])('rejects altered or incomplete normalized rows', (change) => {
    expect(() => verify({ ...statement, ...change })).toThrow('rows differ');
  });

  it('compares the actual bytes against both the recorded and independently retained checksums', () => {
    const edited = csv.subarray(3);
    expect(() => checkBrokerStatement(statement, edited, id, sha256)).toThrow('SHA-256');
    expect(() => verify({ ...statement, sha256: '0'.repeat(64) })).toThrow('SHA-256');
    expect(() =>
      checkBrokerStatement({ ...statement, sha256: hash('sha256', edited) }, edited, id, sha256),
    ).toThrow('SHA-256');
  });
});

describe('report-bound broker statement verification', () => {
  const other = 'b009fde6-ee36-4d6a-97b7-a079b9825821';
  const evidence = { id, sha256, replacedBy: null };
  const worksheet = { accountName: 'broker', statementIds: [id], statementEvidence: [evidence] };
  const comparison = { statementId: id, accountName: 'broker', statementSha256: sha256 };
  function sealed(selections: object) {
    const payload = { taxYear: 2025, ...selections };
    const inputs = {
      ledger: [],
      overrides: [],
      prices: [],
      openingPositions: [],
      settings: {},
      brokerEvidence: [],
    };
    const { provenance } = fingerprintReport(payload, inputs, (text) => hash('sha256', text));
    return { ...payload, provenance };
  }
  it('checks the complete archived history against a separately identified report', () => {
    const oldSha = '2'.repeat(64);
    const report = sealed({
      unreportedSalesWorksheet: {
        ...worksheet,
        statementEvidence: [{ id: other, sha256: oldSha, replacedBy: id }, evidence],
      },
    });
    const header = '\uFEFFid,sha256,replacedBy\r\n';
    const oldRow = `${other},${oldSha},${id}\r\n`;
    const currentRow = `${id},${sha256},\r\n`;
    const history = header + oldRow + currentRow;
    const reportId = report.provenance.reportId;
    const check = (text: string, expectedId = reportId) =>
      checkReportBrokerHistory(report, Buffer.from(text), expectedId);
    expect(check(history)).toEqual({ reportId, statementsCompared: 2 });
    expect(() => check(history, '0'.repeat(64))).toThrow();
    for (const changed of [
      header + oldRow,
      history + oldRow,
      header + currentRow + oldRow,
      history.replace(oldSha, sha256),
      history.replace(id + '\r\n', '\r\n'),
      history.slice(1),
      history.replaceAll('\r\n', '\n'),
    ])
      expect(() => check(changed)).toThrow('history CSV differs');
  });

  it('distinguishes empty history, unrecorded history and contradictory replacements', () => {
    const header = Buffer.from('\uFEFFid,sha256,replacedBy\r\n');
    function verifyHistory(selection: object) {
      const report = sealed({ unreportedSalesWorksheet: selection });
      return checkReportBrokerHistory(report, header, report.provenance.reportId);
    }
    const empty = { accountName: 'broker', statementIds: [] };
    expect(verifyHistory({ ...empty, statementEvidence: [] }).statementsCompared).toBe(0);
    expect(() => verifyHistory(empty)).toThrow('did not record');
    expect(() =>
      verifyHistory({ ...worksheet, statementEvidence: [{ ...evidence, replacedBy: other }] }),
    ).toThrow('inconsistent');
  });

  function check(selections: object, snapshot: unknown = statement) {
    const report = sealed(selections);
    return checkReportBrokerStatement(report, snapshot, csv, report.provenance.reportId, id);
  }

  it.each([
    { reconciliation: comparison },
    { unreportedSalesWorksheet: worksheet },
    {
      reconciliation: { ...comparison, statementSha256: undefined },
      unreportedSalesWorksheet: {
        ...worksheet,
        statementIds: [other],
        statementEvidence: [
          { ...evidence, replacedBy: other },
          { ...evidence, id: other, sha256: '1'.repeat(64) },
        ],
      },
    },
    {
      reconciliation: { ...comparison, statementSha256: undefined },
      unreportedSalesWorksheet: worksheet,
    },
  ])('checks the selected upload using a checksum from the saved report', (selections) => {
    expect(check(selections, [statement])).toEqual({
      reportId: sealed(selections).provenance.reportId,
      statementId: id,
      sha256,
      rowCount: 2,
    });
  });

  it.each([
    [{}, 'did not select'],
    [{ reconciliation: { ...comparison, statementSha256: undefined } }, 'did not record'],
    [
      { unreportedSalesWorksheet: { ...worksheet, statementEvidence: undefined } },
      'did not record',
    ],
    [
      {
        unreportedSalesWorksheet: {
          ...worksheet,
          statementIds: [other],
          statementEvidence: [
            { ...evidence, replacedBy: other },
            { ...evidence, id: other },
          ],
        },
      },
      'did not select',
    ],
    [
      { unreportedSalesWorksheet: { ...worksheet, statementEvidence: [evidence, evidence] } },
      'inconsistent',
    ],
    [
      {
        reconciliation: comparison,
        unreportedSalesWorksheet: {
          ...worksheet,
          statementEvidence: [{ ...evidence, sha256: '0'.repeat(64) }],
        },
      },
      'disagree',
    ],
    [
      {
        reconciliation: comparison,
        unreportedSalesWorksheet: { ...worksheet, accountName: 'another broker' },
      },
      'account or year',
    ],
  ] as const)('rejects a missing, superseded or contradictory selection', (selections, error) => {
    expect(() => check(selections)).toThrow(error);
  });

  it('checks the account, year, exact rows and CSV bytes', () => {
    const selections = { reconciliation: comparison };
    expect(() => check(selections, { ...statement, taxYear: 2024 })).toThrow('account or year');
    expect(() => check(selections, { ...statement, accountName: 'elsewhere' })).toThrow(
      'account or year',
    );
    expect(() =>
      check(selections, { ...statement, lines: [...statement.lines].reverse() }),
    ).toThrow('rows differ');
    const report = sealed(selections);
    expect(() =>
      checkReportBrokerStatement(
        report,
        statement,
        csv.subarray(3),
        report.provenance.reportId,
        id,
      ),
    ).toThrow('SHA-256');
  });

  const columns =
    'sourceLine,kind,asset,quantity,dateSold,proceeds,costBasis,coverage,dateAcquired,saleTransactionId,basisReported';
  const sale = '3,sale,BTC,0.010000000000000001,2025-08-01,-0.50,0,covered,,"order,1",';
  const aggregate = '4,aggregate,ETH,2,,123.00,,unknown,,,';
  const schedule = (...rows: string[]) => Buffer.from('\uFEFF' + rows.join('\r\n') + '\r\n');
  const single = schedule(columns, sale, aggregate);
  function verifySchedule(selections: object, snapshots: unknown, sheet: Uint8Array) {
    const report = sealed(selections);
    return checkReportBrokerStatement(
      report,
      snapshots,
      csv,
      report.provenance.reportId,
      id,
      sheet,
    );
  }

  it('compares the original reconciliation schedule byte for byte', () => {
    const selections = { reconciliation: comparison };
    expect(verifySchedule(selections, statement, single)).toEqual({
      ...check(selections),
      scheduleRowsCompared: 2,
    });
    for (const changed of [
      single.subarray(3),
      schedule(columns, sale),
      schedule(columns, aggregate, sale),
      schedule(columns, sale, aggregate, aggregate),
      schedule(columns.slice(1), sale, aggregate),
      schedule(columns, sale.replace('-0.50', '-0.5'), aggregate),
      Buffer.from(single.toString().replaceAll('\r\n', '\n')),
    ]) {
      expect(() => verifySchedule(selections, statement, changed)).toThrow(
        'differs from its normalized snapshots',
      );
    }
  });

  it('checks the whole worksheet in report order, including rows from other statements', () => {
    const selections = {
      unreportedSalesWorksheet: {
        ...worksheet,
        statementIds: [id, other],
        statementEvidence: [evidence, { ...evidence, id: other }],
      },
    };
    const second = { ...statement, id: other };
    const sheet = schedule(
      'statementId,' + columns,
      id + ',' + sale,
      id + ',' + aggregate,
      other + ',' + sale,
      other + ',' + aggregate,
    );
    expect(verifySchedule(selections, [statement, second], sheet)).toMatchObject({
      rowCount: 2,
      scheduleRowsCompared: 4,
    });
    for (const docs of [[second, statement], [statement], [statement, second, second], statement]) {
      expect(() => verifySchedule(selections, docs, sheet)).toThrow('statements selected');
    }
    for (const changes of [
      { accountName: 'another' },
      { taxYear: 2024 },
      { lineCount: 1 },
      { sha256: '0'.repeat(64) },
    ]) {
      expect(() =>
        verifySchedule(selections, [statement, { ...second, ...changes }], sheet),
      ).toThrow('metadata');
    }
    expect(() =>
      verifySchedule(
        selections,
        [statement, { ...second, lines: [...second.lines].reverse() }],
        sheet,
      ),
    ).toThrow('differs from its normalized snapshots');
    expect(() => verifySchedule(selections, [statement, second], single)).toThrow(
      'differs from its normalized snapshots',
    );
  });

  it('checks every current original against its own saved checksum and exact rows', async () => {
    const secondCsv = Buffer.from(csv.toString().replace('123.00', '720.10'));
    const second = {
      ...statement,
      id: other,
      sha256: hash('sha256', secondCsv),
      lines: [statement.lines[0], { ...statement.lines[1], proceeds: '720.10' }],
    };
    const superseded = 'c2d967fd-a48f-4d9d-8a47-b15efe6aed4d';
    const report = sealed({
      unreportedSalesWorksheet: {
        ...worksheet,
        statementIds: [other, id],
        statementEvidence: [
          { ...evidence, id: superseded, replacedBy: other },
          evidence,
          { ...evidence, id: other, sha256: second.sha256 },
        ],
      },
    });
    const sheet = schedule(
      'statementId,' + columns,
      other + ',' + sale,
      other + ',' + aggregate.replace('123.00', '720.10'),
      id + ',' + sale,
      id + ',' + aggregate,
    );
    const calls: string[] = [];
    const readOriginal = async (key: string) => {
      calls.push(key);
      if (key === other) return secondCsv;
      if (key === id) return csv;
      throw new Error('Unexpected original');
    };
    const reportId = report.provenance.reportId;
    const verify = (docs: unknown, read = readOriginal) =>
      checkReportBrokerWorksheet(report, docs, sheet, reportId, read);
    expect(await verify([second, statement])).toEqual({
      reportId,
      scheduleRowsCompared: 4,
      statements: [
        { statementId: other, sha256: second.sha256, rowCount: 2 },
        { statementId: id, sha256, rowCount: 2 },
      ],
    });
    expect(calls).toEqual([other, id]);
    await expect(verify([second, statement], async () => secondCsv)).rejects.toThrow(
      `Statement ${id}: Original CSV SHA-256`,
    );
    await expect(
      verify([
        second,
        { ...statement, lines: [{ ...statement.lines[0], addedField: true }, statement.lines[1]] },
      ]),
    ).rejects.toThrow(`Statement ${id}: Normalized broker statement rows differ`);
    calls.length = 0;
    await expect(verify([statement])).rejects.toThrow('statements selected');
    await expect(verify([statement, second])).rejects.toThrow('statements selected');
    await expect(
      checkReportBrokerWorksheet(
        report,
        [second, statement],
        sheet.subarray(3),
        reportId,
        readOriginal,
      ),
    ).rejects.toThrow('differs from its normalized snapshots');
    await expect(
      checkReportBrokerWorksheet(report, [second, statement], sheet, '0'.repeat(64), readOriginal),
    ).rejects.toThrow('expected ID');
    expect(calls).toEqual([]);
  });

  it('distinguishes an empty worksheet from an absent one and rejects an unpinned upload', async () => {
    const readOriginal = async () => {
      throw new Error('unexpected file read');
    };
    const empty = sealed({
      unreportedSalesWorksheet: { ...worksheet, statementIds: [], statementEvidence: [] },
    });
    const header = schedule('statementId,' + columns);
    expect(
      await checkReportBrokerWorksheet(empty, [], header, empty.provenance.reportId, readOriginal),
    ).toEqual({ reportId: empty.provenance.reportId, scheduleRowsCompared: 0, statements: [] });
    const absent = sealed({ reconciliation: comparison });
    await expect(
      checkReportBrokerWorksheet(absent, [], header, absent.provenance.reportId, readOriginal),
    ).rejects.toThrow('account-wide worksheet');
    const legacy = sealed({
      unreportedSalesWorksheet: { ...worksheet, statementEvidence: undefined },
    });
    await expect(
      checkReportBrokerWorksheet(
        legacy,
        [statement],
        schedule('statementId,' + columns, id + ',' + sale, id + ',' + aggregate),
        legacy.provenance.reportId,
        readOriginal,
      ),
    ).rejects.toThrow('did not record a checksum');
  });

  it('checks the report identity and contents first', () => {
    const report = sealed({ reconciliation: comparison });
    expect(() => checkReportBrokerStatement(report, statement, csv, '0'.repeat(64), id)).toThrow(
      'expected ID',
    );
    expect(() =>
      checkReportBrokerStatement(
        { ...report, taxYear: 2024 },
        statement,
        csv,
        report.provenance.reportId,
        id,
      ),
    ).toThrow('output hash');
  });
});

import { hash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { checkBrokerStatement } from '../src/report-broker-statement';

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

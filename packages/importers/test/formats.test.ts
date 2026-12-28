import { describe, expect, it } from 'vitest';
import {
  bitflyerAssetLockLines,
  generatedWithdrawalFees,
  importCsv,
  linkEarlierImportEntries,
  readSourceRows,
} from '../src';

/**
 * SYNTHETIC fixtures: hand-written from the documented headers (see each importer's
 * `format.sources`), not real exports. Replace/extend with anonymized real exports before
 * marking an importer `verified`.
 */
const kinds = (r: ReturnType<typeof importCsv>) => r.events.map((e) => e.kind);

describe('canonical amount units', () => {
  const header =
    'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,fee_asset,fee_quantity,value,value_currency,sent_value,sent_value_currency,fee_value,fee_value_currency';
  const trade =
    '2025-01-01T00:00:00Z,trade,XBT,1 BTC,ETH,2 eth,BTC,0.01 XBT,100 usd,fiat:USD,15000 JPY,JPY,1 USD,USD';

  it.each([
    ['sent_quantity', '1 ETH'],
    ['received_quantity', '2 BTC'],
    ['fee_quantity', '0 USD'],
    ['value', '100 USDC'],
    ['sent_value', '15000 EUR'],
    ['fee_value', '1 JPY'],
  ])('flags only the conflicting %s row and accepts matching aliases', (column, raw) => {
    const row = trade.split(',');
    row[header.split(',').indexOf(column)] = raw;
    const r = importCsv([header, row.join(','), trade].join('\n'), { accountId: 'wallet' });
    expect(r.warnings).toEqual([
      {
        line: 2,
        code: 'invalid_number',
        message: expect.stringContaining(column),
        messageJa: expect.stringContaining(column),
      },
    ]);
    expect(r.warnings[0]?.message).not.toContain(raw);
    expect(r.events).toMatchObject([
      {
        sent: { asset: 'BTC', quantity: '1', value: { amount: '15000', currency: 'JPY' } },
        received: { asset: 'ETH', quantity: '2', value: { amount: '100', currency: 'USD' } },
        fee: { asset: 'BTC', quantity: '0.01', value: { amount: '1', currency: 'USD' } },
      },
    ]);
  });

  it('keeps a single warning per row and collects every conflicting pair only on request', () => {
    const source = header + '\n' + trade.replace('1 BTC', '1 ETH').replace('100 usd', '100 EUR');
    const receipt = importCsv(source, { accountId: 'wallet' });
    expect(receipt.unitConflicts).toBeUndefined();
    expect(receipt.stats).toEqual({ rows: 1, imported: 0, skipped: 0 });
    expect(receipt.warnings).toHaveLength(1);
    expect(receipt.warnings[0]?.messageJa).toContain(
      'sent_quantity / sent_asset, value / value_currency',
    );
    expect(
      importCsv(source, { accountId: 'wallet', trackUnitConflicts: true }).unitConflicts,
    ).toEqual([
      {
        line: 2,
        pairs: [
          ['sent_quantity', 'sent_asset'],
          ['value', 'value_currency'],
        ],
      },
    ]);
  });

  it('checks basis codes and honors explicit fiat codes that also name tokens', () => {
    const r = importCsv(
      [
        'timestamp,type,received_asset,received_quantity,cost_basis,cost_basis_currency',
        '2025-01-01T00:00:00Z,deposit,fiat:MNT,1 MNT,0 EUR,USD',
        '2025-01-02T00:00:00Z,deposit,fiat:MNT,1 mnt,0 USD,fiat:USD',
      ].join('\n'),
      { accountId: 'wallet' },
    );
    expect(r.warnings).toMatchObject([
      { line: 2, code: 'invalid_number', message: expect.stringContaining('cost_basis') },
    ]);
    expect(r.events).toMatchObject([{ received: { asset: 'fiat:MNT', quantity: '1' } }]);
  });

  it('can still identify a withdrawal fee created before unit validation', () => {
    const csv =
      'timestamp,type,id,sent_asset,sent_quantity,fee_asset,fee_quantity\n2025-01-01T00:00:00Z,withdrawal,out,BTC,1 ETH,BTC,0.01';
    expect(importCsv(csv, { accountId: 'wallet' }).events).toEqual([]);
    expect([
      ...generatedWithdrawalFees(
        Uint8Array.from(csv, (ch) => ch.charCodeAt(0)),
        'wallet',
      ),
    ]).toEqual([['line 2', 'canonical:wallet:out:fee']]);
  });
});

describe('canonical CSV column names', () => {
  it.each([
    'timestamp',
    'type',
    'id',
    'account',
    'received_quantity',
    'cost_basis',
    'sent_value_currency',
    'ledger_format',
    'text_encoding',
  ])('rejects a repeated %s heading after whitespace normalization', (column) => {
    const header = [...new Set(['timestamp', 'type', column]), ' ' + column + ' '];
    expect(() => importCsv('preamble\n' + header.join(','), { accountId: 'demo' })).toThrow(
      'Duplicate canonical CSV column "' + column + '" on line 2',
    );
  });

  it('keeps ambiguous archived CSV evidence readable without using it to retire a fee', () => {
    const header = [
      'timestamp',
      'type',
      'id',
      'sent_asset',
      'sent_quantity',
      'fee_asset',
      'fee_quantity',
    ];
    const row = ['2025-01-01T00:00:00Z', 'withdrawal', 'w1', 'BTC', '1', 'BTC', '0.05'];
    const bytes = (columns: string[], values: string[]) =>
      Uint8Array.from([columns.join(','), values.join(',')].join('\n'), (ch) => ch.charCodeAt(0));
    const ambiguous = bytes([...header, 'fee_quantity'], [...row, '0.2']);
    expect([...generatedWithdrawalFees(bytes(header, row), 'wallet')]).toEqual([
      ['line 2', 'canonical:wallet:w1:fee'],
    ]);
    // Earlier importers accepted currency-only cells and generated this fee.
    expect([
      ...generatedWithdrawalFees(bytes([...header, 'value_currency'], [...row, 'USD']), 'wallet'),
    ]).toEqual([['line 2', 'canonical:wallet:w1:fee']]);
    // A historical withdrawal could also have generated a fee while ignoring deposit basis.
    const oldBasis = bytes([...header, 'cost_basis', 'cost_basis_currency'], [...row, '50', 'USD']);
    expect([...generatedWithdrawalFees(oldBasis, 'wallet')]).toEqual([
      ['line 2', 'canonical:wallet:w1:fee'],
    ]);
    expect([...generatedWithdrawalFees(bytes(header, [...row, 'surplus']), 'wallet')]).toEqual([
      ['line 2', 'canonical:wallet:w1:fee'],
    ]);
    expect(generatedWithdrawalFees(ambiguous, 'wallet').size).toBe(0);
    expect(readSourceRows(ambiguous, 'svdt.canonical.v1', 'line 2')).toMatchObject({
      header: [...header, 'fee_quantity'],
      rows: [{ line: 2, fields: [...row, '0.2'] }],
    });
  });

  it('warns instead of truncating a canonical quantity at an unquoted comma', () => {
    const header = 'timestamp,type,received_asset,received_quantity';
    const row = '2025-01-01T00:00:00Z,deposit,BTC,';
    const source = [
      '"two',
      'line preamble"',
      header,
      row + '1,234',
      row + '1,,',
      row + '"1,234"',
    ].join('\n');
    const result = importCsv(source, { accountId: 'wallet' });
    expect(result.stats).toEqual({ rows: 3, imported: 2, skipped: 0 });
    expect(result.warnings).toMatchObject([{ line: 4, code: 'unrecognized_row' }]);
    expect(result.events).toMatchObject([
      { id: expect.stringMatching(/:2$/), received: { quantity: '1' }, sourceRef: 'line 5' },
      { received: { quantity: '1234' }, sourceRef: 'line 6' },
    ]);
    expect(
      readSourceRows(
        Uint8Array.from(source, (ch) => ch.charCodeAt(0)),
        result.importer.id,
        'line 4',
      )?.rows[0]?.fields.slice(-2),
    ).toEqual(['1', '234']);
  });

  it('ignores repeated extension headings and unnamed columns', () => {
    const result = importCsv(
      'type,timestamp,received_quantity,received_asset,tag,tag,,\ndeposit,2025-01-01T00:00:00Z,1,BTC,a,b,,',
      { accountId: 'demo' },
    );
    expect(result.events).toHaveLength(1);
    expect(result.warnings).toEqual([]);
  });
});

describe('canonical CSV', () => {
  const csv = [
    'timestamp,type,account,sent_asset,sent_quantity,received_asset,received_quantity,fee_asset,fee_quantity,value,value_currency,to_account,income_type,cost_basis,cost_basis_currency,acquired_at,id',
    '2025-01-02T10:00:00Z,trade,,USD,1000,BTC,0.01,USD,5,,,,,,,,t1',
    '2025-01-03T10:00:00Z,transfer,,BTC,0.005,,,BTC,0.0001,,,ledger,,,,,t2',
    '2025-01-04T10:00:00Z,income,,,,ETH,0.1,,,300,USD,,staking,,,,t3',
    '2025-01-05T10:00:00Z,deposit,,,,SOL,10,,,,,,,1200,USD,2023-05-01T00:00:00Z,t4',
    '2025-01-06T10:00:00Z,withdrawal,,SOL,2,,,SOL,0.001,,,,,,,,t5',
    '2025-01-07T10:00:00Z,ignore,,,,,,,,,,,,,,,t6',
    '2025-01-08T10:00:00Z,teleport,,,,,,,,,,,,,,,t7',
  ].join('\n');

  it.each(['deposit', 'income'])(
    'flags a positive fee on a %s row and accepts a separate fee row',
    (kind) => {
      const header =
        'timestamp,type,id,received_asset,received_quantity,fee_asset,fee_quantity,fee_value,fee_value_currency,value,value_currency';
      const at = '2025-05-01T00:00:00Z';
      const incoming = at + ',' + kind + ',receipt,ETH,2,';
      const parse = (rows: string[]) =>
        importCsv([header, ...rows].join('\n'), { accountId: 'wallet' });
      for (const cells of ['BTC,0.001,,,,', 'BTC,0.001,7,USD,,']) {
        const result = parse([incoming + cells, at + ',' + kind + ',other,ETH,1,BTC,0,,,,']);
        expect(result.stats).toEqual({ rows: 2, imported: 1, skipped: 0 });
        expect(result.warnings).toEqual([
          {
            line: 2,
            code: 'unrecognized_row',
            message: expect.stringContaining('separate fee row'),
          },
        ]);
        expect(result.events.map((e) => e.id)).toEqual(['canonical:wallet:other']);
        expect(result.canonicalSourceRows?.map((row) => row.id)).toEqual([
          'canonical:wallet:other',
        ]);
      }
      const corrected = parse([incoming + ',,,,,', at + ',fee,receipt-charge,,,BTC,0.001,,,7,USD']);
      expect(corrected.warnings).toEqual([]);
      expect(corrected.events).toMatchObject([
        {
          kind: kind === 'deposit' ? 'external_deposit' : 'income',
          received: { asset: 'ETH', quantity: '2' },
        },
        {
          kind: 'fee',
          fee: { asset: 'BTC', quantity: '0.001', value: { amount: '7', currency: 'USD' } },
        },
      ]);
    },
  );

  it.each([
    [
      'transfer',
      { sent_asset: 'ETH', sent_quantity: '1', to_account: 'vault' },
      { cost_basis: '0', cost_basis_currency: 'USD', acquired_at: '2024-01-01T00:00:00Z' },
    ],
    [
      'transfer',
      { sent_asset: 'ETH', sent_quantity: '1', to_account: 'vault' },
      { value: '10', value_currency: 'USD' },
    ],
    [
      'trade',
      { sent_asset: 'ETH', sent_quantity: '1', received_asset: 'BTC', received_quantity: '1' },
      { income_type: 'staking' },
    ],
    [
      'income',
      { received_asset: 'ETH', received_quantity: '1' },
      { sent_asset: 'BTC', sent_quantity: '1' },
    ],
    ['deposit', { received_asset: 'ETH', received_quantity: '1' }, { to_account: 'vault' }],
    [
      'withdrawal',
      { sent_asset: 'ETH', sent_quantity: '1' },
      { received_asset: 'BTC', received_quantity: '1' },
    ],
    ['fee', { fee_asset: 'ETH', fee_quantity: '1' }, { acquired_at: '2024-01-01T00:00:00Z' }],
  ] as const)('names the populated fields a %s row cannot record', (kind, required, extra) => {
    const headers = ['timestamp', 'type', 'id', ...Object.keys(required), ...Object.keys(extra)];
    const row = (id: string, fields: Record<string, string>) => {
      const cells: Record<string, string> = {
        timestamp: '2025-05-01T00:00:00Z',
        type: kind,
        id,
        ...fields,
      };
      return headers.map((column) => cells[column] ?? '').join(',');
    };
    const result = importCsv(
      [headers.join(','), row('bad', { ...required, ...extra }), row('good', required)].join('\n'),
      { accountId: 'wallet' },
    );
    expect(result.stats).toEqual({ rows: 2, imported: 1, skipped: 0 });
    expect(result.events.map((event) => event.id)).toEqual(['canonical:wallet:good']);
    expect(result.warnings).toMatchObject([{ line: 2, code: 'unrecognized_row' }]);
    for (const column of Object.keys(extra)) expect(result.warnings[0]?.message).toContain(column);
  });

  it('imports every event type and reports unknown rows', () => {
    const r = importCsv(csv, { accountId: 'wallet' });
    expect(r.importer.id).toBe('svdt.canonical.v1');
    expect(kinds(r)).toEqual([
      'trade',
      'transfer',
      'income',
      'external_deposit',
      'external_withdrawal',
      'fee',
    ]);
    expect(r.events[0]).toMatchObject({
      id: 'canonical:wallet:t1',
      sent: { asset: 'fiat:USD', quantity: '1000' },
      fee: { asset: 'fiat:USD', quantity: '5' },
    });
    expect(r.events[1]).toMatchObject({
      fromAccountId: 'wallet',
      toAccountId: 'ledger',
      quantity: '0.005',
    });
    expect(r.events[2]).toMatchObject({
      incomeType: 'staking',
      received: { value: { amount: '300', currency: 'USD' } },
    });
    expect(r.events[3]).toMatchObject({
      costBasis: { amount: '1200', currency: 'USD' },
      acquiredAt: '2023-05-01T00:00:00Z',
    });
    expect(r.warnings).toEqual([
      { line: 8, code: 'unknown_type', message: 'Unknown type "teleport".' },
    ]);
    expect(r.stats).toEqual({ rows: 7, imported: 5, skipped: 1 });
  });
});

describe('Coinbase', () => {
  const header =
    'ID,Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,Price at Transaction,Subtotal,Fees and/or Spread,Notes';
  it.each(header.split(','))('flags the header line for a repeated %s column', (column) => {
    const csv = [
      '"report\rnotes"',
      header + ', ' + column.replaceAll(' ', '  ') + ' ',
      'x,2025-01-01T00:00:00Z,Buy,BTC,2,USD,10,20,0,,999',
    ].join('\r\n');
    expect(() => importCsv(csv, { accountId: 'cb' })).toThrowError(
      expect.objectContaining({ code: 'duplicate_csv_column', column, line: 3 }),
    );
  });

  it('reads short and alphanumeric Coinbase tickers on quantities, prices and fees', () => {
    const csv = [
      header,
      'buy,2025-01-01T00:00:00Z,Buy,1INCH,3 1inch,OP,2 op,,0.25 OP,',
      'income,2025-01-02T00:00:00Z,Rewards Income,ETH,0.5 eth2,USD,,20 USD,,',
      'sell,2025-01-03T00:00:00Z,Sell,OP,4 OP,RENDER,,12 RENDER,,',
      'convert,2025-01-04T00:00:00Z,Convert,1INCH,2 1INCH,USD,3 USD,,,Converted 2 1INCH to 1 OP',
    ].join('\n');
    const result = importCsv(csv, { accountId: 'wallet' });
    expect(result.warnings).toEqual([]);
    expect(result.events).toMatchObject([
      {
        sent: { asset: 'OP', quantity: '6' },
        received: { asset: '1INCH', quantity: '3' },
        fee: { asset: 'OP', quantity: '0.25' },
      },
      { received: { asset: 'ETH', quantity: '0.5', value: { amount: '20', currency: 'USD' } } },
      { sent: { asset: 'OP', quantity: '4' }, received: { asset: 'RENDER', quantity: '12' } },
      { received: { asset: 'OP', value: { amount: '6', currency: 'USD' } } },
    ]);
  });

  it('distinguishes grouped exponents, conflicting tickers and malformed Coinbase amounts', () => {
    const quantities = [
      '1 234e2',
      '1e-3 OP',
      '2 ETH2',
      '1 USD OP',
      '1 2.50 OP',
      '1 e2',
      '1 234e2 op',
    ];
    const csv = [
      header,
      ...quantities.map((quantity, i) =>
        [i, '2025-01-01T00:00:00Z', 'Receive', 'OP', quantity, '', '', '', '', ''].join(','),
      ),
    ].join('\n');
    const result = importCsv(csv, { accountId: 'wallet' });
    expect(result.events).toMatchObject([
      { received: { quantity: '123400' } },
      { received: { quantity: '0.001' } },
      { received: { quantity: '123400' } },
    ]);
    expect(result.warnings.map(({ line }) => line)).toEqual([4, 5, 6, 7]);
    expect(result.warnings[0]?.message).toBe('Quantity Transacted states ETH2 but Asset is OP.');
  });

  it('checks the currency code on the Coinbase amount used for each valuation or fee', () => {
    const rows = [
      'trade,Buy,ETH,1,JPY,20,100 USD,0,',
      'income,Rewards Income,ETH,2,EUR,10 USD,,0,',
      'move,Send,ETH,1,USD,,15 CAD,,',
      'converted,Convert,BTC,1,USD,,22 EUR,,Converted 1 BTC to 2 ETH',
      'fee,Sell,ETH,1,USD,,20,0.25 USDT,',
      'crypto,Buy,ETH,1,BTC,,0.5 XBT,0.01 BTC,',
      'ok,Receive,ETH,2,fiat:USD,9 EUR,10 usd,,',
      'zero,Rewards Income,ETH,1,JPY,,0 USD,,',
      'internal,Pro Deposit,ETH,1,USD,,55 EUR,,',
      'nonfiat,Receive,ETH,1,BTC,,1 EUR,,',
      'unknown,New type,ETH,1,JPY,,10 USD,,',
      'explicit,Buy,ETH,1,fiat:BTC,,20 XBT,,',
    ];
    const result = importCsv(
      [header, ...rows.map((row) => row.replace(',', ',2025-01-01T01:00:00Z,'))].join('\n'),
      { accountId: 'cb' },
    );
    expect(result.warnings.map(({ line, code }) => [line, code])).toEqual([
      [2, 'invalid_number'],
      [3, 'invalid_number'],
      [4, 'invalid_number'],
      [5, 'invalid_number'],
      [6, 'invalid_number'],
      [9, 'invalid_number'],
      [12, 'unknown_type'],
      [13, 'invalid_number'],
    ]);
    for (const [index, field, code] of [
      [0, 'Subtotal', 'USD'],
      [1, 'Price at Transaction', 'USD'],
      [4, 'Fees and/or Spread', 'USDT'],
    ] as const) {
      expect(result.warnings[index]?.message).toContain(field);
      expect(result.warnings[index]?.message).toContain(code);
    }
    expect(result.events).toMatchObject([
      { sent: { asset: 'BTC', quantity: '0.5' }, fee: { asset: 'BTC', quantity: '0.01' } },
      { received: { value: { amount: '10', currency: 'USD' } } },
      { id: 'coinbase:cb:nonfiat' },
    ]);
    expect(result.stats).toEqual({ rows: 12, skipped: 1, imported: 3 });
    expect(result.priorEventIdsByLine?.get(2)).toEqual(['coinbase:cb:trade']);
  });

  it('checks the asset on a quantity used for a transaction or conversion valuation', () => {
    const rows = [
      ['bad', 'Buy', 'ETH', '2 BTC', 'USD', '', '10', '', ''],
      ['sell', 'Sell', 'BTC', '-2 xbt', 'USD', '', '10', '', ''],
      ['', 'Rewards Income', 'ETH', '2 USD', 'USD', '', '12', '', ''],
      ['', 'Rewards Income', 'ETH', '2 USD', 'USD', '', '12', '', ''],
      ['send', 'Send', 'ETH', '-1 BTC', '', '', '', '', ''],
      ['receive', 'Receive', 'ETH', '2 eth', '', '', '', '', ''],
      ['valued', 'Convert', 'ETH', '2 BTC', 'USD', '10', '', '', 'Converted 2 ETH to 1 SOL'],
      ['subtotal', 'Convert', 'ETH', '2 BTC', 'USD', '10', '42', '', 'Converted 2 ETH to 1 SOL'],
      ['fiat', 'Deposit', 'JPY', '2 USD', '', '', '', '', ''],
      ['internal', 'Pro Withdrawal', 'ETH', '2 BTC', '', '', '', '', ''],
      ['bad-note-unit', 'Convert', '', '2 CAD', 'JPY', '30', '', '', 'Converted 2 BTC to 1 ETH'],
      ['note-unit', 'Convert', '', '2 xbt', 'JPY', '30', '', '', 'Converted 2 BTC to 1 ETH'],
      [
        'conflicting-note',
        'Convert',
        'DOGE',
        '2 DOGE',
        'JPY',
        '30',
        '',
        '',
        'Converted 2 BTC to 1 ETH',
      ],
    ];
    const csv = [
      header,
      ...rows.map(([id, ...fields]) => [id, '2025-01-01T00:00:00Z', ...fields].join(',')),
    ].join('\n');
    const result = importCsv(csv, { accountId: 'cb' });
    expect(result.warnings.map(({ line, code }) => [line, code])).toEqual([
      [2, 'invalid_number'],
      [4, 'invalid_number'],
      [5, 'invalid_number'],
      [6, 'invalid_number'],
      [8, 'invalid_number'],
      [12, 'invalid_number'],
      [14, 'invalid_number'],
    ]);
    expect(result.warnings[0]?.message).toBe('Quantity Transacted states BTC but Asset is ETH.');
    expect(result.events).toMatchObject([
      { id: 'coinbase:cb:sell', sent: { asset: 'BTC', quantity: '2' } },
      { id: 'coinbase:cb:receive', received: { asset: 'ETH', quantity: '2' } },
      {
        id: 'coinbase:cb:subtotal',
        received: { asset: 'SOL', value: { amount: '42', currency: 'USD' } },
      },
      {
        id: 'coinbase:cb:note-unit',
        received: { asset: 'ETH', value: { amount: '60', currency: 'JPY' } },
      },
    ]);
    expect(result.stats).toEqual({ rows: 13, imported: 4, skipped: 2 });
    expect(result.warnings.at(-1)?.message).toContain('BTC or ETH');
    const first = result.priorEventIdsByLine?.get(4)?.[0];
    expect(first).toMatch(/^coinbase:cb:/);
    expect(result.priorEventIdsByLine?.get(5)).toEqual([first + ':2']);
  });

  it('accepts extra Coinbase headings and empty columns', () => {
    const csv = header + ',tag,tag,,\n' + 'x,2025-01-01T00:00:00Z,Buy,BTC,2,USD,10,20,0,,a,b,,';
    const receipt = importCsv(csv, { accountId: 'cb' });
    expect(receipt.events).toMatchObject([{ received: { asset: 'BTC', quantity: '2' } }]);
    expect(receipt.warnings).toEqual([]);
  });

  it('uses a reported trade subtotal before a unit price and derives a value only for blank subtotals', () => {
    const header =
      'ID,Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,Price at Transaction,Subtotal';
    const prefix = (id: string, type: string) => `${id},2025-01-01 00:00:00 UTC,${type},ETH`;
    const result = importCsv(
      [
        header,
        prefix('reported', 'Advanced Trade Sell') + ',-2,USD,8.9,-18.01',
        prefix('bad-subtotal', 'Buy') + ',2,USD,9,unreadable',
        prefix('derived', 'Buy') + ',0.125,USD,2.4,',
        prefix('negative-price', 'Sell') + ',1,USD,-2,',
        prefix('zero-subtotal', 'Buy') + ',1,USD,2,0',
        prefix('zero-quantity', 'Sell') + ',0,USD,2,12',
        prefix('bad-price', 'Buy') + ',1,USD,unreadable,',
        prefix('reported-only', 'Sell') + ',1,USD,,3.5',
      ].join('\n'),
      { accountId: 'cb' },
    );
    expect(result.warnings.map(({ line, code }) => [line, code])).toEqual([
      [3, 'invalid_number'],
      [5, 'invalid_number'],
      [6, 'invalid_number'],
      [7, 'invalid_number'],
      [8, 'invalid_number'],
    ]);
    expect(result.stats).toEqual({ rows: 8, imported: 3, skipped: 0 });
    expect(result.events).toMatchObject([
      { id: 'coinbase:cb:reported', received: { asset: 'fiat:USD', quantity: '18.01' } },
      { id: 'coinbase:cb:derived', sent: { asset: 'fiat:USD', quantity: '0.3' } },
      { id: 'coinbase:cb:reported-only', received: { asset: 'fiat:USD', quantity: '3.5' } },
    ]);
  });

  it('reports unusable optional fiat valuations on income, movements and conversions', () => {
    const csv = [
      'ID,Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,Price at Transaction,Subtotal,Notes',
      'reward,2025-01-01T00:00:00Z,Staking Income,ETH,2,USD,3,"0,25",',
      'receive,2025-01-01T00:00:00Z,Receive,ETH,2,USD,"5,50",,',
      'send,2025-01-01T00:00:00Z,Send,ETH,2,USD,-4,,',
      'swap,2025-01-01T00:00:00Z,Convert,ETH,2,USD,3,nope,Converted 2 ETH to 8 SOL',
      'subtotal,2025-01-01T00:00:00Z,Reward Income,ETH,2,USD,nope,"1,234.50",',
      'unit,2025-01-01T00:00:00Z,Receive,ETH,2,USD,0.125,,',
      'zero,2025-01-01T00:00:00Z,Send,ETH,2,USD,5,0,',
      'unknown-value,2025-01-01T00:00:00Z,Reward Income,ETH,2,USD,,,',
      'internal,2025-01-01T00:00:00Z,Pro Deposit,ETH,2,USD,nope,nope,',
      'unknown-type,2025-01-01T00:00:00Z,New transaction,ETH,2,USD,nope,nope,',
    ].join('\n');

    const result = importCsv(csv, { accountId: 'cb' });
    expect(result.warnings.map(({ line, code }) => [line, code])).toEqual([
      [2, 'invalid_number'],
      [3, 'invalid_number'],
      [4, 'invalid_number'],
      [5, 'invalid_number'],
      [11, 'unknown_type'],
    ]);
    expect(result.stats).toEqual({ rows: 10, imported: 4, skipped: 1 });
    expect(result.events).toMatchObject([
      { kind: 'income', received: { value: { amount: '1234.5', currency: 'USD' } } },
      { kind: 'external_deposit', received: { value: { amount: '0.25', currency: 'USD' } } },
      { kind: 'external_withdrawal', sent: { value: { amount: '0', currency: 'USD' } } },
      { kind: 'income', received: { asset: 'ETH', quantity: '2' } },
    ]);
    expect(result.events[3]).not.toHaveProperty('received.value');
  });

  it('requires a price currency for stated Coinbase income and movement valuations and accepts genuinely unvalued rows', () => {
    const csv = [
      'ID,Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,Price at Transaction,Subtotal,Notes',
      'reward,2025-01-01T00:00:00Z,Rewards Income,ETH,1, ,,-0.00,',
      'send,2025-01-01T00:00:00Z,Send,ETH,-2,,1.25,,',
      'receive,2025-01-01T00:00:00Z,Receive,ETH,2,,,12,',
      'deposit,2025-01-01T00:00:00Z,Deposit,ETH,2,,0,,',
      'unvalued,2025-01-01T00:00:00Z,Receive,ETH,2,,,,',
      'internal,2025-01-01T00:00:00Z,Pro Deposit,ETH,2,,,4,',
      'other,2025-01-01T00:00:00Z,Unrecognized,ETH,2,,,4,',
    ].join('\n');
    const result = importCsv(csv, { accountId: 'cb' });
    expect(result.stats).toEqual({ rows: 7, imported: 1, skipped: 1 });
    expect(result.events).toMatchObject([{ id: 'coinbase:cb:unvalued' }]);
    expect(result.events[0]).not.toHaveProperty('received.value');
    expect(result.warnings.map(({ line, code }) => [line, code])).toEqual([
      [2, 'invalid_number'],
      [3, 'invalid_number'],
      [4, 'invalid_number'],
      [5, 'invalid_number'],
      [8, 'unknown_type'],
    ]);
    expect(Array.from(result.priorEventIdsByLine ?? [])).toEqual([
      [2, ['coinbase:cb:reward']],
      [3, ['coinbase:cb:send']],
      [4, ['coinbase:cb:receive']],
      [5, ['coinbase:cb:deposit']],
    ]);
    expect(result.warnings.slice(0, 4).every((w) => w.message.includes('Price Currency'))).toBe(
      true,
    );
  });

  it('rejects zero-unit Coinbase income and crypto movements while preserving skipped rows', () => {
    const csv = [
      'ID,Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,Subtotal',
      'reward,2025-01-01T00:00:00Z,Rewards Income,ETH,0,USD,25',
      'send,2025-01-01T00:00:00Z,Send,ETH,-0.000,USD,',
      'deposit,2025-01-01T00:00:00Z,Deposit,ETH,0,USD,0',
      'internal,2025-01-01T00:00:00Z,Pro Deposit,ETH,0,USD,',
      'cash,2025-01-01T00:00:00Z,Withdrawal,USD,0,USD,',
      'moved,2025-01-01T00:00:00Z,Withdrawal,ETH,-0.00000001,USD,0',
    ].join('\n');
    const result = importCsv(csv, { accountId: 'cb' });
    expect(result.warnings.map(({ line, code }) => [line, code])).toEqual([
      [2, 'invalid_number'],
      [3, 'invalid_number'],
      [4, 'invalid_number'],
    ]);
    expect(result.stats).toEqual({ rows: 6, imported: 1, skipped: 2 });
    expect(result.events).toMatchObject([
      { kind: 'external_withdrawal', sent: { quantity: '0.00000001', value: { amount: '0' } } },
    ]);
  });

  it('records a stated zero Coinbase reward price and still requires a positive trade price', () => {
    const csv = [
      'ID,Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,Price at Transaction,Subtotal',
      'reward,2025-01-01T00:00:00Z,Staking Income,ETH,2,USD,-0.00,',
      'buy,2025-01-01T00:00:00Z,Buy,ETH,2,USD,-0.00,',
      'below-zero,2025-01-01T00:00:00Z,Staking Income,ETH,2,USD,-0.00000001,',
    ].join('\n');
    const result = importCsv(csv, { accountId: 'cb' });
    expect(result.events).toMatchObject([
      {
        id: 'coinbase:cb:reward',
        received: { quantity: '2', value: { amount: '0', currency: 'USD' } },
      },
    ]);
    expect(result.warnings.map(({ line, code }) => [line, code])).toEqual([
      [3, 'invalid_number'],
      [4, 'invalid_number'],
    ]);
  });

  const feeHeader =
    'ID,Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,Subtotal,Notes,Fees and/or Spread';
  const feeRow = (id: string, type: string, currency: string, fee: string) =>
    [
      id,
      '2025-01-02 10:00:00 UTC',
      type,
      'ETH',
      '1',
      currency,
      '20',
      'Converted 1 ETH to 2 SOL',
      fee,
    ].join(',');

  it.each([
    ['Buy', 'USD', 'unreadable', 'Fees and/or Spread'],
    ['Advanced Trade Sell', 'USD', 'unreadable', 'Fees and/or Spread'],
    ['Convert', 'USD', 'unreadable', 'Fees and/or Spread'],
    ['Convert', '', '0.25', 'Price Currency'],
  ])(
    'reports an unusable %s trade fee without losing adjacent trades',
    (type, currency, fee, column) => {
      const result = importCsv(
        [
          feeHeader,
          feeRow('first', 'Sell', 'USD', '-0.50'),
          feeRow('bad', type, currency, fee),
          feeRow('last', 'Buy', 'USD', ''),
        ].join('\n'),
        { accountId: 'cb' },
      );
      expect(result.warnings).toEqual([
        { line: 3, code: 'invalid_number', message: expect.stringContaining(column) },
      ]);
      expect(result.stats).toEqual({ rows: 3, imported: 2, skipped: 0 });
      expect(result.events.map((event) => event.id)).toEqual([
        'coinbase:cb:first',
        'coinbase:cb:last',
      ]);
      expect(result.events[0]).toMatchObject({ fee: { asset: 'fiat:USD', quantity: '0.5' } });
      expect(result.events[1]).not.toHaveProperty('fee');
    },
  );

  it('accepts conversions with a zero or absent fee even without a price currency', () => {
    for (const fee of ['0', '']) {
      const result = importCsv([feeHeader, feeRow('convert', 'Convert', '', fee)].join('\n'), {
        accountId: 'cb',
      });
      expect(result.warnings).toEqual([]);
      expect(result.events[0]).toMatchObject({
        kind: 'trade',
        received: { asset: 'SOL', quantity: '2' },
      });
      expect(result.events[0]).not.toHaveProperty('fee');
    }
    const noFeeColumn = importCsv(
      [
        feeHeader.replace(',Fees and/or Spread', ''),
        feeRow('buy', 'Buy', 'USD', '').slice(0, -1),
      ].join('\n'),
      { accountId: 'cb' },
    );
    expect(noFeeColumn.warnings).toEqual([]);
    expect(noFeeColumn.events).toHaveLength(1);
    expect(noFeeColumn.events[0]).not.toHaveProperty('fee');
  });

  const csv = [
    'Transactions',
    'User,Jane Doe,00000000-0000-0000-0000-000000000000',
    'ID,Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,Price at Transaction,Subtotal,Total (inclusive of fees and/or spread),Fees and/or Spread,Notes',
    'a1,2024-01-15 17:00:00 UTC,Buy,BTC,0.1,USD,$42000.00,$4200.00,$4224.99,$24.99,Bought 0.1 BTC for $4224.99 USD',
    'a2,2024-02-01 17:00:00 UTC,Advanced Trade Sell,BTC,0.02,USD,$43000.00,$860.00,$855.70,$4.30,',
    'a3,2024-03-01 17:00:00 UTC,Convert,ETH,0.5,USD,$3000.00,$1500.00,$1500.00,$0.00,Converted 0.5 ETH to 1495.5 USDC',
    'a4,2024-04-01 17:00:00 UTC,Send,BTC,-0.05,USD,$65000.00,-$3250.00,-$3250.00,$0.00,To 0xabc',
    'a5,2024-04-02 17:00:00 UTC,Receive,SOL,10,USD,$180.00,$1800.00,$1800.00,$0.00,From external',
    'a6,2024-05-01 17:00:00 UTC,Staking Income,ETH,0.001,USD,$3100.00,$3.10,$3.10,$0.00,',
    'a7,2024-05-02 17:00:00 UTC,Learning Reward,XLM,20,USD,$0.10,$2.00,$2.00,$0.00,',
    'a8,2024-05-03 17:00:00 UTC,Deposit,USD,1000,USD,$1.00,$1000.00,$1000.00,$0.00,',
    'a9,2024-05-04 17:00:00 UTC,Pro Withdrawal,BTC,0.01,USD,$60000,$600,$600,$0.00,',
    'a10,2024-05-05 17:00:00 UTC,Mystery Bonus,BTC,0.01,USD,$60000,$600,$600,$0.00,',
  ].join('\n');

  it('requires an asset on rows that take their ledger asset from the Asset column', () => {
    const header =
      'ID,Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,Subtotal,Notes';
    const row = (id: string, type: string, asset = '', notes = '') =>
      [id, '2025-01-01T00:00:00Z', type, asset, '1', 'USD', '10', notes].join(',');
    const result = importCsv(
      [
        header,
        row('buy', 'Buy'),
        row('sell', 'Advanced Trade Sell', '  '),
        row('send', 'Send'),
        row('deposit', 'Deposit'),
        row('income', 'Reward Income'),
        row('conversion', 'Convert', '', 'Converted 1 ETH to 2 SOL'),
        row('internal', 'Pro Deposit'),
        row('unknown', 'Unknown Label'),
        row('ok', 'Staking Income', 'ETH'),
      ].join('\n'),
      { accountId: 'cb' },
    );
    expect(result.warnings.map(({ line, code }) => [line, code])).toEqual([
      [2, 'unrecognized_row'],
      [3, 'unrecognized_row'],
      [4, 'unrecognized_row'],
      [5, 'unrecognized_row'],
      [6, 'unrecognized_row'],
      [9, 'unknown_type'],
    ]);
    expect(result.warnings.slice(0, 5).every(({ message }) => message.includes('Asset'))).toBe(
      true,
    );
    expect(result.stats).toEqual({ rows: 9, imported: 2, skipped: 1 });
    expect(result.events).toMatchObject([
      { id: 'coinbase:cb:conversion', sent: { asset: 'ETH' }, received: { asset: 'SOL' } },
      { id: 'coinbase:cb:ok', received: { asset: 'ETH' } },
    ]);
  });

  it('skips the preamble and maps each transaction type', () => {
    const r = importCsv(csv, { accountId: 'coinbase' });
    expect(r.importer.id).toBe('coinbase.transactions.csv.v2');
    expect(r.importer.format.status).toBe('unverified');
    expect(kinds(r)).toEqual([
      'trade',
      'trade',
      'trade',
      'external_withdrawal',
      'external_deposit',
      'income',
      'income',
    ]);
    expect(r.events[0]).toMatchObject({
      id: 'coinbase:coinbase:a1',
      timestamp: '2024-01-15T17:00:00Z',
      sent: { asset: 'fiat:USD', quantity: '4200' },
      received: { asset: 'BTC', quantity: '0.1' },
      fee: { asset: 'fiat:USD', quantity: '24.99' },
    });
    expect(r.events[1]).toMatchObject({
      sent: { asset: 'BTC', quantity: '0.02' },
      received: { asset: 'fiat:USD', quantity: '860' },
    });
    expect(r.events[2]).toMatchObject({
      sent: { asset: 'ETH', quantity: '0.5' },
      received: { asset: 'USDC', quantity: '1495.5', value: { amount: '1500', currency: 'USD' } },
    });
    expect(r.events[3]).toMatchObject({
      sent: { asset: 'BTC', quantity: '0.05', value: { amount: '3250', currency: 'USD' } },
    });
    expect(r.events[5]).toMatchObject({
      incomeType: 'staking',
      received: { asset: 'ETH', value: { amount: '3.1' } },
    });
    expect(r.events[6]).toMatchObject({ incomeType: 'airdrop' });
    expect(r.warnings.map((w) => [w.line, w.code])).toEqual([[13, 'unknown_type']]);
    expect(r.stats).toEqual({ rows: 10, imported: 7, skipped: 2 });
  });

  it('requires the complete Coinbase note to describe a single conversion', () => {
    const header = 'ID,Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,Notes';
    const notes = [
      'Converted 1 ETH to 1 234 SOL',
      'Cancelled: Converted 1 ETH to 2 SOL',
      'Converted 1 ETH to 2 SOL and 3 BTC',
      '  converted  1 ETH to .25 1INCH  ',
    ];
    const csv = [
      header,
      ...notes.map((note, i) => `${i},2025-01-01T00:00:00Z,Convert,ETH,1,USD,"${note}"`),
    ].join('\n');
    const result = importCsv(csv, { accountId: 'wallet' });
    expect(result.events).toMatchObject([
      {
        id: 'coinbase:wallet:3',
        sent: { asset: 'ETH', quantity: '1' },
        received: { asset: '1INCH', quantity: '0.25' },
      },
    ]);
    expect(result.warnings.map(({ line, code }) => [line, code])).toEqual([
      [2, 'unrecognized_row'],
      [3, 'unrecognized_row'],
      [4, 'unrecognized_row'],
    ]);
  });

  it('preserves precise conversion amounts and flags ambiguous or zero amounts on either leg', () => {
    const header = 'ID,Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,Notes';
    const row = (id: string, sent: string, received: string) =>
      `${id},2025-01-01T00:00:00Z,Convert,ETH,1,USD,"Converted ${sent} ETH to ${received} SOL"`;
    const result = importCsv(
      [
        header,
        row('grouped', '1,234.000000000000000001', '1,234,567.25'),
        row('comma-decimal', '0,25', '1'),
        row('short-group', '2', '12,34'),
        row('fraction-group', '1.23,456', '1'),
        row('zero-sent', '0.00', '1'),
        row('zero-received', '2', '0'),
        row('fraction', '.5', '.002'),
      ].join('\n'),
      { accountId: 'cb' },
    );
    expect(result.events).toMatchObject([
      {
        id: 'coinbase:cb:grouped',
        sent: { quantity: '1234.000000000000000001' },
        received: { quantity: '1234567.25' },
      },
      { id: 'coinbase:cb:fraction', sent: { quantity: '0.5' }, received: { quantity: '0.002' } },
    ]);
    expect(result.warnings.map(({ line, code }) => [line, code])).toEqual([
      [3, 'invalid_number'],
      [4, 'invalid_number'],
      [5, 'invalid_number'],
      [6, 'invalid_number'],
      [7, 'invalid_number'],
    ]);
    expect(result.priorEventIdsByLine?.get(3)).toEqual(['coinbase:cb:comma-decimal']);
    expect(result.priorEventIdsByLine?.has(2)).toBe(false);
    expect(result.stats).toEqual({ rows: 7, imported: 2, skipped: 0 });
  });
});

describe.each([
  {
    format: 'Kraken',
    columns: 'txid,refid,time,type,subtype,asset,amount,fee',
    row: 'L1,D1,2025-01-01 00:00:00,deposit,,ETH,2,0',
    extra: 'balance',
  },
  {
    format: 'Japanese industry standard',
    columns: '取引日時,取引種別,増加通貨名,増加数量,減少通貨名,減少数量,手数料通貨,手数料数量',
    row: '2025/01/01 12:00:00,受取,ETH,2,,,,',
    extra: '備考',
  },
  {
    format: 'bitFlyer',
    columns:
      '取引日時,取引種別,通貨1,通貨1数量,通貨2,通貨2数量,通貨,手数料,手数料(JPY),通貨1の対円レート,備考',
    row: '2025/01/01 12:00:00,受取,ETH,2,,,,,,,',
    extra: '課税区分',
  },
])('$format CSV headings', ({ format, columns, row, extra }) => {
  it.each(columns.split(','))('rejects a duplicate %s before interpreting any rows', (column) => {
    expect(() =>
      importCsv('preamble\n' + columns + ', ' + column + ' ', { accountId: 'wallet' }),
    ).toThrow('Duplicate ' + format + ' CSV column "' + column + '" on line 2');
  });

  it('accepts repeated unused and unnamed headings', () => {
    const result = importCsv(columns + ',' + extra + ',' + extra + ',,\n' + row + ',a,b,,', {
      accountId: 'wallet',
    });
    expect(result.events).toMatchObject([
      { kind: 'external_deposit', received: { quantity: '2' } },
    ]);
    expect(result.warnings).toEqual([]);
  });
});

describe('exchange CSV values beyond the header', () => {
  it.each([
    [
      'Coinbase',
      'Timestamp,Transaction Type,Asset,Price Currency,Quantity Transacted',
      '2025-01-01T00:00:00Z,Receive,BTC,USD,',
    ],
    [
      'Japanese industry standard',
      '取引日時,取引種別,増加通貨名,減少通貨名,減少数量,増加数量',
      '2025/01/01 00:00:00,受取,BTC,,,',
    ],
    [
      'bitFlyer',
      '取引日時,取引種別,通貨1,通貨2,通貨2数量,通貨1数量',
      '2025/01/01 00:00:00,受取,BTC,,,',
    ],
  ])(
    'flags the unquoted quantity and preserves the next %s occurrence ID',
    async (name, header, prefix) => {
      const run = (rows: string[]) =>
        importCsv([header, ...rows].join('\n'), { accountId: 'wallet' });
      const baseId = run([prefix + '1']).events[0]!.id;
      const candidates = (id: string) => (name === 'Coinbase' ? [id] : [id, id + ':fee']);
      const repeated = run([prefix + '1,234', prefix + '1,555', prefix + '1']);
      expect(Array.from(repeated.priorEventIdsByLine ?? [])).toEqual([
        [2, candidates(baseId)],
        [3, candidates(baseId + ':2')],
      ]);
      expect(repeated.events.map((event) => event.id)).toEqual([baseId + ':3']);
      const linked = await linkEarlierImportEntries(repeated, (ids, mode) => {
        expect(mode).toBe('source_row');
        // Only the first candidate is backed by its own physical line.
        return ids.map((id) => ({ id, sourceRef: id === baseId ? 'line 2' : 'line 4' }));
      });
      expect(linked.map((warning) => warning.previousEventIds)).toEqual([[baseId], undefined]);
      const result = run([prefix + '1,234', prefix + '1,,', prefix + '"1,234"']);
      expect(result.warnings).toMatchObject([{ line: 2, code: 'unrecognized_row' }]);
      expect(result.stats).toEqual({ rows: 3, imported: 2, skipped: 0 });
      expect(result.events).toMatchObject([
        { id: baseId + ':2', received: { quantity: '1' } },
        { received: { quantity: '1234' } },
      ]);
    },
  );

  it('withholds all Kraken trade legs but still imports an independent funding row sharing a reference', () => {
    const header = 'txid,refid,time,type,asset,fee,amount';
    const rows = [
      'A,T,2025-01-01 00:00:00,trade,ZUSD,0,-500',
      'B,T,2025-01-01 00:00:00,trade,XXBT,0,1,234',
      'C,F,2025-01-02 00:00:00,deposit,XETH,0,2,345',
      'D,F,2025-01-02 00:00:00,deposit,XETH,0,3',
    ];
    const run = (rows: string[]) =>
      importCsv([header, ...rows].join('\n'), { accountId: 'wallet' });
    const result = run(rows);
    expect(result.events).toMatchObject([{ id: 'kraken:wallet:D', received: { quantity: '3' } }]);
    expect(result.warnings.map(({ line, code }) => [line, code])).toEqual([
      [2, 'unrecognized_row'],
      [3, 'unrecognized_row'],
      [4, 'unrecognized_row'],
    ]);
    expect(result.stats).toEqual({ rows: 4, imported: 1, skipped: 0 });
    rows[1] = rows[1]!.replace('1,234', '"1,234"');
    expect(run(rows).events[0]).toMatchObject({
      kind: 'trade',
      received: { quantity: '1234' },
      sourceRef: 'lines 2,3',
    });
  });
});

describe('Kraken ledgers', () => {
  const csv = [
    '"txid","refid","time","type","subtype","aclass","asset","wallet","amount","fee","balance"',
    '"L1","T1","2024-01-15 17:00:00","trade","","currency","ZUSD","spot / main",-4200.0000,10.0000,5790.0000',
    '"L2","T1","2024-01-15 17:00:00","trade","","currency","XXBT","spot / main",0.1000000000,0.0000000000,0.1000000000',
    '"L3","D1","2024-01-10 12:00:00","deposit","","currency","ZUSD","spot / main",10000.0000,0.0000,10000.0000',
    '"L4","D2","2024-02-01 12:00:00","deposit","","currency","XETH","spot / main",1.0000000000,0.0000000000,1.0000000000',
    '"L5","W1","2024-03-01 12:00:00","withdrawal","","currency","XXBT","spot / main",-0.0500000000,0.0002000000,0.0498000000',
    '"L6","S1","2024-03-05 00:00:00","earn","allocation","currency","ETH","earn / bonded",-0.5,0,0.5',
    '"L7","S2","2024-04-01 00:00:00","staking","","currency","ETH2.S","spot / main",0.0010000000,0.0000000000,0.5010000000',
    '"L8","K1","2024-04-02 00:00:00","trade","","currency","KFEE","spot / main",0.00,12.00,988.00',
    '"L9","M1","2024-04-03 00:00:00","margin","","currency","ZUSD","spot / main",-5.0000,0.0000,5785.0000',
  ].join('\n');

  it.each([
    ['2025-01-01 00:00:00', '', '0', 'unrecognized_row'],
    ['2025-01-01 00:00:00', '.S', '0', 'unrecognized_row'],
    ['2025-01-01 00:00:00', 'KFEE', 'bad', 'invalid_number'],
    ['2025-01-01 00:00:00', 'KFEE', '0,extra', 'unrecognized_row'],
    ['invalid-time', 'KFEE', '0', 'invalid_timestamp'],
  ])(
    'withholds the entire trade when a ledger row is unusable (%s %s %s)',
    (time, asset, fee, code) => {
      const csv = [
        'txid,refid,time,type,asset,amount,fee',
        'A,T,2025-01-01 00:00:00,spend,ZUSD,-150,0',
        'B,T,2025-01-01 00:00:00,receive,XXBT,0.01,0',
        ['C', 'T', time, 'trade', asset, '0', fee].join(','),
        'D,F,2025-01-01 00:00:00,deposit,,1,0',
        'E,F,2025-01-01 00:00:00,deposit,XETH,2,0',
      ].join('\n');
      const result = importCsv(csv, { accountId: 'wallet' });
      expect(result.events).toMatchObject([
        {
          id: 'kraken:wallet:E',
          kind: 'external_deposit',
          received: { asset: 'ETH', quantity: '2' },
        },
      ]);
      expect(result.stats).toEqual({ rows: 5, imported: 1, skipped: 0 });
      const warnings = [...result.warnings].sort((a, b) => a.line! - b.line!);
      expect(warnings.map((w) => [w.line, w.code])).toEqual([
        [2, 'unrecognized_row'],
        [3, 'unrecognized_row'],
        [4, code],
        [5, 'unrecognized_row'],
      ]);
      expect(warnings[0]?.message).toContain('Trade T');
      expect(warnings[3]?.message).toContain('asset');
    },
  );

  it('warns instead of importing a nonpositive receipt after Kraken deducts its fee', () => {
    const row = (
      id: string,
      ref: string,
      type: string,
      asset: string,
      amount: string,
      fee: string,
    ) => [id, ref, '2025-01-01 00:00:00', type, asset, amount, fee].join(',');
    const result = importCsv(
      [
        'txid,refid,time,type,asset,amount,fee',
        row('', 'D1', 'deposit', 'XETH', '1', '1'),
        row('S1', 'S1', 'staking', 'XXBT', '0.01', '0.02'),
        row('T1', 'T', 'spend', 'ZUSD', '-100', '1'),
        row('T2', 'T', 'receive', 'XETH', '0.5', '0.6'),
        row('D2', 'D2', 'deposit', 'XETH', '1.000000000000000001', '1'),
        row('S2', 'S2', 'staking', 'XXBT', '0.25', '0.01'),
        row('T3', 'V', 'spend', 'ZUSD', '-100', '1'),
        row('T4', 'V', 'receive', 'XETH', '0.5', '0.49'),
      ].join('\n'),
      { accountId: 'wallet' },
    );
    expect(result.stats).toEqual({ rows: 8, imported: 4, skipped: 0 });
    expect(result.warnings.map(({ line, code }) => [line, code])).toEqual([
      [2, 'invalid_number'],
      [3, 'invalid_number'],
      [4, 'invalid_number'],
      [5, 'invalid_number'],
    ]);
    expect(result.events).toMatchObject([
      { kind: 'external_deposit', received: { asset: 'ETH', quantity: '0.000000000000000001' } },
      { kind: 'income', received: { asset: 'BTC', quantity: '0.24' } },
      {
        kind: 'trade',
        received: { asset: 'ETH', quantity: '0.01' },
        fee: { asset: 'fiat:USD', quantity: '1' },
      },
    ]);
  });

  it('handles signed zero before assigning transfer direction and preserves explicit withdrawal fees', () => {
    const result = importCsv(
      [
        'txid,refid,time,type,asset,amount,fee',
        'A,T,2025-01-01 00:00:00,spend,ZUSD,-0.00,0',
        'B,T,2025-01-01 00:00:00,receive,XETH,1,0',
        'C,C,2025-01-01 00:00:00,transfer,XXBT,+0,0',
        'D,D,2025-01-01 00:00:00,transfer,XXBT,-0,0',
        'E,E,2025-01-01 00:00:00,withdrawal,XXBT,-0,0',
        'F,F,2025-01-01 00:00:00,withdrawal,XXBT,0,0.00001',
        'G,V,2025-01-01 00:00:00,spend,ZUSD,-10,0',
        'H,V,2025-01-01 00:00:00,receive,XETH,1,0',
        'I,V,2025-01-01 00:00:00,trade,KFEE,0,0',
      ].join('\n'),
      { accountId: 'wallet' },
    );
    expect(result.events).toMatchObject([
      { id: 'kraken:wallet:F:fee', kind: 'fee', fee: { asset: 'BTC', quantity: '0.00001' } },
      { id: 'kraken:wallet:V', kind: 'trade', received: { asset: 'ETH', quantity: '1' } },
    ]);
    expect(result.warnings.map(({ line, code }) => [line, code])).toEqual([
      [2, 'invalid_number'],
      [3, 'invalid_number'],
      [4, 'invalid_number'],
      [5, 'invalid_number'],
      [6, 'invalid_number'],
    ]);
    expect(result.stats).toEqual({ rows: 9, imported: 3, skipped: 1 });
  });

  it.each([false, true])(
    'withholds mixed trade and funding references in either order (funding first: %s)',
    (fundingFirst) => {
      const spend = 'A,M,2025-01-01 00:00:00,spend,ZUSD,-50,0';
      const deposit = 'B,M,2025-01-01 00:00:00,deposit,ETH.S,1,0';
      const result = importCsv(
        [
          'txid,refid,time,type,asset,amount,fee',
          ...(fundingFirst ? [deposit, spend] : [spend, deposit]),
          'W,W,2025-01-01 00:00:00,withdrawal,XETH,-1,0',
          'K,F,2024-12-31 23:59:59,trade,KFEE,0,0',
          'D,F,2025-01-01 00:00:00,deposit,XXBT,2,0',
          'L,T,2024-12-31 23:59:59,deposit,KFEE,0,0',
          'C,T,2025-01-01 00:00:00,spend,ZUSD,-20,0',
          'E,T,2025-01-01 00:00:00,receive,XETH,1,0',
        ].join('\n'),
        { accountId: 'wallet' },
      );
      expect(result.events).toMatchObject([
        { id: 'kraken:wallet:W', kind: 'external_withdrawal' },
        { id: 'kraken:wallet:D', kind: 'external_deposit' },
        { id: 'kraken:wallet:T', kind: 'trade', timestamp: '2025-01-01T00:00:00Z' },
      ]);
      expect(result.warnings.map(({ line, code }) => [line, code])).toEqual([
        [2, 'unrecognized_row'],
        [3, 'unrecognized_row'],
      ]);
      expect(result.stats).toEqual({ rows: 8, imported: 4, skipped: 2 });
    },
  );

  it('links independent movements and fees to their own physical line when references are shared', () => {
    const result = importCsv(
      [
        '"export\rnotes"',
        'txid,refid,time,type,asset,amount,fee',
        ',F,2025-02-01 00:00:00,deposit,XETH,2,0',
        'A,F,2025-02-01 00:01:00,deposit,XETH,2,0',
        'T1,T,2025-02-01 00:00:00,spend,ZUSD,-100,0',
        'B,F,2025-02-01 00:02:00,withdrawal,XXBT,-1,0.01',
        'T2,T,2025-02-01 00:00:00,receive,XETH,1,0',
        'C,F,2025-02-01 00:03:00,staking,XETH,0.1,0',
      ].join('\r\n'),
      { accountId: 'wallet' },
    );
    expect(result.events.map(({ id, sourceRef }) => [id, sourceRef])).toEqual([
      ['kraken:wallet:A', 'lines 5'],
      ['kraken:wallet:B', 'lines 7'],
      ['kraken:wallet:B:fee', 'lines 7'],
      ['kraken:wallet:C', 'lines 9'],
      ['kraken:wallet:T', 'lines 6,8'],
    ]);
    expect(result.stats).toEqual({ rows: 6, imported: 5, skipped: 1 });
    expect(result.warnings).toEqual([]);
  });

  it('groups trade rows by refid and maps ledger types', () => {
    const r = importCsv(csv, { accountId: 'kraken' });
    expect(r.importer.id).toBe('kraken.ledgers.csv.v1');
    expect(kinds(r)).toEqual(['trade', 'external_deposit', 'external_withdrawal', 'fee', 'income']);
    expect(r.events[0]).toMatchObject({
      id: 'kraken:kraken:T1',
      timestamp: '2024-01-15T17:00:00Z',
      sent: { asset: 'fiat:USD', quantity: '4200' },
      received: { asset: 'BTC', quantity: '0.1' },
      fee: { asset: 'fiat:USD', quantity: '10' },
    });
    expect(r.events[1]).toMatchObject({ received: { asset: 'ETH', quantity: '1' } });
    expect(r.events[2]).toMatchObject({ sent: { asset: 'BTC', quantity: '0.05' } });
    expect(r.events[3]).toMatchObject({ kind: 'fee', fee: { asset: 'BTC', quantity: '0.0002' } });
    expect(r.events[4]).toMatchObject({
      incomeType: 'staking',
      received: { asset: 'ETH', quantity: '0.001' },
    });
    // KFEE-only groups (fee credits) are skipped, not reported.
    expect(r.warnings.map((w) => [w.line, w.code])).toEqual([[10, 'unsupported_type']]);
    expect(r.stats).toEqual({ rows: 9, imported: 5, skipped: 3 });
  });

  it('matches one spot withdrawal for one credited staking deposit', () => {
    const result = importCsv(
      [
        'txid,refid,time,type,asset,amount,fee',
        'W,W,2025-02-01 08:00:00,withdrawal,DOT,-10,0.01',
        ',S,2025-02-01 08:01:00,deposit,DOT.S,10,0',
        'I,I,2025-02-01 10:00:00,withdrawal,DOT,-10,0',
        'C,S,2025-02-01 10:01:00,deposit,DOT.S,10,0',
      ].join('\n'),
      { accountId: 'wallet' },
    );
    expect(result.events).toMatchObject([
      {
        id: 'kraken:wallet:W',
        kind: 'external_withdrawal',
        sent: { asset: 'DOT', quantity: '10' },
      },
      { id: 'kraken:wallet:W:fee', kind: 'fee', fee: { asset: 'DOT', quantity: '0.01' } },
    ]);
    expect(result.stats).toEqual({ rows: 4, imported: 1, skipped: 3 });
    expect(result.warnings).toEqual([]);
  });

  it('matches an unstaking withdrawal to the credited spot deposit when a pending twin is closer', () => {
    const result = importCsv(
      [
        'txid,refid,time,type,asset,amount,fee',
        'S,S,2025-02-01 10:00:00,withdrawal,DOT.S,-10,0',
        ',D,2025-02-01 10:01:00,deposit,DOT,10,0',
        'C,D,2025-02-01 10:02:00,deposit,DOT,10,0',
      ].join('\n'),
      { accountId: 'wallet' },
    );
    expect(result.events).toEqual([]);
    expect(result.stats).toEqual({ rows: 3, imported: 0, skipped: 3 });
    expect(result.warnings).toEqual([]);
  });

  it('keeps pending entries distinct across Kraken asset suffixes', () => {
    const result = importCsv(
      [
        'txid,refid,time,type,asset,amount,fee',
        ',R,2025-02-01 08:00:00,deposit,XETH,7,0',
        ',R,2025-02-01 09:00:00,deposit,XETH.M,2,0',
        'S,R,2025-02-01 11:00:00,deposit,ETH.S,10,0',
        'M,M,2025-02-01 08:59:00,withdrawal,XETH,-2,0',
        'W,W,2025-02-01 10:59:00,withdrawal,XETH,-10,0',
      ].join('\n'),
      { accountId: 'wallet' },
    );
    expect(result.events).toMatchObject([
      { kind: 'external_deposit', received: { asset: 'ETH', quantity: '7' } },
    ]);
    expect(result.warnings.map(({ line, code }) => [line, code])).toEqual([[2, 'assumption']]);
    expect(result.stats).toEqual({ rows: 5, imported: 1, skipped: 4 });
  });
});

describe('Japan: 業界標準フォーマット', () => {
  it('keeps the sign warning but offers no earlier links for structurally invalid increases', () => {
    const csv = [
      '取引日時,取引種別,増加通貨名,増加数量,減少通貨名,減少数量',
      '2025/01/01 09:00:00,受取,,-1,,',
      '2025/01/01 09:00:00,購入,BTC,-1,JPY,invalid',
    ].join('\n');
    const result = importCsv(csv, { accountId: 'wallet' });
    expect(result.events).toEqual([]);
    expect(result.warnings.map((w) => w.line)).toEqual([2, 3, 3]);
    expect(result.priorEventIdsByLine).toBeUndefined();
  });

  it('rejects negative increases without emitting a receipt, trade or attached fee', () => {
    const csv = [
      '取引日時,取引種別,増加通貨名,増加数量,減少通貨名,減少数量,手数料通貨,手数料数量,社名,備考',
      '2025/01/01 09:00:00,受取,ETH,-0.5,,,ETH,0.01,コインチェック株式会社,ステーキング報酬',
      '2025/01/02 09:00:00,ステーキング報酬,ETH,－０．５,,,,,,',
      '2025/01/03 09:00:00,購入,BTC,-1e-8,JPY,1000,JPY,1,,',
      '2025/01/04 09:00:00,売却,JPY,-12000,ETH,0.1,,,,',
      '2025/01/05 09:00:00,送金,ETH,-0,ETH,-0.25,ETH,0.01,,',
      '2025/01/06 09:00:00,受取,BTC,+0.2,,,,,,',
    ].join('\n');
    const result = importCsv(csv, { accountId: 'wallet' });
    expect(kinds(result)).toEqual(['external_withdrawal', 'fee', 'external_deposit']);
    expect(result.stats).toEqual({ rows: 6, imported: 2, skipped: 0 });
    expect(result.warnings).toEqual(
      [2, 3, 4, 5].map((line) =>
        expect.objectContaining({
          code: 'invalid_number',
          line,
          message: expect.stringContaining('増加数量'),
        }),
      ),
    );
  });

  it('rejects nonzero amounts without a currency before classifying the row', () => {
    const csv = [
      '取引日時,取引種別,増加通貨名,増加数量,減少通貨名,減少数量,手数料通貨,手数料数量',
      '2025/01/01 12:00:00,取引, ,2,ETH,1,,',
      '2025/01/02 12:00:00,取引,BTC,2,,1,,',
      '2025/01/03 12:00:00,取引,BTC,2,ETH,1,,0.1',
      '2025/01/04 12:00:00,受取,BTC,2,,0,,0',
    ].join('\n');
    const result = importCsv(csv, { accountId: 'wallet' });
    expect(result.stats).toEqual({ rows: 4, imported: 1, skipped: 0 });
    expect(kinds(result)).toEqual(['external_deposit']);
    expect(result.warnings).toEqual(
      ['増加通貨名', '減少通貨名', '手数料通貨'].map((column, index) =>
        expect.objectContaining({
          code: 'unrecognized_row',
          line: index + 2,
          message: expect.stringContaining(column),
        }),
      ),
    );
  });

  const csv = [
    '取引日時,取引種別,取引形態,通貨ペア,増加通貨名,増加数量,減少通貨名,減少数量,約定代金,約定価格,手数料通貨,手数料数量,送付元アドレス,送付先アドレス,登録番号,社名,備考',
    '2025/01/05 10:00:00,購入,自己,btc_jpy,BTC,0.01,JPY,150000,150000,15000000,,,,,,,',
    '2025/01/04 09:00:00,入金,,,JPY,200000,,,,,,,,,,,',
    '2025/02/01 12:00:00,売却,媒介,btc_jpy,JPY,80000,BTC,0.005,80000,16000000,JPY,120,,,,,',
    '2025/03/01 12:00:00,送金,,,,,BTC,0.002,,,BTC,0.0005,,bc1qxyz,,,',
    '2025/03/10 12:00:00,ステーキング報酬,,,ETH,0.01,,,,,,,,,,,',
    '2025/03/11 12:00:00,受取,,,XRP,100,,,,,,,rXYZ,,,,',
    '2025/03/12 12:00:00,購入,自己,btc_jpy,BTC,abc,JPY,1,,,,,,,,,',
  ].join('\n');

  it('derives events from increase/decrease columns, in JST', () => {
    const r = importCsv(csv, { accountId: 'coincheck' });
    expect(r.importer.id).toBe('jp.industry-standard.csv.v1');
    expect(kinds(r)).toEqual([
      'trade',
      'trade',
      'external_withdrawal',
      'fee',
      'income',
      'external_deposit',
    ]);
    expect(r.events[0]).toMatchObject({
      timestamp: '2025-01-05T10:00:00+09:00',
      sent: { asset: 'fiat:JPY', quantity: '150000' },
      received: { asset: 'BTC', quantity: '0.01' },
    });
    expect(r.events[1]).toMatchObject({
      sent: { asset: 'BTC', quantity: '0.005' },
      fee: { asset: 'fiat:JPY', quantity: '120' },
    });
    expect(r.events[3]).toMatchObject({ fee: { asset: 'BTC', quantity: '0.0005' } });
    expect(r.events[4]).toMatchObject({ incomeType: 'staking', received: { asset: 'ETH' } });
    expect(r.warnings.map((w) => [w.line, w.code])).toEqual([[8, 'invalid_number']]);
    expect(r.stats.skipped).toBe(1);
  });

  it('uses Coincheck reward remarks only on matching receipts', () => {
    const header =
      '取引日時,取引種別,増加通貨名,増加数量,減少通貨名,減少数量,手数料通貨,手数料数量,社名,備考';
    const rows = [
      '受取,ETH,0.05,,,ETH,0.001,コインチェック株式会社,ステーキング報酬',
      '受取,XYM,10,,,,,コインチェック株式会社,エアドロップ',
      '受取,ETH,0.05,,,,,コインチェック株式会社,ステーキング報酬を送付元で受取済み',
      '受取,ETH,0.05,,,,,他社,ステーキング報酬',
      '預入,ETH,0.05,,,,,コインチェック株式会社,ステーキング報酬',
      '受取利息,ETH,0.05,,,,,コインチェック株式会社,ステーキング報酬',
      'その他,ETH,0.05,JPY,5000,,,コインチェック株式会社,ステーキング報酬',
      '受取,JPY,5000,,,,,コインチェック株式会社,エアドロップ',
      'その他,ETH,0.05,,,,,コインチェック株式会社,ステーキング報酬',
    ];
    const input = [header, ...rows.map((row) => '2025/12/30 09:00:00,' + row)].join('\n');
    const result = importCsv(input, { accountId: 'my-jp-wallet' });
    expect(result.importer.format.status).toBe('unverified');
    expect(result.warnings).toEqual([]);
    expect(result.stats).toEqual({ rows: 9, imported: 8, skipped: 1 });
    expect(
      result.events.map((event) => (event.kind === 'income' ? event.incomeType : event.kind)),
    ).toEqual([
      'staking',
      'fee',
      'airdrop',
      'external_deposit',
      'external_deposit',
      'external_deposit',
      'interest',
      'trade',
      'staking',
    ]);
    expect(result.events[0]).toMatchObject({
      accountId: 'my-jp-wallet',
      timestamp: '2025-12-30T09:00:00+09:00',
      received: { asset: 'ETH', quantity: '0.05' },
      sourceRef: 'line 2',
    });
    expect(result.events[1]).toMatchObject({
      fee: { asset: 'ETH', quantity: '0.001' },
      sourceRef: 'line 2',
    });
  });

  it('gives the same ids on re-import, so duplicates collapse', () => {
    const a = importCsv(csv, { accountId: 'coincheck' }).events.map((e) => e.id);
    const b = importCsv(csv, { accountId: 'coincheck' }).events.map((e) => e.id);
    expect(b).toEqual(a);
    expect(new Set(a).size).toBe(a.length);
  });
});

describe('Japan: bitFlyer', () => {
  it('checks retained physical rows using the original importer and first remarks column', () => {
    const source = {
      header: ['取引種別', ' 備考 ', '備考'],
      rows: [
        { line: 4, fields: ['送付', ' AssetLock Start ', ''] },
        { line: 7, fields: ['受取', 'AssetLock End inquiry', 'AssetLock End'] },
        { line: 8, fields: ['AssetLock Cancel'] },
        { line: 11, fields: ['受取', 'AssetLock End', ''] },
      ],
    };
    expect(bitflyerAssetLockLines('bitflyer.trade-history.csv.v1', source)).toEqual([4, 11]);
    expect(bitflyerAssetLockLines('svdt.canonical.v1', source)).toEqual([]);
    expect(bitflyerAssetLockLines(undefined, source)).toEqual([]);
    expect(
      bitflyerAssetLockLines('bitflyer.trade-history.csv.v1', { ...source, header: ['メモ'] }),
    ).toEqual([]);
  });

  it('holds exact AssetLock remarks for review and keeps ordinary rows in a mixed export', () => {
    const result = importCsv(
      [
        '取引日時,取引種別,通貨1,通貨1数量,通貨2,通貨2数量,手数料,備考',
        '2025/01/01 12:00:00,送付,BTC,-2,,,,AssetLock Start',
        '2025/01/02 12:00:00,受取,BTC,2,,,," AssetLock End "',
        '2025/01/03 12:00:00,受取,BTC,1,,,0.01,AssetLock Cancel',
        '2025/01/04 12:00:00,受取,BTC,3,,,,AssetLock End inquiry',
        '2025/01/05 12:00:00,AssetLock Start,BTC,4,,,,',
      ].join('\n'),
      { accountId: 'bitflyer' },
    );
    expect(result.stats).toEqual({ rows: 5, imported: 2, skipped: 0 });
    expect(result.warnings.map(({ line, code }) => [line, code])).toEqual([
      [2, 'unsupported_type'],
      [3, 'unsupported_type'],
      [4, 'unsupported_type'],
    ]);
    expect(result.warnings[2]?.message).toContain('AssetLock Cancel');
    expect(result.events.map((e) => [e.kind, e.sourceRef])).toEqual([
      ['external_deposit', 'line 5'],
      ['external_deposit', 'line 6'],
    ]);
  });

  const header15 =
    '取引日時,通貨,取引種別,取引価格,通貨1,通貨1数量,手数料,通貨1の対円レート,通貨2,通貨2数量,手数料(JPY),課税区分,自己・媒介,注文 ID,備考';
  const csv = [
    header15,
    '2025/01/10 10:00:00,BTC/JPY,買い,15000000,BTC,0.01,0,15000000,JPY,-150000,15,,自己,JOR1,',
    '2025/02/10 10:00:00,BTC/JPY,売り,16000000,BTC,-0.004,0,16000000,JPY,64000,0,,媒介,JOR2,',
    '2025/03/10 10:00:00,BTC,外部送付,,BTC,-0.003,0,17000000,,,,,,,',
    '2025/03/11 10:00:00,ETH,受取,,ETH,0.2,0,500000,,,,,,,',
    '2025/03/12 10:00:00,BTC/JPY,買い,15000000,BTC,0.01,0,15000000,JPY,150000,0,,自己,JOR3,',
  ].join('\n');

  it('uses signed quantities and reports rows whose signs do not oppose', () => {
    const r = importCsv(csv, { accountId: 'bitflyer' });
    expect(r.importer.id).toBe('bitflyer.trade-history.csv.v1');
    expect(kinds(r)).toEqual(['trade', 'trade', 'external_withdrawal', 'external_deposit']);
    expect(r.events[0]).toMatchObject({
      timestamp: '2025-01-10T10:00:00+09:00',
      sent: { asset: 'fiat:JPY', quantity: '150000' },
      received: { asset: 'BTC', quantity: '0.01' },
      fee: { asset: 'fiat:JPY', quantity: '15' },
    });
    expect(r.events[3]).toMatchObject({
      received: { asset: 'ETH', quantity: '0.2', value: { amount: '100000', currency: 'JPY' } },
    });
    expect(r.warnings.map((w) => [w.line, w.code])).toEqual([[6, 'unrecognized_row']]);
  });

  it('requires the currency of a nonzero leg or charged fee, including fees with a yen value', () => {
    const csv = [
      '取引日時,取引種別,通貨1,通貨1数量,通貨2,通貨2数量,手数料,手数料(JPY)',
      '2025/01/01 12:00:00,取引,,2,ETH,-1,,',
      '2025/01/02 12:00:00,取引,BTC,2,  ,-1,,',
      '2025/01/03 12:00:00,手数料,,0,,,0.1,200',
      '2025/01/04 12:00:00,手数料,,0,,,0,200',
    ].join('\n');
    const result = importCsv(csv, { accountId: 'wallet' });
    expect(result.stats).toEqual({ rows: 4, imported: 1, skipped: 0 });
    expect(result.events).toMatchObject([
      { kind: 'fee', fee: { asset: 'fiat:JPY', quantity: '200' } },
    ]);
    expect(result.warnings).toEqual(
      ['通貨1', '通貨2', '通貨1'].map((column, index) =>
        expect.objectContaining({
          code: 'unrecognized_row',
          line: index + 2,
          message: expect.stringContaining(column),
        }),
      ),
    );
  });

  it('keeps the yen value on the outgoing crypto leg and leaves its fee separate', () => {
    const csv = [
      header15,
      '2025/03/10 10:00:00,BTC,外部送付,,BTC,-0.003,-0.0001,17000000,,,1700,,,,',
      '2025/03/11 10:00:00,BTC,外部送付,,BTC,-0.002,,,,,,,,,',
      '2025/03/12 10:00:00,BTC,外部送付,,BTC,-0.001,,-0.00,,,,,,,',
      '2025/03/13 10:00:00,BTC,外部送付,,JPY,0,,1,BTC,-0.004,,,,,,',
    ].join('\n');
    const result = importCsv(csv, { accountId: 'wallet' });
    expect(result.events.map((event) => event.kind)).toEqual([
      'external_withdrawal',
      'fee',
      'external_withdrawal',
      'external_withdrawal',
      'external_withdrawal',
    ]);
    const [first, fee, ...unpriced] = result.events;
    expect(first).toMatchObject({
      sent: { asset: 'BTC', quantity: '0.003', value: { amount: '51000', currency: 'JPY' } },
      sourceRef: 'line 2',
    });
    expect(fee).toMatchObject({
      fee: { asset: 'BTC', quantity: '0.0001', value: { amount: '1700', currency: 'JPY' } },
    });
    for (const event of unpriced) expect(event).not.toHaveProperty('sent.value');
  });

  it('denominates trade fees in the stated base currency in either column order', () => {
    const rows = [
      '2025/01/01 12:00:00,BCH/BTC,売り,,BTC,0.025,-0.001,16000000,BCH,-1,80,,,,',
      '2025/01/02 12:00:00,bch / xbt,買い,,BCH,1,0.001,80000,BTC,-0.025,80,,,,',
      '2025/01/03 12:00:00,BTC/JPY,買い,,JPY,-150000,0.00001,1,BTC,0.01,150,,,,',
    ];
    const result = importCsv([header15, ...rows].join('\n'), { accountId: 'wallet' });
    expect(result.warnings).toEqual([]);
    expect(result.events).toMatchObject([
      {
        kind: 'trade',
        received: { asset: 'BTC', value: { amount: '400000', currency: 'JPY' } },
        fee: { asset: 'BCH', quantity: '0.001', value: { amount: '80', currency: 'JPY' } },
      },
      {
        kind: 'trade',
        received: { asset: 'BCH' },
        fee: { asset: 'BCH', quantity: '0.001', value: { amount: '80', currency: 'JPY' } },
      },
      {
        kind: 'trade',
        sent: { asset: 'fiat:JPY' },
        fee: { asset: 'BTC', quantity: '0.00001', value: { amount: '150', currency: 'JPY' } },
      },
    ]);
  });

  it('identifies inconsistent trade pairs and keeps the fee assumption for an absent pair', () => {
    const result = importCsv(
      [
        header15,
        ...['ETH/JPY', 'BTC/BTC', 'BTC/JPY/ETH', '', 'BTC'].map(
          (pair) =>
            `2025/01/01 12:00:00,${pair},買い,,BTC,0.01,0.00001,15000000,JPY,-150000,150,,,,`,
        ),
      ].join('\n'),
      { accountId: 'wallet' },
    );
    expect(result.stats).toEqual({ rows: 5, imported: 2, skipped: 0 });
    expect(result.warnings.map((w) => [w.line, w.code])).toEqual([
      [2, 'unrecognized_row'],
      [3, 'unrecognized_row'],
      [4, 'unrecognized_row'],
      [5, 'assumption'],
      [6, 'assumption'],
    ]);
    expect(result.events.map((event) => event.sourceRef)).toEqual(['line 5', 'line 6']);
  });

  it('flags negative crypto fee valuations and still imports standalone signed yen fees', () => {
    const rows = [
      '2025/01/01 12:00:00,BTC/JPY,買い,,JPY,-150000,-0.00001,1,BTC,0.01,-150,,,,',
      '2025/01/02 12:00:00,BTC,外部送付,,BTC,-0.003,-0.0001,17000000,,,-1700,,,,',
      '2025/01/03 12:00:00,BTC/JPY,買い,,JPY,-150000,-0.00001,1,BTC,0.01,150,,,,',
      '2025/01/04 12:00:00,JPY,手数料,,JPY,0,0,,,,-150,,,,',
      '2025/01/05 12:00:00,BTC/JPY,買い,,JPY,-150000,-0.00001,1,BTC,0.01,-0.00,,,,',
    ];
    const result = importCsv([header15, ...rows].join('\n'), { accountId: 'wallet' });
    expect(result.warnings.map((w) => [w.line, w.code])).toEqual([
      [2, 'invalid_number'],
      [3, 'invalid_number'],
    ]);
    for (const warning of result.warnings) expect(warning.message).toContain('手数料(JPY)');
    expect(result.stats).toEqual({ rows: 5, imported: 3, skipped: 0 });
    expect(result.events).toMatchObject([
      { kind: 'trade', fee: { asset: 'BTC', value: { amount: '150', currency: 'JPY' } } },
      { kind: 'fee', fee: { asset: 'fiat:JPY', quantity: '150' } },
      { kind: 'trade', fee: { asset: 'BTC', quantity: '0.00001' } },
    ]);
    expect(result.events[2]).not.toHaveProperty('fee.value');
  });

  it('warns on an invalid yen rate without dropping other valid withdrawals', () => {
    const csv = [
      '取引日時,通貨,取引種別,取引価格,通貨1,通貨1数量,手数料,通貨1の対円レート,通貨2,通貨2数量,自己・媒介,注文 ID,備考',
      ...['-15000000', 'broken', '15000000'].map((rate) =>
        [
          '2025/01/10 10:00:00',
          'BTC',
          '外部送付',
          '',
          'BTC',
          '-0.01',
          '',
          rate,
          '',
          '',
          '',
          '',
          '',
        ].join(','),
      ),
    ].join('\n');
    const result = importCsv(csv, { accountId: 'wallet' });
    expect(result.warnings.map((w) => [w.line, w.code])).toEqual([
      [2, 'invalid_number'],
      [3, 'invalid_number'],
    ]);
    for (const warning of result.warnings) expect(warning.message).toContain('通貨1の対円レート');
    expect(result.stats).toEqual({ rows: 3, imported: 1, skipped: 0 });
    expect(result.events).toMatchObject([
      { kind: 'external_withdrawal', sent: { value: { amount: '150000', currency: 'JPY' } } },
    ]);
  });

  it('also reads the 13-column version', () => {
    const csv13 = [
      '取引日時,通貨,取引種別,取引価格,通貨1,通貨1数量,手数料,通貨1の対円レート,通貨2,通貨2数量,自己・媒介,注文 ID,備考',
      '2025/01/10 10:00:00,BTC/JPY,買い,15000000,BTC,0.01,0.00001,15000000,JPY,-150000,自己,JOR1,',
    ].join('\n');
    const r = importCsv(csv13, { accountId: 'bitflyer' });
    expect(r.events[0]).toMatchObject({ fee: { asset: 'BTC', quantity: '0.00001' } });
    expect(r.warnings).toEqual([]);
  });
});

it.each(['社名', '備考'])(
  'rejects a repeated Coincheck reward heading %s before interpreting a receipt',
  (column) => {
    const header = '取引日時,取引種別,増加通貨名,増加数量,減少通貨名,減少数量,社名,備考';
    expect(() => importCsv(header + ', ' + column + ' ', { accountId: 'wallet' })).toThrow(column);
  },
);

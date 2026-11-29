import { describe, expect, it } from 'vitest';
import {
  ColumnMappingError,
  importCsv,
  mappedCsvId,
  validateColumnMapping,
  sampleCsvRecords,
  UnclosedCsvQuoteError,
} from '../src/index';

const mapping = {
  timestamp: '約定日時',
  type: 'Action',
  received_asset: 'Asset',
  received_quantity: 'Amount',
  id: 'ID',
};
const source =
  '\uFEFF約定日時,Action,Asset,Amount,ID,Note\r\n2025-03-01T00:00:00Z,deposit,ETH,2,abc,"two\r\nlines"\r\ninvalid,deposit,ETH,1,def,\r\n';
const context = { accountId: 'desk', importerId: mappedCsvId, columnMapping: mapping };

describe('mapped CSV', () => {
  it('preserves physical source lines and event identities when headers move', () => {
    const first = importCsv(source, context);
    expect(first.events[0]).toMatchObject({
      kind: 'external_deposit',
      id: 'canonical:desk:abc',
      sourceRef: 'line 2',
    });
    expect(first.warnings[0]?.line).toBe(4);
    const reordered = importCsv(
      'ID,Amount,Asset,Action,約定日時\nabc,2,ETH,deposit,2025-03-01T00:00:00Z',
      context,
    );
    expect(reordered.events).toEqual(first.events);
  });
  it('uses unmapped source fields for IDs and keeps the ID across corrected mappings', () => {
    const map = {
      timestamp: 'Time',
      type: 'Kind',
      received_asset: 'Coin',
      received_quantity: 'Net',
    };
    const date = '2025-02-02T00:00:00Z';
    const first = 'Time,Kind,Coin,Net,Gross,Memo\n' + date + ',deposit,BTC,1,2,first';
    const id = (text: string, columnMapping = map) =>
      importCsv(text, { accountId: 'desk', columnMapping }).events[0]?.id;
    expect(id(first)).toBeTruthy();
    expect(id(first.replace('BTC,1,2,first', ' BTC , 1,2, first  '))).toBe(id(first));
    expect(id(first + ',')).toBe(id(first));
    expect(id(first)).not.toBe(id(first.replace('first', 'second')));
    expect(id(first)).toBe(id(first, { ...map, received_quantity: 'Gross' }));
    expect(id(first)).toBe(id('Memo,Kind,Coin,Net,Gross,Time\nfirst,deposit,BTC,1,2,' + date));
  });
  it('rejects stale, ambiguous and malformed mappings before producing events', () => {
    for (const columnMapping of [
      { ...mapping, type: 'Missing' },
      { timestamp: '約定日時' },
      { ...mapping, surplus: 'ID' },
    ]) {
      expect(() => importCsv(source, { ...context, columnMapping })).toThrow(ColumnMappingError);
    }
    expect(() => importCsv(source.replace('ID,Note', 'ID,ID'), context)).toThrow(
      ColumnMappingError,
    );
    expect(() => importCsv(source, { ...context, importerId: 'svdt.canonical.v1' })).toThrow(
      ColumnMappingError,
    );
    expect(() => importCsv(source, { accountId: 'desk', importerId: mappedCsvId })).toThrow(
      ColumnMappingError,
    );
  });
});

describe('mapped transaction labels', () => {
  const columns = {
    timestamp: 'Time',
    type: 'Kind',
    received_asset: 'Asset',
    received_quantity: 'Amount',
  };
  const transactionTypes = [
    { source: '入金', type: 'deposit' },
    { source: 'Reward', type: 'income' },
    { source: 'Memo', type: 'ignore' },
  ] as const;
  const columnMapping = { version: 2 as const, columns, transactionTypes: [...transactionTypes] };
  const rows = (labels: string[]) =>
    [
      'Time,Kind,Asset,Amount',
      ...labels.map((label) => '2025-01-01T00:00:00Z,' + label + ',ETH,2'),
    ].join('\n');
  it('uses exact source labels after trimming and retains canonical, skipped and unknown rows', () => {
    const result = importCsv(rows([' 入金 ', 'Reward', 'reward', 'Memo', 'DEPOSIT']), {
      accountId: 'desk',
      columnMapping,
    });
    expect(result.events.map((event) => event.kind)).toEqual([
      'external_deposit',
      'income',
      'external_deposit',
    ]);
    expect(result.warnings).toEqual([
      expect.objectContaining({
        line: 4,
        code: 'unknown_type',
        message: expect.stringContaining('reward'),
      }),
    ]);
    expect(result.stats).toEqual({ rows: 5, imported: 3, skipped: 1 });
  });
  it('retains source identity across reclassification and existing type-specific validation', () => {
    const data = rows(['入金']);
    const id = importCsv(data, { accountId: 'desk', columnMapping }).events[0]?.id;
    const changed = {
      version: 2 as const,
      columns,
      transactionTypes: [{ source: '入金', type: 'income' as const }],
    };
    expect(id).toBeTruthy();
    expect(importCsv(data, { accountId: 'desk', columnMapping: changed }).events[0]?.id).toBe(id);
    const missingLeg = importCsv(data, {
      accountId: 'desk',
      columnMapping: { ...changed, transactionTypes: [{ source: '入金', type: 'trade' }] },
    });
    expect(missingLeg.events).toHaveLength(0);
    expect(missingLeg.warnings[0]).toMatchObject({ line: 2, code: 'unrecognized_row' });
  });
  it('rejects ambiguous labels, canonical overrides, unknown targets and oversized configurations', () => {
    for (const labels of [
      [
        { source: 'X', type: 'income' },
        { source: 'X', type: 'fee' },
      ],
      [{ source: 'DePoSiT', type: 'ignore' }],
      [{ source: ' X ', type: 'fee' }],
      [{ source: 'X', type: 'unsupported' }],
      [{ source: '', type: 'income' }],
      Array.from({ length: 150 }, (_, i) => ({ source: 'fee label ' + i, type: 'fee' })),
    ])
      expect(() => validateColumnMapping({ ...columnMapping, transactionTypes: labels })).toThrow(
        ColumnMappingError,
      );
    expect(() => validateColumnMapping({ ...columnMapping, version: 3 })).toThrow(
      ColumnMappingError,
    );
    expect(() => validateColumnMapping({ ...columnMapping, extra: true })).toThrow(
      ColumnMappingError,
    );
  });
});

describe('mapped source time offsets', () => {
  const columns = {
    timestamp: 'Time',
    type: 'Action',
    received_asset: 'Asset',
    received_quantity: 'Amount',
    acquired_at: 'Acquired',
  };
  const definition = {
    version: 3 as const,
    columns,
    defaultOffset: '+09:00' as const,
    transactionTypes: [{ source: '入金', type: 'deposit' as const }],
  };
  const source =
    'Time,Action,Asset,Amount,Acquired\r\n2025/01/01 00:05,入金,BTC,1,2024/12/31 23:55\r\n2024-12-31T20:00:00-05:00,入金,ETH,2,2025-01-01T00:00:00Z';
  it('uses the chosen offset for naive times and retains explicit offsets on either field', () => {
    const result = importCsv(source, { accountId: 'desk', columnMapping: definition });
    expect(result.warnings).toEqual([]);
    expect(result.events).toMatchObject([
      { timestamp: '2025-01-01T00:05:00+09:00', acquiredAt: '2024-12-31T23:55:00+09:00' },
      { timestamp: '2024-12-31T20:00:00-05:00', acquiredAt: '2025-01-01T00:00:00Z' },
    ]);
    const changed = importCsv(source, {
      accountId: 'desk',
      columnMapping: { ...definition, defaultOffset: '-03:30' },
    });
    expect(changed.events[0]?.id).toBe(result.events[0]?.id);
    expect(changed.events[0]?.timestamp).toBe('2025-01-01T00:05:00-03:30');
  });
  it('compares acquisition and transaction instants after applying the offset and reports the original line', () => {
    const invalid = importCsv(source.replace('2024/12/31 23:55', '2024-12-31T16:00:00Z'), {
      accountId: 'desk',
      columnMapping: definition,
    });
    expect(invalid.warnings).toMatchObject([{ line: 2, code: 'invalid_timestamp' }]);
    expect(invalid.events).toHaveLength(1);
    for (const mapping of [columns, { version: 2 as const, columns, transactionTypes: [] }]) {
      const legacy = importCsv(source.replaceAll('入金', 'deposit'), {
        accountId: 'desk',
        columnMapping: mapping,
      });
      expect(legacy.events[0]?.timestamp).toBe('2025-01-01T00:05:00Z');
    }
  });
  it('checks exact signed offsets and the versioned mapping shape', () => {
    for (const defaultOffset of ['Z', '+00:00', '-14:00', '+14:00', '+05:45']) {
      expect(validateColumnMapping({ ...definition, defaultOffset })).toEqual({
        ...definition,
        defaultOffset,
      });
    }
    for (const defaultOffset of [
      undefined,
      null,
      '+9:00',
      '+14:01',
      '-15:00',
      '-00:00',
      '+08:60',
      '-02:20\n',
      'Asia/Tokyo',
    ]) {
      expect(() => validateColumnMapping({ ...definition, defaultOffset })).toThrow(
        ColumnMappingError,
      );
    }
    expect(() => validateColumnMapping({ ...definition, version: 2 })).toThrow(ColumnMappingError);
  });
});

describe('mapped field delimiters', () => {
  const columns = {
    timestamp: 'Time',
    type: 'Action',
    received_asset: 'Coin',
    received_quantity: 'Qty',
  };
  const base = {
    version: 4 as const,
    columns,
    transactionTypes: [],
    defaultOffset: '+09:00' as const,
  };
  it.each([';', '\t'] as const)(
    'parses quoted %j files and keeps original lines and IDs',
    (delimiter) => {
      const records = [
        ['Time', 'Action', 'Coin', 'Qty', 'Notes'],
        ['2025-01-01 00:05', 'deposit', 'BTC', '2', 'memo, here;\t"quoted"\r\ncontinued'],
        ['2025-01-02 00:05', 'unknown', 'ETH', '3', ''],
      ];
      const file = (separator: string) =>
        '\uFEFF' +
        records
          .map((row) => row.map((cell) => '"' + cell.replaceAll('"', '""') + '"').join(separator))
          .join('\r\n');
      const parse = (separator: ',' | ';' | '\t') =>
        importCsv(file(separator), {
          accountId: 'desk',
          columnMapping: { ...base, delimiter: separator },
        });
      const result = parse(delimiter);
      expect(result.events).toMatchObject([
        { kind: 'external_deposit', timestamp: '2025-01-01T00:05:00+09:00' },
      ]);
      expect(result.events).toEqual(parse(',').events);
      expect(result.warnings).toMatchObject([{ line: 4, code: 'unknown_type' }]);
      expect(() =>
        importCsv(file(delimiter), { accountId: 'desk', columnMapping: columns }),
      ).toThrow(ColumnMappingError);
      expect(() =>
        importCsv(file(delimiter) + '\r\n"unfinished', {
          accountId: 'desk',
          columnMapping: { ...base, delimiter },
        }),
      ).toThrow('line 5');
    },
  );
  it('requires an explicit supported separator in version 4 and rejects it in older mappings', () => {
    for (const delimiter of [null, undefined, '', '|', 'tab', '\n', ';;']) {
      expect(() => validateColumnMapping({ ...base, delimiter })).toThrow(ColumnMappingError);
    }
    expect(() => validateColumnMapping({ ...base, delimiter: ';', version: 3 })).toThrow(
      ColumnMappingError,
    );
    expect(() =>
      validateColumnMapping({ ...base, delimiter: ';', defaultOffset: '+18:00' }),
    ).toThrow(ColumnMappingError);
  });
});

describe('mapped decimal marks', () => {
  const fields = [
    'timestamp',
    'type',
    'received_asset',
    'received_quantity',
    'sent_asset',
    'sent_quantity',
    'fee_asset',
    'fee_quantity',
    'value',
    'value_currency',
    'cost_basis',
    'cost_basis_currency',
  ];
  const mapping = {
    version: 4 as const,
    columns: Object.fromEntries(fields.map((field) => [field, field])),
    delimiter: ';' as const,
    transactionTypes: [],
    defaultOffset: 'Z' as const,
  };
  const rows = [
    [
      '2025-01-01 00:00',
      'trade',
      'BTC',
      '1,25',
      'USD',
      '1500,75',
      'ETH',
      '0,015',
      '1200,50',
      'USD',
      '',
      '',
    ],
    ['2025-01-02 00:00', 'deposit', 'ETH', '１，２５', '', '', '', '', '', '', '500,25', 'USD'],
  ];
  const csv = (lines: string[][]) => [fields, ...lines].map((row) => row.join(';')).join('\n');
  it('reads comma decimals for both trade legs, fees, value and acquisition basis', () => {
    const result = importCsv(csv(rows), {
      accountId: 'desk',
      columnMapping: { ...mapping, decimalMark: ',' },
    });
    expect(result.warnings).toEqual([]);
    expect(result.events).toMatchObject([
      {
        kind: 'trade',
        received: { quantity: '1.25', value: { amount: '1200.5', currency: 'USD' } },
        sent: { quantity: '1500.75' },
        fee: { quantity: '0.015' },
      },
      { kind: 'external_deposit', received: { quantity: '1.25' }, costBasis: { amount: '500.25' } },
    ]);
  });
  it('warns on another decimal mark and grouping before writing a number', () => {
    const input = csv([
      ['2025-01-01 00:00', 'deposit', 'BTC', '1,25'],
      ['2025-01-02 00:00', 'deposit', 'BTC', '1.25'],
    ]);
    const dot = importCsv(input, { accountId: 'desk', columnMapping: mapping });
    expect(dot.events).toMatchObject([{ received: { quantity: '1.25' } }]);
    expect(dot.warnings).toMatchObject([{ line: 2, code: 'invalid_number' }]);
    const comma = importCsv(input, {
      accountId: 'desk',
      columnMapping: { ...mapping, decimalMark: ',' },
    });
    expect(comma.events).toMatchObject([{ received: { quantity: '1.25' } }]);
    expect(comma.warnings).toMatchObject([{ line: 3, code: 'invalid_number' }]);
    for (const decimalMark of ['.', ','] as const) {
      const invalid = importCsv(
        csv(
          ['1,234.56', '1.234,56', '1 234', '1,2,3', '1.2.3'].map((n) => [
            '2025-01-01 00:00',
            'deposit',
            'BTC',
            n,
          ]),
        ),
        { accountId: 'desk', columnMapping: { ...mapping, decimalMark } },
      );
      expect(invalid.events).toEqual([]);
      expect(invalid.warnings.map((w) => w.line)).toEqual([2, 3, 4, 5, 6]);
    }
    expect(() => validateColumnMapping({ ...mapping, decimalMark: ':' })).toThrow(
      ColumnMappingError,
    );
  });
});

describe('mapped header records', () => {
  const header = 'timestamp,type,received_asset,received_quantity';
  const columns = Object.fromEntries(header.split(',').map((field) => [field, field]));
  const columnMapping = {
    version: 5,
    headerRecord: 3,
    columns,
    transactionTypes: [],
    defaultOffset: 'Z',
    delimiter: ',',
  } as const;
  const ctx = { accountId: 'desk', columnMapping: { ...columnMapping, transactionTypes: [] } };
  const rows = header + '\r\n2025-01-01T00:00:00Z,deposit,BTC,"1,234"\r\ninvalid,deposit,BTC,2';
  const prefixed = '\uFEFF\r\nAccount summary\r\n"from\r\nto"\r\n\r\n' + rows;

  it('keeps physical source lines, row identity and standard numeric parsing past a preamble', () => {
    const imported = importCsv(prefixed, ctx);
    const original = importCsv(rows, { accountId: 'desk', columnMapping: columns });
    expect(imported.events).toHaveLength(1);
    expect(imported.events[0]).toMatchObject({
      id: original.events[0]!.id,
      sourceRef: 'line 7',
      received: { quantity: '1234' },
    });
    expect(imported.warnings[0]?.line).toBe(8);
    expect(imported.stats.rows).toBe(2);
    expect(() => importCsv(prefixed, { accountId: 'desk', columnMapping: columns })).toThrow(
      ColumnMappingError,
    );
    expect(() => importCsv('extra\n' + prefixed, ctx)).toThrow(ColumnMappingError);
  });

  it('requires a present and unambiguous header within the first 15 records', () => {
    for (const value of [0, 16, 1.2, '3', null, undefined]) {
      expect(() => validateColumnMapping({ ...columnMapping, headerRecord: value })).toThrow(
        ColumnMappingError,
      );
    }
    expect(() => importCsv(prefixed.replace(header, header + ',type'), ctx)).toThrow(
      ColumnMappingError,
    );
    expect(() => importCsv('only one record', ctx)).toThrow(ColumnMappingError);
    const last = { ...ctx, columnMapping: { ...ctx.columnMapping, headerRecord: 15 } };
    expect(importCsv('report\n'.repeat(14) + rows, last).events).toHaveLength(1);
  });

  it('offers complete records before a broken quote and still rejects the full import', () => {
    const broken = prefixed + '\r\n"unfinished';
    expect(sampleCsvRecords(broken, 65, ',').map((record) => record.line)).toEqual([2, 3, 6, 7, 8]);
    expect(() => importCsv(broken, ctx)).toThrow(UnclosedCsvQuoteError);
  });
});

describe('mapped year-last dates', () => {
  const columns = {
    timestamp: 'When',
    type: 'Action',
    received_asset: 'Coin',
    received_quantity: 'Amount',
    acquired_at: 'Acquired',
  };
  const definition = {
    version: 6 as const,
    headerRecord: 2,
    delimiter: ';' as const,
    defaultOffset: '+09:00' as const,
    columns,
    transactionTypes: [],
  };
  const header = 'Report\nWhen;Action;Coin;Amount;Acquired\n';
  const rows =
    header +
    [
      '03/04/2025 09:30;deposit;ETH;1;02-03-2024t16:00-0500',
      '2025-04-05T06:00:00Z;deposit;BTC;1;',
      '31/31/2025 00:00;deposit;BAD;1;',
      '03/04/2025 09:30;deposit;BAD;1;30/02/2024 10:00',
    ].join('\n');
  const imported = (dateOrder: 'dmy' | 'mdy') =>
    importCsv(rows, {
      accountId: 'desk',
      columnMapping: { ...definition, dateOrder },
    });

  it('applies the selected order to movement and acquisition times and keeps source identities', () => {
    const day = imported('dmy');
    const month = imported('mdy');
    expect(day.events[0]).toMatchObject({
      timestamp: '2025-04-03T09:30:00+09:00',
      acquiredAt: '2024-03-02T16:00:00-05:00',
    });
    expect(month.events[0]).toMatchObject({
      timestamp: '2025-03-04T09:30:00+09:00',
      acquiredAt: '2024-02-03T16:00:00-05:00',
    });
    expect(month.events.map((event) => event.id)).toEqual(day.events.map((event) => event.id));
    for (const result of [day, month]) {
      expect(result.events).toHaveLength(2);
      expect(result.events[1]?.timestamp).toBe('2025-04-05T06:00:00Z');
      expect(result.warnings.map(({ code, line }) => [code, line])).toEqual([
        ['invalid_timestamp', 5],
        ['invalid_timestamp', 6],
      ]);
    }
  });

  it('never guesses the order and rejects unsupported date-order options', () => {
    const legacy = importCsv(rows, {
      accountId: 'desk',
      columnMapping: { ...definition, version: 5 },
    });
    expect(legacy.events.map((event) => event.timestamp)).toEqual(['2025-04-05T06:00:00Z']);
    for (const dateOrder of [null, undefined, 'auto', 'ymd', true])
      expect(() => validateColumnMapping({ ...definition, dateOrder })).toThrow(ColumnMappingError);
    expect(() => validateColumnMapping({ ...definition, version: 5, dateOrder: 'mdy' })).toThrow(
      ColumnMappingError,
    );
  });
});

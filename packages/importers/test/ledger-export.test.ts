import type { LedgerEvent } from '@svdt/domain';
import { describe, expect, it } from 'vitest';
import { generatedWithdrawalFees, importCsv, parseCsvRecords, writeLedgerCsv } from '../src';

const timestamp = '2024-01-01T00:00:00Z';
const common = { sourceRef: 'line 4', timestamp };
const accountId = '=wallet,"A"';
const crypto = {
  asset: 'eip155:1/token:Case',
  quantity: '0.000000000000000001',
  value: { amount: '0', currency: 'JPY' },
};
const fiat = {
  asset: 'fiat:USD',
  quantity: '12345678901234567890.123456789',
  value: { amount: '9', currency: 'USD' },
};
const fee = { asset: 'ETH', quantity: '0.1', value: { amount: '2.3', currency: 'JPY' } };
const events: LedgerEvent[] = [
  {
    ...common,
    id: 'coinbase:source:0',
    kind: 'trade',
    accountId,
    sent: fiat,
    received: crypto,
    fee,
  },
  {
    ...common,
    id: 'canonical:source:1',
    kind: 'transfer',
    fromAccountId: accountId,
    toAccountId: "'other\nwallet",
    asset: 'ETH',
    quantity: '0.002',
    fee,
  },
  {
    ...common,
    id: 'jpstd:source:2',
    kind: 'income',
    accountId,
    incomeType: 'mining',
    received: crypto,
  },
  { ...common, id: 'kraken:source:3', kind: 'fee', accountId, fee },
  {
    ...common,
    id: 'bitflyer:source:4',
    kind: 'external_deposit',
    accountId,
    received: crypto,
    acquiredAt: '2023-01-01T00:00:00Z',
    costBasis: fiat.value,
  },
  { ...common, id: 'canonical:source:5', kind: 'external_withdrawal', accountId, sent: fiat },
];

describe('portable ledger CSV', () => {
  it('round-trips every event type with exact IDs, economic fields and literal spreadsheet text', () => {
    const csv = writeLedgerCsv(
      events.map((event) => ({
        id: event.id,
        event,
        occurredAt: timestamp,
        accountName: 'source',
        importerId: 'example',
        importId: 'file',
      })),
    );
    const records = parseCsvRecords(csv);
    expect(records[1]!.fields).toContain('\'=wallet,"A"');
    expect(records[2]!.fields).toContain("''other\nwallet");
    const result = importCsv(csv, { accountId: 'restored' });
    expect(result.warnings).toEqual([]);
    expect(result.events.map(({ sourceRef: _source, ...e }) => e)).toEqual(
      events.map(({ sourceRef: _source, ...e }) => e),
    );
    expect(result.events[0]?.sourceRef).toBe('line 2');
  });

  it.each(['id', 'account'] as const)(
    'requires the original %s on marked ledger rows',
    (missing) => {
      const row = {
        timestamp,
        type: 'deposit',
        id: 'coinbase:source:known',
        account: 'vault',
        received_asset: 'ETH',
        received_quantity: '0.000000000000000001',
        ledger_format: 'svdt-ledger-v1',
        text_encoding: 'apostrophe-v1',
      };
      const columns = Object.keys(row) as (keyof typeof row)[];
      const parse = (records: (typeof row)[], headers = columns) =>
        importCsv(
          [
            headers.join(','),
            ...records.map((record) => headers.map((key) => record[key]).join(',')),
          ].join('\n'),
          { accountId: 'restore' },
        );
      const warning = {
        line: 2,
        code: 'unrecognized_row',
        message: expect.stringContaining(missing),
      };
      const mixed = parse([{ ...row, [missing]: '  ' }, row]);
      expect(mixed.warnings).toMatchObject([warning]);
      expect(mixed.events).toMatchObject([{ id: row.id, accountId: row.account }]);
      const omitted = parse(
        [row],
        columns.filter((key) => key !== missing),
      );
      expect(omitted.warnings).toMatchObject([warning]);
      expect(omitted.events).toEqual([]);
      const unmarked = parse([{ ...row, ledger_format: '', id: '', account: '' }]);
      expect(unmarked.warnings).toEqual([]);
      expect(unmarked.events).toMatchObject([
        { id: expect.stringMatching(/^canonical:restore:/), accountId: 'restore' },
      ]);
    },
  );

  it('checks declared format and text encoding before restoring any event', () => {
    const header =
      'timestamp,type,id,received_asset,received_quantity,account,ledger_format,text_encoding';
    const row = (id: string, format: string, encoding: string) =>
      [timestamp, 'deposit', id, 'eip155:1/token:Case', '1', "'=vault", format, encoding].join(',');
    const result = importCsv(
      [
        header,
        row('coinbase:source:bad-format', 'svdt-ledger-v2', 'apostrophe-v1'),
        row('coinbase:source:bad-encoding', 'svdt-ledger-v1', 'future-encoding'),
        row('coinbase:source:good', 'svdt-ledger-v1', 'apostrophe-v1'),
        row('plain', '', ''),
      ].join('\n'),
      { accountId: 'restore' },
    );
    expect(result.warnings.map(({ line, code, message }) => [line, code, message])).toEqual([
      [2, 'unrecognized_row', expect.stringContaining('ledger_format')],
      [3, 'unrecognized_row', expect.stringContaining('text_encoding')],
    ]);
    expect(result.events).toMatchObject([
      {
        id: 'coinbase:source:good',
        accountId: '=vault',
        received: { asset: 'eip155:1/token:Case' },
      },
      { id: 'canonical:restore:plain', accountId: "'=vault" },
    ]);
    expect(result.stats).toEqual({ rows: 4, imported: 2, skipped: 0 });
  });

  it('can still identify a fee historically generated from a now-unsupported marker', () => {
    const csv =
      'timestamp,type,id,sent_asset,sent_quantity,fee_asset,fee_quantity,ledger_format\n' +
      timestamp +
      ',withdrawal,out,ETH,1,ETH,0.1,older-custom-format';
    expect(importCsv(csv, { accountId: 'wallet' }).events).toEqual([]);
    expect([
      ...generatedWithdrawalFees(
        Uint8Array.from(csv, (char) => char.charCodeAt(0)),
        'wallet',
      ),
    ]).toEqual([['line 2', 'canonical:wallet:out:fee']]);
  });

  it('reads explicit fiat denominations on all four money fields without changing asset identity', () => {
    const csv = [
      'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,fee_asset,fee_quantity,value,value_currency,sent_value,sent_value_currency,fee_value,fee_value_currency,cost_basis,cost_basis_currency',
      timestamp + ',trade,MNT,2,fiat:MNT,5,ETH,0.25,10,FiAt:usd,11,fiat:MNT,2,fiat:jpy,,',
      timestamp + ',deposit,,,ETH,2,,,,,,,,,125.50,fiat:USD',
    ].join('\n');
    const result = importCsv(csv, { accountId: 'wallet' });
    expect(result.warnings).toEqual([]);
    expect(result.events).toMatchObject([
      {
        sent: { asset: 'MNT', value: { amount: '11', currency: 'MNT' } },
        received: { asset: 'fiat:MNT', value: { amount: '10', currency: 'USD' } },
        fee: { value: { amount: '2', currency: 'JPY' } },
      },
      { costBasis: { amount: '125.5', currency: 'USD' } },
    ]);
  });

  it('keeps signed zero as a stated value and rejects amounts below zero', () => {
    const header =
      'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,fee_asset,fee_quantity,value,value_currency,sent_value,sent_value_currency,fee_value,fee_value_currency,cost_basis,cost_basis_currency';
    const trade = (primary: string, sent: string, fee: string) =>
      [
        timestamp,
        'trade',
        'BTC',
        '1',
        'ETH',
        '2',
        'ETH',
        '0.1',
        primary,
        'USD',
        sent,
        'USD',
        fee,
        'USD',
        '',
        '',
      ].join(',');
    const deposit = (basis: string) =>
      [timestamp, 'deposit', '', '', 'ETH', '1', '', '', '', '', '', '', '', '', basis, 'USD'].join(
        ',',
      );
    const negative = '-0.000000000000000001';
    const result = importCsv(
      [
        header,
        trade('-0.00', '(0.00)', '－０．００'),
        deposit('-0'),
        trade(negative, '0', '0'),
        trade('0', negative, '0'),
        trade('0', '0', negative),
        deposit(negative),
      ].join('\n'),
      { accountId: 'wallet' },
    );
    const zero = { amount: '0', currency: 'USD' };
    expect(result.warnings.map(({ line, code }) => [line, code])).toEqual([
      [4, 'invalid_number'],
      [5, 'invalid_number'],
      [6, 'invalid_number'],
      [7, 'invalid_number'],
    ]);
    expect(result.events).toMatchObject([
      { received: { value: zero }, sent: { value: zero }, fee: { value: zero } },
      { costBasis: zero },
    ]);
  });

  it('keeps the withdrawal and its separately valued fee on the same source row', () => {
    const csv = [
      'timestamp,type,id,sent_asset,sent_quantity,value,value_currency,fee_asset,fee_quantity,fee_value,fee_value_currency',
      timestamp + ',withdrawal,out,ETH,1,2500,USD,BTC,0.0001,7.25,fiat:USD',
      timestamp + ',withdrawal,missing-fee,ETH,1,2500,USD,,,7.25,USD',
      timestamp + ',withdrawal,negative-fee,ETH,1,2500,USD,BTC,0.0001,-0.01,USD',
    ].join('\n');
    const result = importCsv(csv, { accountId: 'wallet' });
    expect(result.stats).toEqual({ rows: 3, imported: 1, skipped: 0 });
    expect(result.warnings.map(({ line, code }) => [line, code])).toEqual([
      [3, 'invalid_number'],
      [4, 'invalid_number'],
    ]);
    expect(result.events).toMatchObject([
      {
        kind: 'external_withdrawal',
        id: 'canonical:wallet:out',
        sourceRef: 'line 2',
        sent: { asset: 'ETH', quantity: '1', value: { amount: '2500', currency: 'USD' } },
      },
      {
        kind: 'fee',
        id: 'canonical:wallet:out:fee',
        sourceRef: 'line 2',
        fee: { asset: 'BTC', quantity: '0.0001', value: { amount: '7.25', currency: 'USD' } },
      },
    ]);
  });

  it('rejects incomplete independent valuations', () => {
    const base =
      'timestamp,type,account,sent_asset,sent_quantity,received_asset,received_quantity,fee_value,fee_value_currency\n';
    const result = importCsv(base + timestamp + ',trade,x,BTC,1,ETH,1,20,JPY', {
      accountId: 'source',
    });
    expect(result.events).toHaveLength(0);
    expect(result.warnings[0]?.code).toBe('invalid_number');
  });
});

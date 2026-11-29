import type { LedgerEvent } from '@svdt/domain';
import { describe, expect, it } from 'vitest';
import { importCsv, parseCsvRecords, writeLedgerCsv } from '../src';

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

  it('keeps stored contract spelling in old archives and emits a portable ID on re-export', () => {
    const stored = 'eip155:137/erc20:0x' + 'aB'.repeat(20);
    const header = 'timestamp,type,received_asset,received_quantity,id,ledger_format';
    const body = [
      timestamp,
      'deposit',
      stored,
      '2',
      'canonical:old:deposit',
      'svdt-ledger-v1',
    ].join(',');
    const old = importCsv(header + '\n' + body, { accountId: 'old' });
    const event = old.events[0]!;
    expect(event).toMatchObject({ id: 'canonical:old:deposit', received: { asset: stored } });
    const csv = writeLedgerCsv([
      {
        id: event.id,
        event,
        occurredAt: timestamp,
        accountName: 'old',
        importerId: 'canonical',
        importId: 'file',
      },
    ]);
    const [columns, data] = parseCsvRecords(csv);
    expect(data!.fields[columns!.fields.indexOf('received_asset_id')]).toBe(stored.toLowerCase());
    expect(importCsv(csv, { accountId: 'restored' }).events[0]).toMatchObject({
      id: event.id,
      received: { asset: stored },
    });
    const other = 'eip155:1/erc20:0x' + '08'.repeat(20);
    const withId = (id: string) =>
      importCsv(header + ',received_asset_id\n' + body + ',' + id, { accountId: 'old' });
    expect(withId(other).events[0]).toMatchObject({ received: { asset: other } });
    const invalid = withId('invalid');
    expect(invalid.events).toHaveLength(0);
    expect(invalid.warnings).toMatchObject([{ line: 2, code: 'unrecognized_row' }]);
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

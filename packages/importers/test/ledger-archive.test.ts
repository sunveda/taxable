import { describe, expect, it } from 'vitest';
import { importCsv } from '../src';

const time = '2025-01-01T00:00:00Z';
const mint =
  'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const parse = (header: string, row: string) =>
  importCsv(header + '\n' + row, { accountId: 'wallet' });
const header =
  'timestamp,type,id,received_asset,received_quantity,account,text_encoding,ledger_format';

describe('restoring Taxable ledger CSVs', () => {
  it('reads older token archives and decodes spreadsheet escaping only on marked rows', () => {
    const body = [time, 'deposit', 'kraken:wallet:a', mint, '2', "'=account", 'apostrophe-v1'].join(
      ',',
    );
    const archive = parse(header, body + ',svdt-ledger-v1');
    expect(archive.warnings).toEqual([]);
    expect(archive.events[0]).toMatchObject({
      id: 'kraken:wallet:a',
      accountId: '=account',
      received: { asset: mint, quantity: '2' },
    });
    const ordinary = parse(header, body + ',');
    expect(ordinary.events[0]).toMatchObject({
      id: 'canonical:wallet:kraken:wallet:a',
      accountId: "'=account",
    });
  });
  it('preserves trade leg values and rejects partially specified archive valuations', () => {
    const cols =
      'timestamp,type,id,sent_asset,sent_quantity,received_asset,received_quantity,fee_asset,fee_quantity,sent_value,sent_value_currency,fee_value,fee_value_currency,ledger_format';
    const row = [
      time,
      'trade',
      'bitbank:brokerage:wallet:a',
      'fiat:USD',
      '9',
      mint,
      '1',
      'ETH',
      '0.1',
      '9',
      'USD',
      '2.1',
      'JPY',
      'svdt-ledger-v1',
    ].join(',');
    expect(parse(cols, row).events[0]).toMatchObject({
      id: 'bitbank:brokerage:wallet:a',
      sent: { asset: 'fiat:USD', value: { amount: '9', currency: 'USD' } },
      received: { asset: mint },
      fee: { value: { amount: '2.1', currency: 'JPY' } },
    });
    const invalid = parse(cols, row.replace('2.1,JPY', '2.1,'));
    expect(invalid.events).toEqual([]);
    expect(invalid.warnings).toMatchObject([{ line: 2, code: 'invalid_number' }]);
  });
  it.each(['', 'transfer:derived', 'bitcoin:unsupported', 'unknown:source'])(
    'warns instead of making a new ID for an unsupported archive row (%s)',
    (id) => {
      const result = parse(
        header,
        [time, 'deposit', id, 'BTC', '2', 'wallet', '', 'svdt-ledger-v1'].join(','),
      );
      expect(result.events).toEqual([]);
      expect(result.warnings).toMatchObject([
        { line: 2, code: 'unrecognized_row', messageJa: expect.any(String) },
      ]);
    },
  );
});

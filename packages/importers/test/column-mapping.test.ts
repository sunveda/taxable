import { describe, expect, it } from 'vitest';
import { ColumnMappingError, importCsv, mappedCsvId } from '../src/index';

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

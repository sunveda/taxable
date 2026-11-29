import { describe, expect, it } from 'vitest';
import { importCsv, matchTransfers } from '../src';

const evm = 'eip155:1/erc20:0x' + 'aB'.repeat(20);
const solana = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:';
const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const parse = (csv: string) => importCsv(csv, { accountId: 'wallet' });
const income = (token: string, ticker = 'ABC') =>
  'timestamp,type,received_asset,received_asset_id,received_quantity\n' +
  `2025-01-01T12:00:00Z,income,${ticker},${token},1`;

describe('chain-qualified assets in the canonical CSV', () => {
  it('uses explicit identities on sent, received and fee legs, including without a symbol', () => {
    const csv = [
      'timestamp,type,sent_asset,sent_quantity,sent_asset_id,received_quantity,received_asset_id,fee_asset,fee_quantity,fee_asset_id',
      `2025-01-01T12:00:00Z,trade,USD,1,${evm},2,${solana + mint},ABC,0.1,${evm.replace(':1/', ':8453/')}`,
    ].join('\n');
    const result = parse(csv);
    expect(result.warnings).toEqual([]);
    expect(result.events).toMatchObject([
      {
        kind: 'trade',
        sent: { asset: evm.toLowerCase(), quantity: '1' },
        received: { asset: solana + mint, quantity: '2' },
        fee: { asset: evm.toLowerCase().replace(':1/', ':8453/'), quantity: '0.1' },
      },
    ]);
  });

  it('preserves case-sensitive Solana keys and distinguishes chains and contracts in generated IDs', () => {
    const receipt = (id: string) => parse(income(id)).events[0];
    const ids = [
      evm,
      evm.replace(':1/', ':8453/'),
      evm.replace('aB', 'ac'),
      solana + mint,
      solana + mint.replace('q', 'Q'),
    ].map((token) => receipt(token)?.id);
    expect(ids).not.toContain(undefined);
    expect(new Set(ids).size).toBe(ids.length);
    expect(receipt(solana + '1'.repeat(31) + '2')).toMatchObject({
      received: { asset: solana + '1'.repeat(31) + '2' },
    });
  });

  it.each([
    [evm, 'canonical:wallet:1070kjhzotl'],
    ['', 'canonical:wallet:7bvb5gor7e'],
  ] as const)(
    'preserves pre-upgrade row IDs for existing extension column %s',
    (token, legacyId) => {
      // These v1 IDs predate support for the extension column. Re-import must update both
      // occurrences in place, including when an old template left the extra column blank.
      const csv = income(token);
      const repeated = csv + '\n' + csv.split('\n')[1]!;
      const result = parse(repeated);
      expect(result.warnings).toEqual([]);
      expect(result.events.map((event) => event.id)).toEqual([legacyId, legacyId + ':2']);
      expect(result.events[0]).toMatchObject({
        received: { asset: token ? token.toLowerCase() : 'ABC' },
      });
    },
  );

  it('matches transfers only between accounts holding the same chain and contract', () => {
    const header =
      'timestamp,type,account,sent_asset,sent_quantity,sent_asset_id,received_asset,received_quantity,received_asset_id,id';
    const csv = [
      header,
      `2025-01-01T12:00:00Z,withdrawal,first,USD,2,${evm},,,,out`,
      `2025-01-01T12:00:01Z,deposit,second,,,,USD,2,${evm.replace('aB', 'aa')},other-contract`,
      `2025-01-01T12:00:02Z,deposit,second,,,,USD,2,${evm.replace(':1/', ':10/')},other-network`,
      `2025-01-01T12:10:00Z,deposit,second,,,,USD,2,${evm.toLowerCase()},same-asset`,
    ].join('\n');
    const result = parse(csv);
    expect(result.warnings).toEqual([]);
    expect(matchTransfers(result.events).matches).toMatchObject([
      {
        withdrawalId: 'canonical:wallet:out',
        depositId: 'canonical:wallet:same-asset',
      },
    ]);
  });

  it.each([
    evm.replace('erc20', 'erc721'),
    evm.slice(0, -1),
    evm.replace(':1/', ':01/'),
    evm.replace(':1/', ':' + '1'.repeat(33) + '/'),
    'BTC',
    solana + 'z'.repeat(44),
    solana + '1'.repeat(33),
    solana + mint.replace('E', '0'),
    solana + '2'.repeat(32),
  ])('reports the source line for an invalid explicit ID %s', (token) => {
    const result = parse(income(token) + '\n2025-01-02T12:00:00Z,income,ETH,,2');
    expect(result.events).toMatchObject([{ received: { asset: 'ETH' } }]);
    expect(result.stats).toEqual({ rows: 2, imported: 1, skipped: 0 });
    expect(result.warnings).toMatchObject([
      {
        line: 2,
        code: 'unrecognized_row',
        message: expect.stringContaining('received_asset_id'),
        messageJa: expect.stringContaining('received_asset_id'),
      },
    ]);
  });
});

import { describe, it, expect } from 'vitest';
import { etherHistory, etherSource } from '../src/ether';
import { importCsv } from '../src';

const owner = '0x' + 'a'.repeat(40),
  external = '0x' + 'b'.repeat(40);
const hash = (n: number) => '0x' + String(n).padStart(64, '0');
const tx = (n: number, overrides: Record<string, unknown> = {}) => ({
  blockNumber: '22222222',
  blockHash: hash(888),
  timeStamp: '1735689600',
  transactionIndex: String(n),
  hash: hash(n),
  nonce: String(n),
  from: owner,
  to: external,
  value: '1000000000000000001',
  gas: '53000',
  gasPrice: '10000000001',
  gasUsed: '21000',
  confirmations: '125',
  input: '0x',
  contractAddress: '',
  functionName: '',
  methodId: '0x',
  txreceipt_status: '1',
  isError: '0',
  ...overrides,
});
const page = (...rows: unknown[]) => JSON.stringify({ status: '1', message: 'OK', result: rows });
const incoming = tx(1, { from: external, to: owner, value: '1' });
const outgoing = tx(2);
const self = tx(3, { to: owner });
function read(...pages: string[]) {
  const data = etherHistory(owner.toUpperCase(), pages);
  if ('error' in data) throw new Error(data.error);
  return data;
}
describe('Etherscan normal transaction pages (synthetic)', () => {
  it('keeps exact wei, orders by position and deduplicates pages even as confirmation counts grow', () => {
    expect(etherSource.status).toBe('unverified');
    const data = read(page(self, outgoing), page({ ...outgoing, confirmations: '155' }, incoming));
    expect(data.duplicates).toBe(1);
    expect(data.excluded).toBe(0);
    expect(data.csv).toBe(read(page(incoming, outgoing, self)).csv);
    expect(data.entries.map((e) => [e.type, e.amount, e.fee])).toEqual([
      ['deposit', '0.000000000000000001', ''],
      ['withdrawal', '1.000000000000000001', '0.000210000000021000'],
      ['fee', '', '0.000210000000021000'],
    ]);
    expect(data.csv).not.toContain(owner);
    expect(data.csv).not.toContain(external);
    const result = importCsv(data.csv, { accountId: 'mainnet' });
    expect(result.warnings).toEqual([]);
    const prefix = 'canonical:mainnet:eth-1-';
    expect(result.events).toMatchObject([
      {
        kind: 'external_deposit',
        id: prefix + hash(1),
        received: { asset: 'ETH', quantity: '0.000000000000000001' },
      },
      {
        kind: 'external_withdrawal',
        id: prefix + hash(2),
        sent: { asset: 'ETH', quantity: '1.000000000000000001' },
      },
      {
        kind: 'fee',
        id: prefix + hash(2) + ':fee',
        fee: { asset: 'ETH', quantity: '0.000210000000021' },
      },
      { kind: 'fee', id: prefix + hash(3), fee: { asset: 'ETH', quantity: '0.000210000000021' } },
    ]);
  });
  it('checks only the selected sender in block order, across pages and review rows', () => {
    const first = tx(1, { nonce: '21' });
    const inbox = tx(2, { from: external, to: owner, nonce: '22' });
    const failed = tx(3, { nonce: '23', isError: '1', txreceipt_status: '0' });
    const interaction = tx(4, { nonce: '24', input: '0x01' });
    const last = tx(5, { to: owner, nonce: '27' });
    const result = read(page(last, failed), page(first, inbox, interaction, failed));
    expect(result.nonceGaps).toEqual([
      {
        after: { page: 2, row: 1, nonce: '21' },
        before: { page: 1, row: 2, nonce: '23' },
        skipped: '1',
      },
      {
        after: { page: 2, row: 3, nonce: '24' },
        before: { page: 1, row: 1, nonce: '27' },
        skipped: '2',
      },
    ]);
    expect(result.duplicates).toBe(1);
    expect(result.excluded).toBe(2);
    expect(result.csv).toBe(read(page(first, inbox, last)).csv);
    expect(result.review).toBe(read(page(last, failed), page(first, inbox, interaction)).review);
    expect(JSON.stringify(result.nonceGaps)).not.toContain('0x');
  });
  it('represents a large nonce jump once without expanding the range or rounding', () => {
    const first = tx(1, { nonce: '9007199254740993' });
    const later = tx(2, { nonce: '10000000000000000' });
    expect(read(page(first)).nonceGaps).toEqual([]);
    expect(read(page(first, later)).nonceGaps).toMatchObject([{ skipped: '992800745259006' }]);
    expect(
      read(page(incoming, tx(2, { from: external, to: owner, nonce: '99' }))).nonceGaps,
    ).toEqual([]);
  });
  it('rejects backwards wallet nonces in block order at the later transaction', () => {
    expect(etherHistory(owner, [page(tx(7, { nonce: '2' })), page(tx(5, { nonce: '3' }))])).toEqual(
      { error: 'conflict', page: 1, row: 1 },
    );
  });
  it('does not lose precision for very large sums or during gas multiplication', () => {
    const data = read(
      page(tx(5, { value: '98765432109876543210987654321', gasPrice: '99000000000000001' })),
    );
    expect(data.entries[0]).toMatchObject({
      amount: '98765432109.876543210987654321',
      fee: '2079.000000000000021000',
    });
  });
  it('separates ambiguous activity with source locations and no guessed balance changes', () => {
    const result = read(
      page(incoming),
      page(
        tx(2, { input: '0xaabb', functionName: '=malicious' }),
        tx(3, { gasUsed: '21001' }),
        tx(4, { isError: '1', txreceipt_status: '0' }),
        tx(5, { to: '', contractAddress: external }),
        tx(6, { value: '0' }),
        tx(7, { to: '0x' + '0'.repeat(40) }),
        tx(8, { type: '3' }),
        tx(9, { gasPrice: '0' }),
      ),
    );
    expect(result.csv).toBe(read(page(incoming)).csv);
    expect(result.excluded).toBe(8);
    expect(result.entries.slice(1).map((x) => x.reason)).toEqual([
      'interaction',
      'interaction',
      'failed',
      'interaction',
      'zero',
      'burn',
      'interaction',
      'zero',
    ]);
    expect(result.review).toContain('2,3,2025-01-01T00:00:00.000Z,' + hash(4) + ',failed');
    expect(result.review).not.toMatch(/malicious|0xaaaa|0xbbbb/);
    expect(result.entries.slice(1).every((x) => x.type === 'unknown' && !x.amount && !x.fee)).toBe(
      true,
    );
    expect(read(page(tx(1, { value: '0' }))).csv).toBe('');
  });
  it.each([
    ['conflict', { hash: incoming.hash }],
    ['conflict', { transactionIndex: '1' }],
    ['conflict', { blockHash: hash(999) }],
    ['conflict', { blockNumber: '22222223' }],
    ['conflict', { timeStamp: '1735689601' }],
    ['conflict', { from: external, to: owner, nonce: '1' }],
    ['unrelated', { from: external }],
    ['record', { hash: '=1+1' }],
    ['record', { value: 1 }],
    ['record', { gasUsed: '20000' }],
    ['record', { gas: '10000' }],
    ['record', { gasPrice: '1.1' }],
    ['record', { isError: '1' }],
    ['record', { timeStamp: '1e9' }],
    ['record', { value: '1'.repeat(79) }],
    ['record', { input: '0x0' }],
    ['unconfirmed', { confirmations: '0' }],
    ['chain', { chainId: '10' }],
    ['chain', { l1Fee: '100' }],
  ] as const)('rejects a bad second file without partial rows (%#)', (error, changes) => {
    expect(etherHistory(owner, [page(incoming), page(tx(2, changes))])).toEqual({
      error,
      page: 2,
      row: 1,
    });
  });
  it('withholds incoming zero-price transactions without assigning sender fees to the recipient', () => {
    const result = read(page({ ...incoming, gasPrice: '0' }, outgoing));
    expect(result.csv).toBe(read(page(outgoing)).csv);
    expect(result.entries[0]).toMatchObject({ type: 'unknown', reason: 'zero', fee: '' });
    expect(result.review).toContain(incoming.hash + ',zero');
  });
  it('reports bad input without echoing provider text or secrets', () => {
    for (const value of [
      '0x123',
      '0x' + '0'.repeat(40),
      'private phrase',
      owner + '\n' + external,
    ]) {
      expect(etherHistory(value, [page(incoming)])).toEqual({ error: 'address' });
    }
    expect(etherHistory(owner, ['bad'])).toEqual({ error: 'json', page: 1 });
    expect(
      etherHistory(owner, [JSON.stringify({ status: '0', message: 'NOTOK', result: 'secret' })]),
    ).toEqual({ error: 'provider', page: 1 });
    expect(
      etherHistory(owner, [
        JSON.stringify({ status: '0', message: 'No transactions found', result: [] }),
      ]),
    ).toEqual({ error: 'empty' });
    expect(
      etherHistory(owner, [
        JSON.stringify({ status: '1', message: 'OK', chainId: 8453, result: [incoming] }),
      ]),
    ).toEqual({ error: 'chain', page: 1 });
  });
});

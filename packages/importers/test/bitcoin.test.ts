import { describe, expect, it } from 'vitest';
import { importCsv } from '../src';
import { bitcoinHistory } from '../src/bitcoin';

const a = '1' + 'A'.repeat(33);
const b = 'bc1q' + 'z'.repeat(38);
const c = '3' + 'C'.repeat(33);
const wallet = a + '\n' + b.toUpperCase();
const id = (n: number) => String(n).padStart(64, '0');
const out = (scriptpubkey_address: string, value: number) => ({ scriptpubkey_address, value });
const input = (owner: string, n: number, parent: number, vout = 0) => ({
  txid: id(parent),
  vout,
  is_coinbase: false,
  prevout: out(owner, n),
});
const deposit = {
  txid: id(1),
  status: { confirmed: true, block_time: 1735689600 },
  fee: 100,
  vin: [input(c, 100000104, 9)],
  vout: [out(a, 100000000), out(b, 1), out(c, 3)],
};
const send = {
  ...deposit,
  txid: id(2),
  status: { confirmed: true, block_time: 1735689700 },
  fee: 250,
  vin: [input(a, 100000000, 1)],
  vout: [out(b, 49999749), out(c, 50000001), { value: 0 }],
};
const self = {
  ...send,
  txid: id(3),
  status: { confirmed: true, block_time: 1735689800 },
  vin: [input(b, 49999749, 2)],
  vout: [out(a, 49999499)],
};
function read(...pages: unknown[]) {
  const result = bitcoinHistory(
    wallet,
    pages.map((p) => JSON.stringify(p)),
  );
  if ('error' in result) throw new Error(result.error);
  return result;
}
describe('saved Esplora pages (synthetic mainnet shapes)', () => {
  it('deduplicates across pages, removes change and imports only wallet fees', () => {
    const history = read([self, send], [send, deposit]);
    expect(history.duplicates).toBe(1);
    expect(history.rows.map((r) => [r.type, r.amount, r.fee, r.recipient])).toEqual([
      ['deposit', '1.00000001', '', undefined],
      ['withdrawal', '0.50000001', '0.00000250', c],
      ['fee', '', '0.00000250', undefined],
    ]);
    expect(history.csv).toBe(read([deposit, send, self]).csv);
    for (const address of [a, b, c]) expect(history.csv).not.toContain(address);
    const result = importCsv(history.csv, { accountId: 'wallet' });
    expect(result.warnings).toEqual([]);
    const prefix = 'canonical:wallet:btc-';
    expect(result.events).toMatchObject([
      {
        kind: 'external_deposit',
        id: prefix + id(1),
        received: { asset: 'BTC', quantity: '1.00000001' },
      },
      {
        kind: 'external_withdrawal',
        id: prefix + id(2),
        sent: { asset: 'BTC', quantity: '0.50000001' },
      },
      { kind: 'fee', id: prefix + id(2) + ':fee', fee: { asset: 'BTC', quantity: '0.0000025' } },
      { kind: 'fee', id: prefix + id(3), fee: { asset: 'BTC', quantity: '0.0000025' } },
    ]);
  });
  it('shows owned address activity once in entry order, including missing addresses and change', () => {
    const absent = '1' + 'Z'.repeat(33);
    const pages = [
      [self, send],
      [send, deposit],
    ].map((page) => JSON.stringify(page));
    const history = bitcoinHistory([b.toUpperCase(), absent, a, b, a].join('\n'), pages);
    if ('error' in history) throw new Error(history.error);
    expect(history.addressActivity).toEqual([
      { address: b, inputs: 1, outputs: 2, net: '0.00000001' },
      { address: absent, inputs: 0, outputs: 0, net: '0.00000000' },
      { address: a, inputs: 1, outputs: 2, net: '0.49999499' },
    ]);
    expect(history.csv).toEqual(read([deposit, send, self]).csv);
  });
  it('distinguishes zero movement from absence and retains negative sub-BTC movement', () => {
    const internal = { ...send, fee: 0, vin: [input(b, 1, 1, 1)], vout: [out(b, 1)] };
    expect(read([internal]).addressActivity).toEqual([
      { address: a, inputs: 0, outputs: 0, net: '0.00000000' },
      { address: b, inputs: 1, outputs: 1, net: '0.00000000' },
    ]);
    expect(read([self]).addressActivity).toEqual([
      { address: a, inputs: 0, outputs: 1, net: '0.49999499' },
      { address: b, inputs: 1, outputs: 0, net: '-0.49999749' },
    ]);
  });
  it('matches wallet spends to earlier outputs regardless of page order or duplicates', () => {
    const partial = read([self, send], [send]);
    expect(partial.walletInputs).toBe(2);
    expect(partial.missingInputs).toEqual([
      { spendingId: id(2), parentId: id(1), outputIndex: 0, amount: '1.00000000' },
    ]);
    expect(read([self, send], [deposit])).toMatchObject({ walletInputs: 2, missingInputs: [] });
    expect(read([deposit])).toMatchObject({ walletInputs: 0, missingInputs: [] });
    expect(partial.csv).not.toContain('btc-' + id(1));
  });
  it('distinguishes outputs from the same missing transaction and includes free internal moves', () => {
    const internal = {
      ...self,
      fee: 0,
      vin: [input(b, 1, 2, 4), input(a, 2, 2, 0)],
      vout: [out(a, 3)],
    };
    const history = read([internal, internal]);
    expect(history.walletInputs).toBe(2);
    expect(history.missingInputs).toEqual([
      { spendingId: id(3), parentId: id(2), outputIndex: 4, amount: '0.00000001' },
      { spendingId: id(3), parentId: id(2), outputIndex: 0, amount: '0.00000002' },
    ]);
    expect(history.csv).toBe('');
  });
  it('orders input gaps by spend and withholds them when a supplied output conflicts', () => {
    const other = { ...send, txid: id(8), vin: [input(a, 100000000, 7)] };
    expect(read([other, send]).missingInputs.map((i) => i.spendingId)).toEqual([id(2), id(8)]);
    const mismatch = { ...send, vin: [input(a, 100000000, 1, 1)] };
    expect(bitcoinHistory(wallet, [JSON.stringify([other, mismatch, deposit])])).toEqual({
      error: 'conflict',
    });
  });
  it('shows zero-cost internal movement without creating an import row', () => {
    const history = read([{ ...self, fee: 0, vout: [out(a, 49999749)] }]);
    expect(history.rows[0]?.type).toBe('internal');
    expect(history.csv).toBe('');
  });
  it('keeps address diagnostics local to the opt-in batch review and preserves output positions', () => {
    const tx = {
      ...send,
      vout: [out(c, 1), out(b, 2), { value: 0 }, out(c, 99999747)],
      note: 'hidden',
    };
    const pages = [JSON.stringify([deposit]), JSON.stringify([deposit, tx])];
    const error = { error: 'batch', page: 2, row: 2 };
    expect(bitcoinHistory(wallet, pages)).toEqual(error);
    expect(bitcoinHistory(wallet, pages, { inspectBatch: true })).toEqual({
      ...error,
      batch: {
        id: send.txid,
        outputs: [
          { index: 0, address: c, amount: '0.00000001' },
          { index: 3, address: c, amount: '0.99999747' },
        ],
      },
    });
    expect(
      bitcoinHistory(wallet, [JSON.stringify([{ ...tx, fee: 0 }])], { inspectBatch: true }),
    ).toEqual({ error: 'balance', page: 1, row: 1 });
  });
  it('requires a corrected wallet and a fresh preview to resolve omitted change', () => {
    const pages = [JSON.stringify([send])];
    const blocked = bitcoinHistory(a, pages, { inspectBatch: true });
    expect(blocked).toMatchObject({
      error: 'batch',
      batch: {
        outputs: [
          { index: 0, address: b, amount: '0.49999749' },
          { index: 1, address: c, amount: '0.50000001' },
        ],
      },
    });
    expect(blocked).not.toHaveProperty('csv');
    expect(bitcoinHistory(wallet, pages, { inspectBatch: true })).toMatchObject({
      rows: [{ type: 'withdrawal', recipient: c, amount: '0.50000001', fee: '0.00000250' }],
    });
  });
  it('reveals only the outside inputs on a local mixed funding request', () => {
    const tx = {
      ...send,
      vin: [input(c, 1, 7, 12), input(a, 99999995, 8), input(c, 4, 7, 0)],
      privateNote: 'omit',
    };
    const pages = [JSON.stringify([deposit, tx])];
    const error = { error: 'mixed', page: 1, row: 2 };
    expect(bitcoinHistory(wallet, pages)).toEqual(error);
    expect(bitcoinHistory(wallet, pages, { inspectBatch: true })).toEqual(error);
    expect(bitcoinHistory(wallet, pages, { inspectMixed: true, inspectBatch: true })).toEqual({
      ...error,
      mixed: {
        id: send.txid,
        inputs: [
          { index: 0, address: c, amount: '0.00000001', parentId: id(7), outputIndex: 12 },
          { index: 2, address: c, amount: '0.00000004', parentId: id(7), outputIndex: 0 },
        ],
      },
    });
    expect(
      bitcoinHistory(wallet, [JSON.stringify([{ ...tx, fee: 1 }])], { inspectMixed: true }),
    ).toEqual({ error: 'balance', page: 1, row: 1 });
  });
  it('blocks mixed funding until a fresh preview and never treats deposits as mixed', () => {
    const tx = { ...send, vin: [input(a, 99999999, 7), input(b, 1, 8)], vout: [out(c, 99999750)] };
    const pages = [JSON.stringify([deposit, tx])];
    const blocked = bitcoinHistory(a, pages, { inspectMixed: true });
    expect(blocked).toMatchObject({
      error: 'mixed',
      row: 2,
      mixed: { inputs: [{ index: 1, address: b }] },
    });
    expect(blocked).not.toHaveProperty('csv');
    expect(bitcoinHistory(wallet, pages, { inspectMixed: true })).toMatchObject({
      rows: [
        { type: 'deposit', amount: '1.00000001' },
        { type: 'withdrawal', amount: '0.99999750', fee: '0.00000250' },
      ],
    });
  });
  it('preserves single satoshis near the supply limit', () => {
    const history = read([
      {
        ...deposit,
        fee: 1,
        vin: [input(c, 2100000000000000, 7)],
        vout: [out(b, 2099999999999999)],
      },
    ]);
    expect(history.rows[0]?.amount).toBe('20999999.99999999');
  });
  it.each([
    ['mixed', { ...send, vin: [input(a, 99999999, 1), input(c, 1, 8)] }],
    ['unrelated', { ...deposit, vout: [out(c, 100000004)] }],
    ['batch', { ...send, vout: [out(c, 1), out(c, 99999749)] }],
    ['transaction', { ...send, status: { confirmed: false } }],
    ['transaction', { ...send, vin: [{ is_coinbase: true }] }],
    ['transaction', { ...send, vin: [{ ...input(a, 1, 8), prevout: null }] }],
    ['transaction', { ...send, txid: '=1+1' }],
    ['output', { ...send, vout: [{ value: 99999750 }] }],
    ['balance', { ...send, fee: 251 }],
    ['balance', { ...send, fee: '250' }],
    ['balance', { ...send, fee: -1 }],
    ['conflict', { ...deposit, status: send.status }],
    ['conflict', { ...send, vin: [input(b, 100000000, 1)] }],
    ['conflict', { ...send, vin: [input(b, 50000000, 7), input(b, 50000000, 7)] }],
  ])('returns only a safe error for %s', (error, tx) => {
    expect(bitcoinHistory(wallet, [JSON.stringify([deposit]), JSON.stringify([tx])])).toMatchObject(
      { error },
    );
  });
  it('reports source positions without returning partial data or exception text', () => {
    expect(bitcoinHistory(wallet, [JSON.stringify([deposit]), JSON.stringify([send, {}])])).toEqual(
      { error: 'transaction', page: 2, row: 2 },
    );
    expect(bitcoinHistory(wallet, ['secret'])).toEqual({ error: 'page', page: 1 });
    expect(bitcoinHistory(wallet, ['[]'])).toEqual({ error: 'empty' });
    expect(bitcoinHistory(wallet, [JSON.stringify(Array(26).fill(send))])).toEqual({
      error: 'page',
      page: 1,
    });
  });
  it('rejects rounding, repeated spends, mixed case, other networks and extended keys', () => {
    expect(
      bitcoinHistory(wallet, [
        JSON.stringify([send]).replace('"fee":250', '"fee":250.000000000000001'),
      ]),
    ).toMatchObject({ error: 'balance' });
    expect(bitcoinHistory(wallet, [JSON.stringify([send, { ...send, txid: id(4) }])])).toEqual({
      error: 'conflict',
      page: 1,
      row: 2,
    });
    for (const address of ['', 'tb' + b.slice(2), 'B' + b.slice(1), 'xpub' + 'a'.repeat(100)])
      expect(bitcoinHistory(address, [])).toEqual({ error: 'addresses' });
  });
});

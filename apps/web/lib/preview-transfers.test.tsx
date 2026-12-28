import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { TransferResult } from '../app/import/transfer-check';
import { previewTransfers, type TransferInput } from './preview-transfers';
import { maxImportBytes } from './upload-limits';

const header = 'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,id';
const out = '2025-01-01T00:00:00Z,withdrawal,BTC,1,,,private-w';
const incoming = '2025-01-01T00:00:00Z,deposit,,,BTC,1,private-d';
function files(a = header + '\n' + out, b = header + '\n' + incoming): TransferInput {
  return {
    A: { file: new File([a], 'private.csv'), account: 'private-a', importerId: '' },
    B: { file: new File([b], 'private.csv'), account: 'private-b', importerId: '' },
  };
}
async function check(a: string, b: string) {
  const result = await previewTransfers(files(a, b));
  if (!result.ok) throw Error(JSON.stringify(result));
  return result;
}

it('matches both directions at the inclusive time and fee limits without exposing private values', async () => {
  const r = await check(
    [
      header + ',note',
      out + ',"private\ncomment"',
      '2025-01-04T00:00:00Z,deposit,,,ETH,7,private-e,',
    ].join('\n'),
    [
      header,
      '2025-01-01T08:30:00+09:00,deposit,,,BTC,0.98,private-btc',
      '2025-01-01T00:00:00Z,withdrawal,ETH,7,,,private-eth',
    ].join('\n'),
  );
  expect(r.groups.matched.count).toBe(2);
  expect(r.competition).toBeNull();
  const report = await r.report!.text();
  expect(report.split('\r\n').sort()).toEqual([
    '',
    'matched,A,2,B,2,true,true,',
    'matched,B,3,A,4,false,false,',
    'status,withdrawal_file,withdrawal_line,deposit_file,deposit_line,quantity_gap,deposit_earlier,unmatched_reason',
  ]);
  const ja = renderToStaticMarkup(<TransferResult lang="ja" result={r} />);
  const en = renderToStaticMarkup(<TransferResult lang="en" result={r} />);
  expect(ja).toContain('振替候補');
  expect(en).toContain('Deposit dated earlier');
  expect(ja + en + JSON.stringify(r)).not.toMatch(/private|BTC|ETH|2025|0\.98/);
});
it('uses the closest eligible pair once, preserving deposits with acquisition details', async () => {
  const r = await check(
    header + '\n' + out,
    [
      header + ',cost_basis,cost_basis_currency,acquired_at',
      incoming + ',3,USD,',
      incoming + '2,,,2024-01-01T00:00:00Z',
      incoming.replace('00:00:00', '00:05:00') + '3,,,',
      incoming.replace('00:00:00', '00:02:00') + '4,,,',
    ].join('\n'),
  );
  expect(r.groups.excluded.count).toBe(2);
  expect(r.groups.matched.examples[0]?.deposit?.line).toBe(5);
  expect(r.groups.deposit.examples).toEqual([
    { deposit: { side: 'B', line: 4 }, reason: 'paired_elsewhere' },
  ]);
  expect(await r.report!.text()).toContain('excluded,,,B,2,,');
  expect((await r.competition!.report.text()).split('\r\n').slice(1)).toEqual([
    'deposit,B,4,1,A,2,B,5',
    '',
  ]);
});
it.each([
  ['BTC,1', 'BTC,0.979999', 'received_less'],
  ['BTC,1', 'BTC,1.001', 'received_more'],
  ['BTC,1', 'ETH,1', 'no_counterpart'],
  ['2025-01-01T00:00:00', '2025-01-04T00:00:01', 'outside_window'],
  ['2025-01-01T00:00:00', '2024-12-31T23:29:59', 'outside_window'],
])('leaves %s replaced with %s unmatched', async (before, after, reason) => {
  const r = await check(header + '\n' + out, header + '\n' + incoming.replace(before, after));
  expect(r.groups.withdrawal.count).toBe(1);
  expect(r.groups.deposit.count).toBe(1);
  expect(r.groups.matched.count).toBe(0);
  expect(r.groups.withdrawal.examples[0]?.reason).toBe(reason);
  expect(r.groups.deposit.examples[0]?.reason).toBe(reason);
  expect((await r.report!.text()).split('\r\n').slice(1, -1)).toEqual([
    'withdrawal,A,2,,,,,' + reason,
    'deposit,,,B,2,,,' + reason,
  ]);
});
it('uses separate formats and counts repeated IDs once', async () => {
  const r = await check(
    [header, out, out].join('\n'),
    'txid,refid,time,type,subtype,asset,amount,fee\nL1,D1,2025-01-01 00:00:00,deposit,,XXBT,1,0',
  );
  expect(r.files.A.repeats).toBe(1);
  expect(r.files.B.name).toMatch(/Kraken/);
  expect(r.groups.matched.count).toBe(1);
  expect(r.groups.withdrawal.count).toBe(0);
});
it('limits examples but includes every eligible line in the download', async () => {
  const r = await check(
    [header, ...Array.from({ length: 8 }, (_, i) => out + i)].join('\n'),
    header + '\n' + incoming,
  );
  expect(r.groups.withdrawal.count).toBe(7);
  expect(r.competition?.examples).toHaveLength(5);
  expect(r.competition?.count).toBe(7);
  const rows = (await r.competition!.report.text()).split('\r\n');
  expect(rows).toHaveLength(9);
  expect(rows.at(-2)).toBe('withdrawal,A,9,1,A,2,B,2');
  expect(r.groups.withdrawal.examples).toHaveLength(5);
  expect(await r.report!.text()).toContain('withdrawal,A,9,,,,,paired_elsewhere');
  expect(renderToStaticMarkup(<TransferResult lang="en" result={r} />)).toContain(
    'Showing the first five',
  );
});
it('traces the earliest eligible counterpart to its actual pair in a separate private report', async () => {
  const r = await check(
    [header, out + '2', out + '1', out + '3', out + '1'].join('\n'),
    [header, incoming + '1', incoming.replace('00:00:00', '00:02:00') + '2'].join('\n'),
  );
  const report = await r.competition!.report.text();
  expect(report).toContain('withdrawal,A,4,2,A,3,B,2');
  expect(r.competition?.examples[0]).toEqual({
    kind: 'withdrawal',
    unmatched: { side: 'A', line: 4 },
    eligible: 2,
    withdrawal: { side: 'A', line: 3 },
    deposit: { side: 'B', line: 2 },
  });
  const en = renderToStaticMarkup(<TransferResult lang="en" result={r} />);
  const ja = renderToStaticMarkup(<TransferResult lang="ja" result={r} />);
  expect(en).toContain('Download competing lines');
  expect(ja).toContain('競合する行');
  expect(ja + en + report + JSON.stringify(r)).not.toMatch(/private|BTC|2025|00:02/);
});
it('does not report trades or explicit transfers and flags skipped rows safely', async () => {
  const r = await check(
    header + '\n2025-01-01T00:00:00Z,trade,ETH,1,BTC,3,private\nprivate-invalid,bad',
    header + ',to_account\n2025-01-01T00:00:00Z,transfer,BTC,1,,,private,private-other',
  );
  expect(r.report).toBeNull();
  expect(r.files.A.warnings).toBeGreaterThan(0);
  const html = renderToStaticMarkup(<TransferResult lang="en" result={r} />);
  expect(html).toContain('incomplete');
  expect(html).not.toContain('private');
});
it('rejects conflicting repeats, mixed accounts and overlapping restored IDs', async () => {
  const conflict = files([header, out, out, out.replace('BTC,1', 'BTC,2')].join('\n'));
  expect(await previewTransfers(conflict)).toEqual({ ok: false, side: 'A', problem: 'conflict' });
  const other = files(header + ',account\n' + out + ',private-b');
  expect(await previewTransfers(other)).toEqual({ ok: false, side: 'A', problem: 'wrongAccount' });
  const restore = (row: string, account: string) =>
    header +
    ',account,ledger_format\n' +
    row.replace(/private-.$/, 'canonical:private') +
    ',' +
    account +
    ',svdt-ledger-v1';
  expect(
    await previewTransfers(files(restore(out, 'private-a'), restore(incoming, 'private-b'))),
  ).toEqual({ ok: false, problem: 'sharedId' });
});
it('rejects the same export even with different line endings', async () => {
  expect(await previewTransfers(files(undefined, header + '\r\n' + out + '\r\n'))).toEqual({
    ok: false,
    problem: 'sameExport',
  });
});
it('validates both inputs before reading either file', async () => {
  const input = files();
  const read = vi.spyOn(input.A.file!, 'arrayBuffer');
  input.B.account = ' private-a ';
  expect(await previewTransfers(input)).toMatchObject({ problem: 'sameAccount' });
  input.B.account = 'bad account';
  expect(await previewTransfers(input)).toMatchObject({
    side: 'B',
    problem: { error: 'badAccount' },
  });
  input.B.account = 'ok';
  input.B.file = new File([new Uint8Array(maxImportBytes + 1)], 'large');
  expect(await previewTransfers(input)).toMatchObject({
    side: 'B',
    problem: { error: 'tooLarge' },
  });
  input.B.file = null;
  expect(await previewTransfers(input)).toMatchObject({ side: 'B', problem: { error: 'noFile' } });
  expect(read).not.toHaveBeenCalled();
});
it('returns only safe parser diagnostics for the correct side', async () => {
  const malformed = await previewTransfers(files(header + '\n"private"12'));
  expect(malformed).toEqual({
    ok: false,
    side: 'A',
    problem: { ok: false, error: 'invalidQuote', line: 2 },
  });
  const bad = await previewTransfers(files(undefined, header + '\n"private'));
  expect(bad).toMatchObject({ ok: false, side: 'B', problem: { error: 'unclosedQuote', line: 2 } });
  expect(JSON.stringify(bad)).not.toContain('private');
  const unknown = files('bad,private\n1,2');
  unknown.A.importerId = 'svdt.canonical.v1';
  expect(await previewTransfers(unknown)).toMatchObject({
    ok: false,
    side: 'A',
    problem: { error: 'unknownFormat', selected: { requiredColumns: ['timestamp', 'type'] } },
  });
});

it('distinguishes protected deposits from missing or eligible counterparts', async () => {
  const r = await check(
    header + '\n' + out,
    header + ',acquired_at\n' + incoming + ',2024-09-08T00:00:00Z',
  );
  expect(r.groups.withdrawal.examples[0]?.reason).toBe('protected_only');
  expect(r.groups.excluded.examples[0]).not.toHaveProperty('reason');
  expect(await r.report!.text()).toContain(
    'withdrawal,A,2,,,,,protected_only\r\nexcluded,,,B,2,,,\r\n',
  );
  const en = renderToStaticMarkup(<TransferResult lang="en" result={r} />);
  const ja = renderToStaticMarkup(<TransferResult lang="ja" result={r} />);
  expect(en).toContain('All deposits of this asset');
  expect(ja).toContain('すべて取得原価');
  expect(ja + en + JSON.stringify(r) + (await r.report!.text())).not.toMatch(
    /private|2024|BTC|2025/,
  );
});
it('explains both directions when amounts straddle the range', async () => {
  const r = await check(
    [header, out, incoming.replace('BTC,1', 'ETH,1')].join('\n'),
    [
      header,
      incoming.replace('BTC,1', 'BTC,0.6'),
      incoming.replace('BTC,1', 'BTC,1.1') + '2',
      out.replace('BTC,1', 'ETH,1.5'),
      out.replace('BTC,1', 'ETH,0.5') + '2',
    ].join('\n'),
  );
  expect(r.groups.withdrawal.examples[0]?.reason).toBe('quantity_range');
  expect(r.groups.deposit.examples[0]?.reason).toBe('quantity_range');
  expect(await r.report!.text()).toContain('deposit,,,A,3,,,quantity_range');
});

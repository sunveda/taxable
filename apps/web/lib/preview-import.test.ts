import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { countPreviewWarnings, tracePreviewRepeats } from '../app/import/preview-warning-lookup';
import { PreviewResult } from '../app/import/preview-check';
import { importCsv, readSourceRows } from '@svdt/importers';
import {
  locateImportIssues,
  previewImport,
  previewWarningGroups,
  type CsvPreview,
} from './preview-import';
import { maxImportBytes } from './upload-limits';

const csv = `timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,fee_asset,fee_quantity,value,value_currency,to_account,income_type,id
2025-01-02T10:00:00Z,trade,USD,1000,BTC,0.01,USD,5,,,,,private-t1
2025-01-04T10:00:00Z,income,,,ETH,0.1,,,300,USD,,staking,private-t1
2025-01-05T10:00:00Z,withdrawal,BTC,0.005,,,BTC,0.0001,,,,,private-t2
2025-01-06T10:00:00Z,bad-private-type,,,,,,,,,,,private-t3`;
const file = (text: string) => new File([text], 'private-statement.csv');
const check = (text: string, importerId = '') =>
  previewImport({ file: file(text), account: ' private-wallet ', importerId });
const render = (result: CsvPreview, lang: 'en' | 'ja') =>
  renderToStaticMarkup(createElement(PreviewResult, { result, lang }));

const compare = (current: string, earlierFile: File, importerId = '') =>
  previewImport({ file: file(current), earlierFile, account: 'private-wallet', importerId });

it('previews BitTrade exchange rows and rejects a brokerage override without asking to strip fees', async () => {
  const header =
    '処理時間,注文ステータス,通貨ペア,方向,約定量,約定価格,決済通貨,約定総額,基軸通貨,手数料,通貨単位,注文ID';
  const row =
    '2025/12/31 23:55:00,指値,BTC/JPY,売り,0.001,10000000,JPY,10000,BTC,10,JPY,private-order';
  const text = ['"intro\nline"', header, row].join('\r\n');
  const preview = await check(text);
  expect(preview).toMatchObject({ ok: true, verified: false, events: 1, stats: { imported: 1 } });
  expect(
    readSourceRows(new TextEncoder().encode(text), 'bittrade.exchange.csv.v1', 'line 4')?.rows,
  ).toEqual([{ line: 4, fields: row.split(',') }]);
  const forced = await check(text, 'bittrade.brokerage.csv.v1');
  expect(render(forced, 'en')).toContain('Keep any fee columns intact');
  expect(render(forced, 'ja')).toContain('手数料の列は削除しないでください');
  expect(render(forced, 'ja')).not.toContain('private-order');
});

it('compares the first candidate for each ID across two files without exposing values', async () => {
  const header = 'timestamp,type,received_asset,received_quantity,id,note';
  const item = '2025-01-01T00:00:00Z,deposit,ETH,1,private-';
  const previous = [
    header,
    item + 'a,"one\ntwo"',
    item + 'b,',
    item.replace(',1,', ',2,') + 'b,',
    item + 'c,',
    item.replace('deposit', 'ignore') + 'd,',
    item.replace('deposit', 'private-bad') + 'e,',
  ].join('\n');
  const current = [
    header,
    item.replace(',1,', ',1.000000000000000001,') + 'b,',
    item + 'b,',
    item + 'f,',
    item.replace(',1,', ',1.0,') + 'a,',
  ].join('\n');
  const result = await compare(current, file(previous));
  if (!result.ok || !result.comparison || 'error' in result.comparison)
    throw Error('missing comparison');
  expect(result.repeats).toBe(1);
  expect(result.comparison).toMatchObject({
    byField: [{ field: 'receivedQuantity', count: 1, examples: [{ current: 2, earlier: 4 }] }],
    earlierWarnings: 1,
    earlierRepeats: 1,
    earlierSkipped: 1,
    counts: { changed: 1, current_only: 1, unchanged: 1, earlier_only: 1 },
    examples: [{ current: 2, earlier: 4, fields: ['receivedQuantity'] }],
  });
  expect(result.comparison.conflicts).toMatchObject({
    count: 1,
    affected: { current: 0, earlier: 0, both: 1 },
  });
  expect(await result.comparison.conflicts?.file.text()).toContain('changed,both,2,3,4,5\r\n');
  expect(await result.comparison.earlierIssueFile?.text()).toBe(
    'issue,source_line,first_id_line\r\nunknown_type,8,\r\nrepeated_id,5,4\r\n',
  );
  const download = await result.comparison.file.text();
  expect(download).toBe(
    'comparison,current_line,earlier_line,changed_fields\r\nchanged,2,4,receivedQuantity\r\ncurrent_only,4,,\r\nunchanged,5,2,\r\nearlier_only,,6,\r\n',
  );
  expect(render(result, 'en')).toContain('Current line 2 · Earlier line 4');
  expect(render(result, 'ja')).toContain('今回の行 2 ・ 以前の行 4');
  expect(
    render(result, 'en') + render(result, 'ja') + JSON.stringify(result) + download,
  ).not.toMatch(/private|ETH|1\.000000000000000001/);
});

it('flags conflicting IDs once even for identical first candidates and IDs in just one file', async () => {
  const header = 'timestamp,type,received_asset,received_quantity,id';
  const row = (id: string, quantity = '1') =>
    '2025-01-01T00:00:00Z,deposit,ETH,' + quantity + ',private-' + id;
  const result = await compare(
    [
      header,
      row('a'),
      row('a'),
      row('a', '2'),
      row('a', '3'),
      row('b'),
      row('b', '2'),
      row('d'),
    ].join('\n'),
    file([header, row('c'), row('c', '2'), row('a'), row('d'), row('d', '1.0')].join('\n')),
  );
  if (!result.ok || !result.comparison || 'error' in result.comparison)
    throw Error('missing comparison');
  expect(result.comparison.counts).toEqual({
    unchanged: 2,
    changed: 0,
    current_only: 1,
    earlier_only: 1,
  });
  const { conflicts, earlierIssueFile } = result.comparison;
  expect(conflicts).toMatchObject({ count: 3, affected: { current: 2, earlier: 1, both: 0 } });
  expect(await conflicts?.file.text()).toBe(
    'comparison,affected_file,current_line,current_conflict_line,earlier_line,earlier_conflict_line\r\nunchanged,current,2,4,4,\r\ncurrent_only,current,6,7,,\r\nearlier_only,earlier,,,2,3\r\n',
  );
  expect(await earlierIssueFile?.text()).toBe(
    'issue,source_line,first_id_line\r\nrepeated_id,3,2\r\nrepeated_id,6,5\r\n',
  );
  expect(render(result, 'en')).toContain('3 IDs have conflicting repeats');
  expect(render(result, 'ja')).toContain('同じファイル内で内容が異なる重複IDは3件');
  expect(JSON.stringify(result) + render(result, 'en')).not.toMatch(/private|ETH/);
});

it('locates one-sided IDs against the other first candidates using offsets and inclusive bounds', async () => {
  const header = 'timestamp,type,received_asset,received_quantity,id';
  const row = (id: string, time: string) => '2025-01-01T' + time + ',deposit,ETH,1,private-' + id;
  const shared = row('shared', '11:00:00Z');
  const current = [
    header,
    shared,
    row('after', '11:00:00.001Z'),
    row('before', '09:59:59.999Z'),
    row('edge', '19:00:00+09:00'),
    row('after', '23:00:00Z'),
  ];
  const earlier = [
    header,
    row('start', '10:00:00Z'),
    shared,
    row('other', '10:30:00Z'),
    row('start', '00:00:00Z'),
  ];
  const result = await compare(current.join('\n'), file(earlier.join('\n')));
  if (!result.ok || !result.comparison || 'error' in result.comparison)
    throw Error('missing comparison');
  expect(result.comparison.timing?.counts).toEqual({
    current_only: { before: 1, within: 1, after: 1, unknown: 0 },
    earlier_only: { before: 0, within: 2, after: 0, unknown: 0 },
  });
  const download = await result.comparison.timing?.file.text();
  expect(download).toBe(
    'comparison,source_line,relative_to_other_file\r\ncurrent_only,3,after\r\ncurrent_only,4,before\r\ncurrent_only,5,within\r\nearlier_only,2,within\r\nearlier_only,4,within\r\n',
  );
  expect(render(result, 'en')).toContain('Within range (2)');
  expect(render(result, 'ja')).toContain('範囲より後 (1)');
  expect(JSON.stringify(result) + render(result, 'en') + download).not.toMatch(
    /private-|2025-01-01|09:59|ETH/,
  );
});

it('marks unavailable ranges and distinguishes a single instant from an empty comparison', async () => {
  const header = 'timestamp,type,received_asset,received_quantity,id';
  const row = '2025-01-01T00:00:00Z,deposit,ETH,1,private-';
  const a = header + '\n' + row + 'a';
  const invalid = header + '\n' + row.replace('deposit', 'bad-type') + 'ignored';
  for (const [now, prior, side] of [
    [a, invalid, 'current_only'],
    [invalid, a, 'earlier_only'],
  ] as const) {
    const result = await compare(now, file(prior));
    if (!result.ok || !result.comparison || 'error' in result.comparison)
      throw Error('missing comparison');
    expect(await result.comparison.timing?.file.text()).toBe(
      'comparison,source_line,relative_to_other_file\r\n' + side + ',2,unknown\r\n',
    );
    expect(render(result, 'en')).toContain('Unavailable (1)');
  }
  const sameTime = await compare(a, file(header + '\n' + row + 'b'));
  expect(sameTime).toMatchObject({
    comparison: {
      timing: { counts: { current_only: { within: 1 }, earlier_only: { within: 1 } } },
    },
  });
  const same = await compare(a, file(a));
  expect(same).toMatchObject({ comparison: { timing: null } });
  expect(render(same, 'en')).not.toContain('Download line numbers and timing');
});

it('offers the earlier issue file for identical repeats without a conflict warning', async () => {
  const item = '2025-01-01T00:00:00Z,deposit,ETH,1,private-a';
  const header = 'timestamp,type,received_asset,received_quantity,id';
  const single = [header, item].join('\n');
  const result = await compare(single, file([header, item, item].join('\n')));
  expect(result).toMatchObject({
    ok: true,
    comparison: { conflicts: null, earlierIssueFile: expect.any(Blob) },
  });
  expect(render(result, 'en')).not.toContain('Download comparison conflicts');
  expect(await compare(single, file(single))).toMatchObject({
    ok: true,
    comparison: { conflicts: null, earlierIssueFile: null },
  });
});

it('groups one-sided canonical rows with the same details and different IDs without guessing pairs', async () => {
  const header = 'timestamp,type,received_asset,received_quantity,id,account,note';
  const item = '2025-01-01T00:00:00Z,deposit,ETH,1,';
  const current = [
    header,
    item + 'private-a,private-wallet,"a\nb"',
    item.replace(',1,', ',1.000,') + ',private-wallet,',
    item + 'shared,private-wallet,',
    item + 'different,other-wallet,',
  ].join('\n');
  const earlier = [
    header,
    item + 'old-a,private-wallet,',
    item + 'old-b,private-wallet,',
    item + 'shared,private-wallet,',
    item.replace(',1,', ',1.000000000000000001,') + 'old-c,other-wallet,',
  ].join('\n');
  const result = await compare(current, file(earlier));
  if (!result.ok || !result.comparison || 'error' in result.comparison)
    throw Error('missing comparison');
  expect(result.comparison.counts).toEqual({
    unchanged: 1,
    changed: 0,
    earlier_only: 3,
    current_only: 3,
  });
  const matches = result.comparison.differentIds;
  expect(matches?.examples).toEqual([{ current: 2, earlier: 2, currentCount: 2, earlierCount: 2 }]);
  expect(await matches?.file.text()).toBe(
    'group,file,source_line,id_source\r\n1,current,2,supplied\r\n1,current,4,generated\r\n1,earlier,2,supplied\r\n1,earlier,3,supplied\r\n',
  );
  expect(render(result, 'en')).toContain('Current line 2 (2 rows) · Earlier line 2 (2 rows)');
  expect(render(result, 'ja')).toContain('IDが異なり内容が一致する取引（1組）');
  expect(JSON.stringify(result) + render(result, 'en')).not.toMatch(
    /private|other-wallet|ETH|old-b/,
  );
});

it('compares withdrawals as whole rows and excludes repeated, shared and restored IDs', async () => {
  const header =
    'timestamp,type,sent_asset,sent_quantity,fee_asset,fee_quantity,id,account,ledger_format';
  const row = '2025-01-01T00:00:00Z,withdrawal,BTC,1,BTC,0.001,';
  const current = [header, row + 'private-new,w,'].join('\n');
  const prior = row + 'private-old,w,';
  for (const ignored of [
    prior.replace('0.001', '0.001000000000000001'),
    prior.replace('BTC,0.001,', ',,'),
    prior.replace(',w,', ',wallet,'),
    prior + '\n' + prior,
    prior.replace('private-old', 'private-new'),
    prior + 'svdt-ledger-v1',
    prior + '\n' + row + 'private-old:fee,w,',
  ]) {
    const result = await compare(current, file(header + '\n' + ignored));
    if (!result.ok || !result.comparison || 'error' in result.comparison)
      throw Error('missing comparison');
    expect(result.comparison.differentIds).toBeUndefined();
  }
  const matching = await compare(current, file(header + '\n' + row + ',w,'));
  if (!matching.ok || !matching.comparison || 'error' in matching.comparison)
    throw Error('missing comparison');
  expect(matching.comparison.counts).toEqual({
    unchanged: 0,
    changed: 0,
    current_only: 2,
    earlier_only: 2,
  });
  expect(await matching.comparison.differentIds?.file.text()).toBe(
    'group,file,source_line,id_source\r\n1,current,2,supplied\r\n1,earlier,2,generated\r\n',
  );
});

it('exports all groups in current row order and bounds the example list for changed generated IDs', async () => {
  const header = 'timestamp,type,received_asset,received_quantity,id';
  const list = Array.from({ length: 7 }, (_, i) => '2025-01-01T00:00:00Z,deposit,ETH,' + (i + 1));
  const result = await compare(
    [header, ...list.map((row) => row + ',')].join('\n'),
    file([header, ...list.reverse().map((row) => row + '.00,')].join('\n')),
  );
  if (!result.ok || !result.comparison || 'error' in result.comparison)
    throw Error('missing comparison');
  const matches = result.comparison.differentIds;
  expect(matches?.count).toBe(7);
  expect(matches?.examples).toHaveLength(5);
  expect((await matches?.file.text())?.split('\r\n').slice(-3)).toEqual([
    '7,current,8,generated',
    '7,earlier,2,generated',
    '',
  ]);
});

it('compares a removed withdrawal fee separately and treats row moves as unchanged', async () => {
  const item = '2025-01-01T00:00:00Z,withdrawal,BTC,1,BTC,0.001,private-a';
  const header = 'timestamp,type,sent_asset,sent_quantity,fee_asset,fee_quantity,id';
  const result = await compare(
    [header, '', item.replace('BTC,0.001,', ',,')].join('\n'),
    file([header, item].join('\n')),
    'svdt.canonical.v1',
  );
  expect(result).toMatchObject({
    ok: true,
    comparison: {
      byField: [],
      counts: { unchanged: 1, earlier_only: 1, current_only: 0, changed: 0 },
      feeChanges: {
        counts: { added: 0, removed: 1, changed: 0 },
        examples: [{ change: 'removed', current: 3, earlier: 2 }],
      },
    },
  });
});

it('reports every verified withdrawal fee change by both source lines without disclosing values', async () => {
  const header = 'timestamp,type,sent_asset,sent_quantity,fee_asset,fee_quantity,id';
  const item = (i: number, fee: string) =>
    '2025-01-02T00:00:00Z,withdrawal,BTC,1,' + fee + ',private-' + i;
  const entries = Array.from({ length: 8 }, (_, i) => item(i, 'BTC,0.0003'));
  const current = entries.map((_, i) => item(i, 'BTC,0.000300000000000001'));
  entries[0] = item(0, ',');
  current[1] = item(1, 'BTC,0');
  current[2] = item(2, 'ETH,0.0003');
  current[6] = item(6, 'BTC,0.0003000');
  current[7] = entries[7]!.replace('01-02', '01-03');
  const result = await compare(
    [header, ...current].join('\n'),
    file([header, ...entries.reverse()].join('\n')),
  );
  if (!result.ok || !result.comparison || 'error' in result.comparison)
    throw Error('missing comparison');
  const { feeChanges } = result.comparison;
  expect(feeChanges?.counts).toEqual({ added: 1, removed: 1, changed: 4 });
  expect(feeChanges?.examples).toHaveLength(5);
  expect(await feeChanges?.file.text()).toEqual(
    'fee_change,current_line,earlier_line\r\nadded,2,9\r\nremoved,3,8\r\nchanged,4,7\r\nchanged,5,6\r\nchanged,6,5\r\nchanged,7,4\r\n',
  );
  expect(render(result, 'en')).toContain('Removed · Current line 3 · Earlier line 8');
  expect(render(result, 'ja')).toContain('出庫手数料の変更');
  expect(render(result, 'ja') + render(result, 'en') + JSON.stringify(feeChanges)).not.toMatch(
    /private-|BTC|ETH|0\.0003/,
  );
});

it('never infers a withdrawal fee change from a suffix, restore, conflicting row or missing parent', async () => {
  const header = 'timestamp,type,sent_asset,sent_quantity,fee_asset,fee_quantity,id,ledger_format';
  const parent = '2025-01-01T00:00:00Z,withdrawal,BTC,1,,,private-a,';
  const fee = '2025-01-01T00:00:00Z,fee,,,BTC,0.001,private-a:fee,';
  const included = parent.replace('1,,,', '1,BTC,0.004,');
  for (const [a, b] of [
    [parent + '\n' + fee, included],
    [parent, included + '\n' + fee],
    [parent + '\n' + parent, included],
    [parent, included + '\n' + parent],
    [parent + 'svdt-ledger-v1', included],
    [parent, included + 'svdt-ledger-v1'],
    [parent.replace('private-a', 'private-other'), included],
    [parent, fee],
    [parent.replace('private-a', ''), included.replace('private-a', '')],
    [included, included],
  ] as const) {
    for (const [now, prior] of [
      [a, b],
      [b, a],
    ] as const) {
      const result = await compare(header + '\n' + now, file(header + '\n' + prior));
      if (!result.ok || !result.comparison || 'error' in result.comparison)
        throw Error('missing comparison');
      expect(result.comparison.feeChanges).toBeUndefined();
      expect(render(result, 'en')).not.toContain('Withdrawal fee changes');
    }
  }
});

it('indexes each changed field across all pairs without exporting private IDs or values', async () => {
  const header = 'timestamp,type,received_asset,received_quantity,id';
  const entries = Array.from(
    { length: 7 },
    (_, index) => '2025-01-01T00:00:00Z,deposit,ETH,1,private-' + index,
  );
  const current = entries.map((row) => row.replace(',1,', ',2,'));
  current[6] = current[6]!.replace('ETH', 'BTC');
  const result = await compare(
    [header, ...current].join('\n'),
    file([header, ...entries.reverse()].join('\n')),
  );
  if (!result.ok || !result.comparison || 'error' in result.comparison)
    throw Error('missing comparison');
  const { byField, counts, examples } = result.comparison;
  expect(counts.changed).toBe(7);
  expect(examples.every((pair) => !pair.fields.includes('receivedAsset'))).toBe(true);
  expect(byField).toHaveLength(2);
  expect(byField[0]).toMatchObject({ field: 'receivedQuantity', count: 7 });
  expect(byField[0]!.examples).toHaveLength(5);
  expect(await byField[0]!.file.text()).toBe(
    'changed_field,current_line,earlier_line\r\n' +
      entries.map((_, i) => 'receivedQuantity,' + (i + 2) + ',' + (8 - i) + '\r\n').join(''),
  );
  expect(byField[1]).toMatchObject({
    field: 'receivedAsset',
    count: 1,
    examples: [{ current: 8, earlier: 2 }],
  });
  expect(await byField[1]!.file.text()).toBe(
    'changed_field,current_line,earlier_line\r\nreceivedAsset,8,2\r\n',
  );
  expect(render(result, 'en')).toContain('Current line 8 · Earlier line 2');
  expect(render(result, 'ja')).toContain('今回の行 8 ・ 以前の行 2');
  expect(render(result, 'en') + render(result, 'ja') + JSON.stringify(byField)).not.toMatch(
    /private-|ETH|BTC/,
  );
});

it('bounds changed examples and includes every change in the download', async () => {
  const sample = (quantity: string) =>
    [
      'timestamp,type,received_asset,received_quantity,id',
      ...Array.from(
        { length: 7 },
        (_, i) => '2025-01-01T00:00:00Z,deposit,ETH,' + quantity + ',private-' + i,
      ),
    ].join('\n');
  const result = await compare(sample('2'), file(sample('1')));
  if (!result.ok || !result.comparison || 'error' in result.comparison)
    throw Error('missing comparison');
  expect(result.comparison.counts.changed).toBe(7);
  expect(result.comparison.examples).toHaveLength(5);
  expect((await result.comparison.file.text()).trimEnd().split('\r\n')).toHaveLength(8);
});

it('keeps the main preview available if the earlier file cannot be compared', async () => {
  const large = file('x'.repeat(maxImportBytes + 1));
  const read = vi.spyOn(large, 'arrayBuffer');
  const cases = [
    [large, 'tooLarge'],
    [file(''), 'empty'],
    [file('private-header'), 'unknownFormat'],
    [file('timestamp,type\n"private'), 'unclosedQuote'],
    [
      file(
        '取引日時,取引種別,増加通貨名,増加数量,減少通貨名,減少数量\n2025/01/01 12:00:00,受取,BTC,1,,',
      ),
      'format',
    ],
  ] as const;
  for (const [earlier, error] of cases) {
    const result = await compare(csv, earlier);
    expect(result).toMatchObject({ ok: true, events: 4, comparison: { error } });
    expect(render(result, 'en')).toContain('Comparison unavailable');
    expect(render(result, 'ja')).toContain('比較できません');
    expect(render(result, 'en')).not.toContain('private');
  }
  expect(read).not.toHaveBeenCalled();
});

it('locates errors in the earlier file without copying a private column or breaking the main preview', async () => {
  for (const [contents, line, error] of [
    ['private-label\ntimestamp,type,id,id', 2, 'duplicateColumn'],
    [csv + '\n"private-value', 6, 'unclosedQuote'],
    [csv + '\n"private-value"9', 6, 'invalidQuote'],
  ] as const) {
    const result = await compare(csv, file(contents));
    expect(result).toMatchObject({ ok: true, events: 4, comparison: { line, error } });
    expect(render(result, 'en')).toContain('Earlier CSV · Line ' + line);
    expect(render(result, 'ja')).toContain('以前のCSVの' + line + '行目');
    expect(JSON.stringify(result)).not.toContain('private');
    expect(render(result, 'en')).not.toContain('Download CSV comparison');
  }
  const broken = file('private');
  vi.spyOn(broken, 'arrayBuffer').mockRejectedValueOnce(new Error('private-read-failure'));
  const unavailable = await compare(csv, broken);
  expect(unavailable).toMatchObject({ ok: true, comparison: { error: 'unreadable' } });
  expect(render(unavailable, 'en')).not.toContain('private');
});

it('uses only known format metadata to explain failed earlier header checks', async () => {
  const expected = 'svdt canonical CSV (v1)';
  const header = '取引日時,取引種別,増加通貨名,増加数量,減少通貨名,減少数量';
  const industry = await compare(csv, file(header + '\n2025/01/01 12:00:00,受取,BTC,1,,'));
  expect(industry).toMatchObject({
    ok: true,
    comparison: { error: 'format', expected, detected: expect.any(String) },
  });
  expect(render(industry, 'en')).toContain('The earlier CSV uses');
  const ambiguous = await compare(
    csv,
    file(
      header +
        ',通貨1,通貨1数量,通貨2,通貨2数量,timestamp,type,private-heading\n2025/01/01 12:00:00,受取,BTC,1,,,ETH,2,,,2025-01-01T00:00:00Z,deposit,',
    ),
  );
  expect(ambiguous).toMatchObject({
    ok: true,
    comparison: {
      error: 'ambiguousFormat',
      matches: [expect.any(String), expect.any(String)],
      expected,
    },
  });
  expect(render(ambiguous, 'ja')).toContain('複数の形式');
  expect(JSON.stringify(ambiguous)).not.toContain('private');
  for (const format of ['', 'svdt.canonical.v1']) {
    const unknown = await compare(csv, file('private-heading'), format);
    expect(unknown).toMatchObject({
      ok: true,
      comparison: { error: 'unknownFormat', expected, requiredColumns: ['timestamp', 'type'] },
    });
    expect(render(unknown, 'en')).toContain('timestamp, type');
    expect(render(unknown, 'ja')).not.toContain('private');
  }
});

it('flags repeated content without IDs separately from repeated IDs and exports only positions', async () => {
  const item = '2025-01-01T00:00:00Z,deposit,ETH,0.00001,"private\naccount"';
  const result = await check(
    [
      'timestamp,type,received_asset,received_quantity,account',
      item,
      '',
      ...Array(6).fill(item),
    ].join('\n'),
  );
  if (!result.ok || !result.generatedIds) throw Error('missing generated ID report');
  expect(result.repeats).toBe(0);
  expect(result.events).toBe(7);
  expect(result.generatedIds).toMatchObject({ count: 7, repeated: 6 });
  expect(result.generatedIds.examples).toHaveLength(5);
  expect(await result.generatedIds.file.text()).toBe(
    'source_line,first_matching_line\r\n2,\r\n5,2\r\n7,2\r\n9,2\r\n11,2\r\n13,2\r\n15,2\r\n',
  );
  expect(render(result, 'en')).toContain('7 rows use generated IDs');
  expect(render(result, 'ja')).toContain('IDが自動生成される行は7件');
  expect(render(result, 'en')).not.toMatch(/private|ETH|0\.00001/);
  expect(JSON.stringify(result)).not.toContain('private');
});

it('compares whole withdrawals to identified rows in either order, including fees and exact quantities', async () => {
  const item = '2025-01-01T00:00:00Z,withdrawal,BTC,1,BTC,0.000000000000000001,';
  const result = await check(
    [
      'timestamp,type,sent_asset,sent_quantity,fee_asset,fee_quantity,id',
      item,
      item.replace('0001,', '0002,') + 'different-fee',
      item.replace(',1,', ',1.000,') + 'private-withdrawal',
      item,
      item + 'another-id',
      item.replace('0001,', '0003,'),
      item.replace('BTC,1,BTC,0.000000000000000001,', 'BTC,1,,,'),
      item.replace('BTC,1,BTC,0.000000000000000001,', 'BTC,1,,,') + 'private-no-fee',
    ].join('\n'),
  );
  if (!result.ok || !result.generatedIds?.identified) throw Error('expected overlap');
  const { identified } = result.generatedIds;
  expect(identified.count).toBe(3);
  expect(await identified.file.text()).toBe(
    'generated_id_line,first_supplied_id_line\r\n2,4\r\n5,4\r\n8,9\r\n',
  );
  expect(result.repeats).toBe(0);
  expect(result.generatedIds.repeated).toBe(1);
  expect(render(result, 'en')).toContain('3 rows match transactions with supplied IDs');
  expect(render(result, 'ja')).toContain('入力済みのIDがある取引と一致する行は3件');
  expect(JSON.stringify(result)).not.toMatch(/private|different-fee|BTC/);
});

it('separates equivalent parsed withdrawals from identical cells and ID matches', async () => {
  const item = '2025-01-01T00:00:00Z,withdrawal,BTC,1,BTC,0.000000000000000001,private-wallet,';
  const variant = item.replace(',1,', ',1.00,');
  const result = await check(
    [
      'timestamp,type,sent_asset,sent_quantity,fee_asset,fee_quantity,account,id',
      item,
      item.replace('0001,', '0002,'),
      item.replace('private-wallet', 'another-wallet'),
      variant,
      variant,
      item + 'private-id',
      item.replace(',1,', ',1.00000000000000000001,'),
      item.replace('BTC,0.000000000000000001,', ',,'),
    ].join('\n'),
  );
  if (!result.ok || !result.generatedIds?.normalized) throw Error('expected normalized matches');
  const { normalized, identified, examples } = result.generatedIds;
  expect(normalized.examples).toEqual([{ line: 5, firstLine: 2 }]);
  expect(await normalized.file.text()).toBe('source_line,first_equivalent_line\r\n5,2\r\n');
  expect(examples).toEqual([{ line: 6, firstLine: 5 }]);
  expect(identified?.count).toBe(3);
  expect(result.events).toBe(15);
  expect(result.repeats).toBe(0);
  expect(render(result, 'en')).toContain('1 row has different cells');
  expect(render(result, 'ja')).toContain('セルの内容は異なりますが、取引内容が一致する行は1件');
  expect(JSON.stringify(result) + render(result, 'en')).not.toMatch(/private|another-wallet|BTC/);
});

it('shows only five equivalent pairs but exports every pair even without supplied IDs', async () => {
  const result = await check(
    [
      'timestamp,type,received_asset,received_quantity',
      ...Array.from(
        { length: 7 },
        (_, i) => '2025-01-01T00:00:00Z,deposit,ETH,1.' + '0'.repeat(i + 1),
      ),
    ].join('\n'),
  );
  if (!result.ok || !result.generatedIds?.normalized) throw Error('expected normalized matches');
  const { normalized, identified, repeated } = result.generatedIds;
  expect(normalized.count).toBe(6);
  expect(normalized.examples).toHaveLength(5);
  expect(await normalized.file.text()).toBe(
    'source_line,first_equivalent_line\r\n3,2\r\n4,2\r\n5,2\r\n6,2\r\n7,2\r\n8,2\r\n',
  );
  expect(identified).toBeUndefined();
  expect(repeated).toBe(0);
});

it('distinguishes withdrawals that differ only by an attached fee without exposing values', async () => {
  const header = 'timestamp,type,id,sent_asset,sent_quantity,fee_asset,fee_quantity';
  const parent = '2026-01-01T00:00:00Z,withdrawal,private-out,ETH,1,';
  const without = parent + ',',
    withFee = parent + 'BTC,0.031';
  const result = await check([header, without, withFee].join('\n'));
  expect(result).toMatchObject({
    repeats: 1,
    conflicts: 1,
    skippedPairs: 1,
    differences: [{ field: 'fee', count: 1 }],
  });
  expect(render(result, 'en')).toContain('1 withdrawal row has a repeated ID');
  expect(render(result, 'ja')).toContain('まとめて取り込まれません');
  expect(JSON.stringify(result)).not.toMatch(/private-out|0\.031|BTC/);
  const reversed = await check([header, withFee, without].join('\n'));
  expect(reversed).toMatchObject({ conflicts: 1, differences: [{ field: 'fee' }] });
  expect(reversed).not.toHaveProperty('skippedPairs');
  const standalone = '2026-01-01T00:00:00Z,fee,private-out:fee,,,BTC,0.04';
  const blocked = await check([header, standalone, withFee].join('\n'));
  expect(blocked).toMatchObject({ repeats: 1, skippedPairs: 1 });
  expect(await check([header, without, standalone].join('\n'))).not.toHaveProperty('skippedPairs');
});

it('traces each skipped withdrawal row once, including two independently reserved IDs', async () => {
  const csv = [
    'timestamp,type,id,sent_asset,sent_quantity,fee_asset,fee_quantity',
    '2026-01-01T00:00:00Z,withdrawal,private-out,ETH,1,,',
    '2026-01-01T00:00:00Z,fee,private-out:fee,,,BTC,0.031',
    ...Array(6).fill('2026-01-01T00:00:00Z,withdrawal,private-out,ETH,1,BTC,0.031'),
  ].join('\n');
  const result = await check(csv);
  if (!result.ok || !result.pairConflicts) throw Error('expected a local pair report');
  expect(result.repeats).toBe(12);
  expect(result.skippedPairs).toBe(6);
  expect(result.pairConflicts.examples).toHaveLength(5);
  expect(await result.pairConflicts.file.text()).toBe(
    'source_line,repeated_member,first_withdrawal_id_line,first_fee_id_line\r\n' +
      '4,both,2,3\r\n5,both,2,3\r\n6,both,2,3\r\n7,both,2,3\r\n8,both,2,3\r\n9,both,2,3\r\n',
  );
  const html = render(result, 'en');
  expect(html).toContain('Line 4');
  expect(html).toContain('Withdrawal ID first used on line 2');
  expect(html).toContain('Fee ID first used on line 3');
  expect(html).toContain('Download skipped withdrawal lines');
  expect(render(result, 'ja')).toContain('手数料IDの初出は3行目');
  expect(JSON.stringify(result) + html).not.toMatch(/private-out|0\.031|BTC/);
});

it('keeps a skipped first use when only the other member of a later pair repeats', async () => {
  const header = 'timestamp,type,id,sent_asset,sent_quantity,fee_asset,fee_quantity';
  const row = '2026-01-01T00:00:00Z,withdrawal,private-out,ETH,1,';
  const paired = row + 'BTC,0.01';
  const standalone = '2026-01-01T00:00:00Z,fee,private-out:fee,,,BTC,0.031';
  for (const [first, expected] of [
    [row + ',', 'withdrawal,2,'],
    [standalone, 'fee,,2'],
  ] as const) {
    const result = await check([header, first, paired, paired].join('\n'));
    if (!result.ok || !result.pairConflicts) throw Error('missing preview');
    expect(await result.pairConflicts.file.text()).toBe(
      'source_line,repeated_member,first_withdrawal_id_line,first_fee_id_line\r\n3,' +
        expected +
        '\r\n' +
        (first === standalone ? '4,both,3,2\r\n' : '4,both,2,3\r\n'),
    );
  }
  expect(await check([header, paired, row + ','].join('\n'))).not.toHaveProperty('pairConflicts');
});

it('counts source rows separately from generated fees and repeated event IDs', async () => {
  const result = await check(csv);
  expect(result).toEqual({
    ok: true,
    name: 'svdt canonical CSV (v1)',
    verified: true,
    encoding: 'utf-8',
    stats: { rows: 4, imported: 3, skipped: 0 },
    events: 4,
    repeats: 1,
    repeatExamples: [],
    conflicts: 1,
    differences: expect.any(Array),
    conflictExamples: [{ line: 3, firstLine: 2 }],
    conflictFile: expect.any(Blob),
    repeatDetails: expect.any(Blob),
    issueFile: expect.any(Blob),
    warnings: [{ code: 'unknown_type', count: 1, examples: [5], file: expect.any(Blob) }],
  });
  expect(JSON.stringify(result)).not.toContain('private-');
  expect(render(result, 'ja')).toContain('5行目');
  expect(render(result, 'en')).toContain('1 candidate transaction repeats');
  expect(render(result, 'en')).toContain('Repeat on line 3 · First on line 2');
  expect(render(result, 'ja')).toContain('重複行 3 ・ 最初の行 2');
  if (!result.ok) throw Error('expected preview');
  expect(await result.issueFile?.text()).toBe(
    'issue,source_line,first_id_line\r\nunknown_type,5,\r\nrepeated_id,3,2\r\n',
  );
  expect(await check(csv, 'svdt.canonical.v1')).toEqual(result);
});

it('offers a localized, private CSV per warning type without including repeated IDs', async () => {
  const result = await check(csv);
  if (!result.ok) throw Error('expected preview');
  expect(await result.warnings[0]!.file.text()).toBe('issue,source_line\r\nunknown_type,5\r\n');
  expect(render(result, 'en')).toContain('Download lines for “Unknown transaction type” (CSV)');
  expect(render(result, 'ja')).toContain('「不明な取引種別」の全件をダウンロード（CSV）');
});

it('keeps separate warnings on one line and places file warnings last without leaking context', async () => {
  const privateDetails = { message: '=private-message', previousEventIds: ['private-id'] };
  const groups = previewWarningGroups([
    { ...privateDetails, code: 'assumption', line: null },
    { ...privateDetails, code: 'invalid_timestamp', line: 3 },
    { ...privateDetails, code: 'assumption', line: 7 },
    { ...privateDetails, code: 'assumption', line: 3 },
    { ...privateDetails, code: 'assumption', line: 3 },
  ]);
  const signal = new AbortController().signal;
  expect(await countPreviewWarnings(groups, 3, signal)).toEqual([
    { code: 'assumption', count: 2 },
    { code: 'invalid_timestamp', count: 1 },
  ]);
  expect(await countPreviewWarnings(groups, null, signal)).toEqual([
    { code: 'assumption', count: 1 },
  ]);
  expect(await countPreviewWarnings(groups, 4, signal)).toEqual([]);
  expect(groups.map((g) => [g.code, g.count])).toEqual([
    ['assumption', 4],
    ['invalid_timestamp', 1],
  ]);
  expect(JSON.stringify(groups)).not.toContain('private-');
  expect(await Promise.all(groups.map((g) => g.file.text()))).toEqual([
    'issue,source_line\r\nassumption,3\r\nassumption,3\r\nassumption,7\r\nassumption,\r\n',
    'issue,source_line\r\ninvalid_timestamp,3\r\n',
  ]);
});

it('shows up to five unit conflict lines and exports all pairs without source values', async () => {
  const header = 'timestamp,type,sent_asset,sent_quantity,value,value_currency,id';
  const row = '2026-01-02T00:00:00Z,withdrawal,BTC,12345 ETH,43210 USD,JPY,private-';
  const result = await check(
    [
      header,
      ...Array.from({ length: 6 }, (_, i) => row + i),
      row.replace('12345 ETH', 'bad').replace('43210 USD', '0') + 'x',
    ].join('\n'),
  );
  if (!result.ok || !result.unitConflicts) throw new Error('missing conflict summary');
  expect(result.warnings).toMatchObject([{ code: 'invalid_number', count: 7 }]);
  expect(result.unitConflicts.count).toBe(6);
  expect(result.unitConflicts.examples.map((e) => e.line)).toEqual([2, 3, 4, 5, 6]);
  const list = await result.unitConflicts.file.text();
  expect(list).toBe(
    [
      'source_line,amount_column,unit_column',
      ...[2, 3, 4, 5, 6, 7].flatMap((line) => [
        line + ',sent_quantity,sent_asset',
        line + ',value,value_currency',
      ]),
      '',
    ].join('\r\n'),
  );
  const en = render(result, 'en'),
    ja = render(result, 'ja');
  expect(en).toContain('Conflicting units on 6 lines');
  expect(en).toContain('Download all conflicting unit pairs');
  expect(ja).toContain('単位が一致しない行が6件あります');
  expect(ja).toContain('sent_quantity');
  expect(JSON.stringify(result) + en + ja + list).not.toMatch(/private-|BTC|ETH|12345|43210/);
  const clean = await check(
    header + '\n' + row.replace('12345 ETH', '12345 XBT').replace('43210 USD', '43210 JPY'),
  );
  expect(clean).toMatchObject({ ok: true, warnings: [] });
  expect(clean).not.toHaveProperty('unitConflicts');
  expect(render(clean, 'en')).not.toContain('Download all conflicting unit pairs');
});

it('caps examples while counting every warning with physical line numbers', async () => {
  const rows = csv.split('\n');
  const result = await check([rows[0], '', ...Array(9).fill(rows[4])].join('\r\n'));
  expect(result).toMatchObject({
    ok: true,
    events: 0,
    warnings: [{ code: 'unknown_type', count: 9, examples: [3, 4, 5, 6, 7] }],
  });
  expect(JSON.stringify(result)).not.toContain('private-');
  if (!result.ok) throw Error('expected preview');
  expect(await countPreviewWarnings(result.warnings, 11, new AbortController().signal)).toEqual([
    { code: 'unknown_type', count: 1 },
  ]);
  expect(render(result, 'en')).toContain('Find warnings by line');
  expect(render(result, 'ja')).toContain('行番号で注意事項を検索');
  const lines = (await result.issueFile?.text())?.trimEnd().split('\r\n');
  expect(lines).toHaveLength(10);
  expect(lines?.at(-1)).toBe('unknown_type,11,');
  expect((await result.warnings[0]!.file.text()).trimEnd().split('\r\n')).toEqual([
    'issue,source_line',
    ...Array.from({ length: 9 }, (_, i) => `unknown_type,${i + 3}`),
  ]);
});

it('points every repeat back to the original candidate across a multiline CSV record', async () => {
  const [header, trade] = csv.split('\n');
  const row = trade!.replace('private-t1', '"=private-\nsecret"');
  const result = await check([header, ...Array(8).fill(row)].join('\r\n'));
  if (!result.ok) throw Error('expected preview');
  expect(result.repeats).toBe(7);
  expect(result.conflictFile).toBeNull();
  expect(render(result, 'en')).not.toContain('Download differing repeats');
  expect(result.repeatExamples).toHaveLength(5);
  expect(result.repeatExamples.at(-1)).toEqual({ line: 12, firstLine: 2 });
  expect((await result.issueFile?.text())?.trimEnd().split('\r\n')).toEqual([
    'issue,source_line,first_id_line',
    ...[4, 6, 8, 10, 12, 14, 16].map((line) => 'repeated_id,' + line + ',2'),
  ]);
  expect(render(result, 'en')).not.toContain('no warnings');
});

it('distinguishes a generated withdrawal fee ID from the parent withdrawal ID', async () => {
  const rows = csv.split('\n');
  const result = await check(
    [rows[0], rows[3], rows[1]!.replace('private-t1', 'private-t2:fee'), rows[3]].join('\n'),
  );
  if (!result.ok) throw Error('expected preview');
  expect(result.events).toBe(5);
  expect(result.conflicts).toBe(1);
  expect(await result.conflictFile?.text()).toBe('source_line,first_id_line\r\n3,2\r\n');
  expect(await result.issueFile?.text()).toBe(
    'issue,source_line,first_id_line\r\nrepeated_id,3,2\r\nrepeated_id,4,2\r\nrepeated_id,4,2\r\n',
  );
});

it('emits only codes and positions for grouped entries, missing positions and file warnings', async () => {
  const event = importCsv(csv, { accountId: 'wallet' }).events[0]!;
  const issues = locateImportIssues({
    events: [
      { ...event, sourceRef: 'lines 19,20' },
      { ...event, sourceRef: 'lines 44,45,46' },
      { ...event, sourceRef: 'private-1' },
    ],
    warnings: [
      {
        code: 'assumption',
        line: null,
        message: 'private-warning',
        previousEventIds: ['private-id'],
      },
    ],
  });
  expect(await issues.issueFile?.text()).toBe(
    'issue,source_line,first_id_line\r\nassumption,,\r\nrepeated_id,44,19\r\nrepeated_id,,19\r\n',
  );
});

it('offers no download for a file without warnings or repeats', async () => {
  const result = await check(csv.split('\n').slice(0, 2).join('\n'));
  expect(result).toMatchObject({ ok: true, repeatExamples: [], issueFile: null });
  expect(render(result, 'en')).not.toContain('Download all warnings');
});

it('suggests supported formats for a tied header and honors the selection', async () => {
  const ambiguous =
    '取引日時,取引種別,増加通貨名,増加数量,減少通貨名,減少数量,通貨1,通貨1数量,通貨2,通貨2数量,timestamp,type\n2025/01/01 12:00:00,受取,BTC,1,,,ETH,2,,,2025-01-01T00:00:00Z,deposit';
  const result = await check(ambiguous);
  expect(result).toMatchObject({
    ok: false,
    error: 'ambiguousFormat',
    matches: [expect.any(String), expect.any(String)],
  });
  expect(render(result, 'en')).toContain('Choose one');
  expect(await check(ambiguous, 'jp.industry-standard.csv.v1')).toMatchObject({
    ok: true,
    events: 1,
  });
  const wrong = await check(csv, 'bitflyer.trade-history.csv.v1');
  expect(wrong).toMatchObject({ ok: false, error: 'unknownFormat' });
  expect(render(wrong, 'ja')).toContain('取引日時');
  expect(await check('private-heading')).toEqual({ ok: false, error: 'unknownFormat' });
});

it('reports a misplaced quote without returning a preview or exposing source contents', async () => {
  const bad = await check(csv.replace('1000', '"10"00'));
  expect(bad).toEqual({ ok: false, error: 'invalidQuote', line: 2 });
  expect(render(bad, 'en')).toContain('Quote the entire field');
  expect(render(bad, 'ja')).toContain('項目全体');
  expect(render(bad, 'ja')).not.toContain('private');
});

it('omits CSV contents from malformed file errors', async () => {
  expect(await check(csv.split('\n')[0] + ',id\n')).toEqual({
    ok: false,
    error: 'duplicateColumn',
    line: 1,
  });
  const broken = await check(csv + '\n"private-value');
  expect(broken).toEqual({ ok: false, error: 'unclosedQuote', line: 6 });
  expect(render(broken, 'en')).toContain('Line 6');
  expect(render(broken, 'ja')).not.toContain('private-');
});

it('rejects invalid inputs before reading and hides browser read errors', async () => {
  const input = { file: file(csv), account: 'wallet', importerId: '' };
  const read = vi.spyOn(input.file, 'arrayBuffer').mockRejectedValue(new Error('private-error'));
  for (const missing of [null, file('')])
    expect(await previewImport({ ...input, file: missing })).toEqual({
      ok: false,
      error: 'noFile',
    });
  for (const account of [' ', 'a/b', 'x'.repeat(65)])
    expect(await previewImport({ ...input, account })).toEqual({ ok: false, error: 'badAccount' });
  const large = new File([new Uint8Array(maxImportBytes + 1)], 'large.csv');
  const readLarge = vi.spyOn(large, 'arrayBuffer');
  expect(await previewImport({ ...input, file: large })).toEqual({ ok: false, error: 'tooLarge' });
  expect(readLarge).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
  expect(await previewImport(input)).toEqual({ ok: false, error: 'checkFailed' });
});

it('decodes Shift_JIS without echoing the source ID', async () => {
  const bytes = new TextEncoder().encode(csv.split('\n').slice(0, 2).join('\n'));
  const result = await previewImport({
    file: new File([bytes, Uint8Array.of(0x82, 0xa0)], 'sjis.csv'),
    account: 'wallet',
    importerId: '',
  });
  expect(result).toMatchObject({ ok: true, events: 1, warnings: [] });
  expect(render(result, 'en')).toContain('Shift_JIS');
  expect(render(result, 'en')).toContain('>1 row<');
  expect(JSON.stringify(result)).not.toContain('private-');
});

it('compares every repeated candidate to the first and locates differences beyond five matching rows', async () => {
  const [header, first] = csv.split('\n');
  const changed = first!.replace('0.01', '0.010000000000000001');
  const result = await check(
    [header, ...Array(7).fill(first), ...Array(6).fill(changed), first].join('\n'),
  );
  if (!result.ok) throw Error('expected preview');
  expect(result.repeats).toBe(13);
  expect(result.conflicts).toBe(6);
  expect(result.conflictExamples).toEqual(
    [9, 10, 11, 12, 13].map((line) => ({ line, firstLine: 2 })),
  );
  expect(result.repeatExamples).toHaveLength(5);
  expect(await result.conflictFile?.text()).toBe(
    'source_line,first_id_line\r\n' +
      [9, 10, 11, 12, 13, 14].map((line) => line + ',2\r\n').join(''),
  );
  expect((await result.issueFile?.text())?.trimEnd().split('\r\n')).toHaveLength(14);
  expect(render(result, 'en')).toContain('6 repeats have different transaction details');
  expect(render(result, 'ja')).toContain('取引内容が異なる重複候補が6件');
  expect(render(result, 'en')).not.toContain('private-');
  expect(render(result, 'en')).not.toContain('0.010000000000000001');
});

it('compares parsed fields without source references, key order or private values', async () => {
  const first = importCsv(csv, { accountId: 'private-account' }).events[0]!;
  if (first.kind !== 'trade') throw Error('expected trade');
  const reordered = {
    ...first,
    sent: { quantity: first.sent.quantity, asset: first.sent.asset },
    sourceRef: 'lines 5,6',
  };
  const same = locateImportIssues({ events: [first, reordered], warnings: [] });
  expect(same).toMatchObject({
    repeats: 1,
    conflicts: 0,
    conflictExamples: [],
    conflictFile: null,
  });
  const withoutFee = { ...first, sourceRef: 'lines 7,8' };
  delete withoutFee.fee;
  const result = locateImportIssues({
    events: [
      first,
      withoutFee,
      { ...first, timestamp: '2026-01-01T00:00:00Z', sourceRef: 'private-source' },
    ],
    warnings: [],
  });
  expect(result.conflicts).toBe(2);
  expect(await result.conflictFile?.text()).toBe('source_line,first_id_line\r\n7,2\r\n,2\r\n');
  expect(JSON.stringify(result)).not.toContain('private-');
});

it('locates a late fee change even after five quantity changes fill the examples', async () => {
  const [header, first] = csv.split('\n');
  const result = await check(
    [
      header,
      first,
      ...Array(6).fill(first!.replace('0.01', '0.010000000000000001')),
      first!.replace('USD,5', 'USD,77').replace('0.01', '0.02'),
    ].join('\n'),
  );
  if (!result.ok) throw Error('expected preview');
  expect(result.conflicts).toBe(7);
  expect(await result.repeatDetails?.text()).toBe(
    'source_line,first_id_line,changed_fields\r\n' +
      [3, 4, 5, 6, 7, 8].map((n) => n + ',2,receivedQuantity\r\n').join('') +
      '9,2,fee|receivedQuantity\r\n',
  );
  expect(
    (await tracePreviewRepeats(result, 2, true, 5, new AbortController().signal)).pairs,
  ).toEqual([
    { line: 8, first: 2, fields: ['receivedQuantity'] },
    { line: 9, first: 2, fields: ['fee', 'receivedQuantity'] },
  ]);
  expect(render(result, 'en')).toContain('Download all repeats and changed fields');
  expect(render(result, 'ja')).toContain('すべての重複行と異なる項目を保存');
  expect(result.differences).toEqual([
    {
      field: 'receivedQuantity',
      count: 7,
      examples: [3, 4, 5, 6, 7].map((line) => ({ line, firstLine: 2 })),
    },
    { field: 'fee', count: 1, examples: [{ line: 9, firstLine: 2 }] },
  ]);
  for (const lang of ['en', 'ja'] as const) {
    const html = render(result, lang);
    expect(html).toContain(lang === 'en' ? 'Quantity received' : '受取数量');
    expect(html).toContain(lang === 'en' ? 'Fee' : '手数料');
    expect(html).toContain(lang === 'en' ? 'Repeat on line 9' : '重複行 9');
    expect(html).not.toMatch(/private-|0\.010000000000000001|USD|77/);
  }
});

it('only emits approved field labels once per repeat, including for unexpected parsed fields', async () => {
  const trade = importCsv(csv, { accountId: 'private-account' }).events[0]!;
  if (trade.kind !== 'trade') throw Error('expected trade');
  const other = {
    ...trade,
    sourceRef: 'private-source',
    accountId: 'private-account-2',
    'private-field': 'private-value',
    'another-secret': 'abc',
    received: {
      ...trade.received,
      asset: 'private-asset',
      value: { currency: 'private-currency', amount: '123' },
    },
    sent: { ...trade.sent, quantity: '123' },
    fee: { asset: 'private-fee', quantity: '74' },
  };
  const result = locateImportIssues({ events: [trade, other], warnings: [] });
  expect(result.differences.map((d) => d.field).sort()).toEqual([
    'account',
    'fee',
    'other',
    'receivedAsset',
    'receivedValue',
    'sentQuantity',
  ]);
  expect(result.differences.every((d) => d.count === 1 && d.examples[0]?.line === null)).toBe(true);
  expect(JSON.stringify(result)).not.toMatch(/private-|secret|123/);
  expect(await result.repeatDetails?.text()).toBe(
    'source_line,first_id_line,changed_fields\r\n,2,account|fee|other|receivedAsset|receivedValue|sentQuantity\r\n',
  );
});

it('checks exact original bytes against history without returning private fields or fingerprints', async () => {
  const original = '\uFEFF' + csv.replaceAll('\n', '\r\n');
  const { createHash } = await import('node:crypto');
  const sha256 = createHash('sha256').update(original).digest('hex');
  const receipt = { accountName: 'private-wallet', importerId: 'svdt.canonical.v1', sha256 };
  const history = [
    { ...receipt, accountName: 'private-WALLET' },
    { ...receipt, importerId: 'other' },
    receipt,
    { ...receipt, sha256: 'invalid' },
    { accountName: 'a', importerId: 'b' },
    receipt,
    { ...receipt, sha256: '0'.repeat(64) },
  ];
  const options = { account: ' private-wallet ', importerId: '', history };
  const result = await previewImport({ ...options, file: new File([original], 'renamed.csv') });
  expect(result).toMatchObject({
    ok: true,
    fileMatches: { same: [2, 5], other: [0, 1], unchecked: 2 },
  });
  const text = JSON.stringify(result);
  expect(text).not.toContain(sha256);
  expect(text).not.toContain('private-');
  const html = renderToStaticMarkup(
    createElement(PreviewResult, {
      result,
      lang: 'en',
      snapshot: history.map((r, i) => ({
        ...r,
        id: 'match-' + i,
        displayDate: '2026-01-01',
        warningCount: i === 5 ? 1 : 0,
        ...(i === 2 && {
          upserted: 0,
          hasConflictReport: true as const,
          writeDetails: {
            conflictCount: 2,
            skippedWithdrawalPairs: 1,
            supersededWithdrawalFees: 0,
          },
        }),
      })),
    }),
  );
  expect(html).toContain('2 with this account and format');
  expect(html).toContain('receipts that could not be checked');
  expect(html).toContain('/transactions?importId=match-2');
  expect(html).toContain('Receipts for this account and format (2)');
  expect(html).toContain('Receipts for another account or format (2)');
  expect(html).toContain('Ledger transactions saved · 0');
  expect(html).toContain('Ledger transactions saved · Not recorded');
  expect(html).toContain('ID conflicts · 2');
  expect(html).toContain('/import/conflicts/match-2/export');
  expect(html.match(/\/import\/conflicts\//g)).toHaveLength(1);
  expect(html).toContain('Withdrawal and fee pairs skipped · 1');
  expect(html).toContain('ID conflicts · Not recorded');
  expect(html).toContain('/transactions?importId=match-5');
  expect(html).toContain('/import/warnings/match-5');
  expect(html).toContain('/transactions?importId=match-0');
  expect(html).not.toContain('match-3');
  expect(html).not.toContain('match-4');
  expect(html).not.toContain('match-6');
  expect(html).not.toContain(sha256);
  expect(render(result, 'ja')).toContain('同じ口座・形式で2件');
  const changed = await previewImport({ ...options, file: file(csv) });
  expect(changed).toMatchObject({
    ok: true,
    fileMatches: { same: [], other: [], unchecked: 2 },
  });
  expect(render(changed, 'en')).not.toContain('No identical file');
  for (const bytes of [original.slice(1), '\uFEFF' + csv]) {
    const different = await previewImport({ ...options, file: file(bytes), history: [receipt] });
    expect(render(different, 'en')).toContain('No identical file');
  }
  const other = await previewImport({
    ...options,
    file: file(original),
    history: [{ ...receipt, accountName: 'other' }],
  });
  expect(other).toMatchObject({ ok: true, fileMatches: { same: [], other: [0], unchecked: 0 } });
  expect(render(other, 'en')).not.toContain('/transactions?');
});

it('checks the earlier export against the same snapshot and keeps the two receipt lists separate', async () => {
  const { createHash } = await import('node:crypto');
  const prior = '\uFEFF' + csv.replaceAll('\n', '\r\n');
  const receipt = (data: string, accountName = 'private-wallet') => ({
    accountName,
    importerId: 'svdt.canonical.v1',
    sha256: createHash('sha256').update(data).digest('hex'),
  });
  const history = [
    receipt(prior, 'private-other'),
    receipt(csv),
    receipt(prior),
    receipt(prior),
    { ...receipt(csv), sha256: 'bad' },
  ];
  const options = {
    file: file(csv),
    earlierFile: file(prior),
    account: ' private-wallet ',
    importerId: '',
    history,
  };
  const result = await previewImport(options);
  expect(result).toMatchObject({
    ok: true,
    fileMatches: { same: [1], other: [], unchecked: 1 },
    comparison: {
      identical: false,
      fileMatches: { same: [2, 3], other: [0], unchecked: 1 },
      counts: { changed: 0, unchanged: 3 },
    },
  });
  const html = renderToStaticMarkup(
    createElement(PreviewResult, {
      result,
      lang: 'en',
      snapshot: history.map((row, i) => ({
        ...row,
        id: 'receipt-' + i,
        displayDate: '2026-01-01',
        warningCount: 1,
      })),
    }),
  );
  const [current, earlier] = html.split('aria-label="Earlier CSV · Import history"');
  expect(current).toContain('importId=receipt-1');
  expect(current).not.toMatch(/receipt-[023]/);
  expect(earlier).toContain('importId=receipt-2');
  expect(earlier).toContain('importId=receipt-3');
  expect(earlier).toContain('/import/warnings/receipt-0');
  expect(earlier).not.toMatch(/receipt-[14]/);
  expect(earlier).not.toContain('matched only receipts');
  expect(JSON.stringify(result)).not.toMatch(/private-|[a-f0-9]{64}/);
  expect(html).not.toContain(history[0]!.sha256);
  expect(html).not.toContain(history[1]!.sha256);
  expect(render(result, 'ja')).toContain('以前のCSVの取り込み履歴');
});

it('warns when only other settings match the earlier file without blocking the comparison', async () => {
  const { createHash } = await import('node:crypto');
  const earlier = csv.replace('0.01,', '0.02,');
  const result = await previewImport({
    file: file(csv),
    earlierFile: file(earlier),
    account: 'a',
    importerId: '',
    history: [
      {
        accountName: 'b',
        importerId: 'svdt.canonical.v1',
        sha256: createHash('sha256').update(earlier).digest('hex'),
      },
    ],
  });
  expect(result).toMatchObject({
    ok: true,
    fileMatches: { same: [], other: [] },
    comparison: { fileMatches: { same: [], other: [0] }, counts: { changed: 1 } },
  });
  expect(render(result, 'en')).toContain('matched only receipts for a different account or format');
  expect(render(result, 'ja')).toContain('別の口座または形式の履歴にのみ一致');
});

it('recognizes renamed identical exports even without history and checks their receipts only once', async () => {
  const { createHash } = await import('node:crypto');
  const options = {
    file: file(csv),
    earlierFile: new File([csv], 'renamed.csv'),
    account: 'a',
    importerId: '',
  };
  const result = await previewImport({
    ...options,
    history: [
      {
        accountName: 'a',
        importerId: 'svdt.canonical.v1',
        sha256: createHash('sha256').update(csv).digest('hex'),
      },
    ],
  });
  expect(result).toMatchObject({
    ok: true,
    fileMatches: { same: [0] },
    comparison: { identical: true, counts: { unchanged: 3 }, earlierRepeats: 1 },
  });
  expect(render(result, 'en').match(/Identical file in loaded history/g)).toHaveLength(1);
  expect(render(result, 'en')).toContain('Both CSVs · Import history');
  expect(render(result, 'ja')).toContain('バイト単位で同一');
  const missing = await previewImport({ ...options, history: null });
  expect(render(missing, 'en')).toContain('byte-for-byte identical');
  expect(render(missing, 'en').match(/Previous files could not be checked/g)).toHaveLength(1);
  expect(
    render(await previewImport({ ...options, earlierFile: file(csv + '\n'), history: null }), 'en'),
  ).not.toContain('byte-for-byte identical');
});

it('still parses CSVs when prior receipts or browser hashing are unavailable', async () => {
  const options = { account: 'a', importerId: '', file: file(csv) };
  const missing = await previewImport({ ...options, history: null });
  expect(missing).toMatchObject({ ok: true, fileMatches: null, events: 4 });
  expect(render(missing, 'en')).toContain('Previous files could not be checked');
  vi.stubGlobal('crypto', undefined);
  try {
    const result = await previewImport({
      ...options,
      history: [{ importerId: 'b', accountName: 'a', sha256: 'a'.repeat(64) }],
    });
    expect(result).toMatchObject({ ok: true, fileMatches: null, events: 4 });
    const compared = await previewImport({
      ...options,
      earlierFile: file(csv + '\n'),
      history: [{ importerId: 'b', accountName: 'a' }],
    });
    expect(compared).toMatchObject({
      ok: true,
      comparison: { identical: false, fileMatches: null, counts: { unchanged: 3 } },
    });
    expect(render(result, 'ja')).toContain('以前のファイルと照合できませんでした');
    expect(render(await previewImport({ ...options, history: [] }), 'en')).toContain(
      'No identical file',
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

it('shows Kraken staking pairs in each file with bounded examples and private line-only downloads', async () => {
  const head = 'txid,refid,time,type,asset,amount,fee';
  const row = (id: number) => [
    `private-W${id},out${id},2025-01-02 01:00:00,withdrawal,DOT,-${id},0`,
    `private-S${id},in${id},2025-01-02 01:01:00,deposit,DOT.S,${id},0`,
  ];
  const text = [head, ...[1, 2, 3, 4, 5, 6].flatMap(row)].join('\n');
  const prior = [
    head,
    'private-U,U,2025-01-02 01:00:00,withdrawal,DOT.S,-11,0',
    'private-V,V,2025-01-02 01:01:00,deposit,DOT,11,0',
  ].join('\n');
  const result = await compare(text, file(prior));
  if (
    !result.ok ||
    !result.stakingPairs ||
    !result.comparison ||
    !('identical' in result.comparison)
  )
    throw Error('missing pair preview');
  expect(result.stakingPairs.count).toBe(6);
  expect(result.stakingPairs.examples).toHaveLength(5);
  expect(await result.stakingPairs.file.text()).toBe(
    'direction,spot_line,staking_line\r\nstake,2,3\r\nstake,4,5\r\nstake,6,7\r\nstake,8,9\r\nstake,10,11\r\nstake,12,13\r\n',
  );
  expect(await result.comparison.earlierStakingPairs?.file.text()).toBe(
    'direction,spot_line,staking_line\r\nunstake,3,2\r\n',
  );
  for (const lang of ['en', 'ja'] as const) {
    const html = render(result, lang);
    expect(html).toContain(
      lang === 'en' ? 'Spot line 2 → staking line 3' : '現物 2行目 → ステーキング 3行目',
    );
    expect(html).toContain(
      lang === 'en' ? 'Staking line 2 → spot line 3' : 'ステーキング 2行目 → 現物 3行目',
    );
    expect(html).not.toMatch(/private-|DOT|spot line 12|現物 12行目/i);
  }
  const same = await compare(text, file(text));
  if (!same.ok || !same.comparison || !('identical' in same.comparison))
    throw Error('missing comparison');
  expect(same.comparison.earlierStakingPairs).toBeUndefined();
});

it('offers separate, bounded unpaired Kraken reviews without exposing file contents', async () => {
  const header = 'txid,refid,time,type,asset,amount,fee';
  const current = [
    header,
    '',
    ...Array.from(
      { length: 6 },
      (_, i) => `private-stake${i},ref${i},2025-01-01 00:00:01,deposit,DOT.S,1,0`,
    ),
  ].join('\n');
  const earlier = [
    header,
    'private-earlier,R,2025-01-02 00:00:00,withdrawal,ETH.S,-2,0',
    'private-spot,X,2025-01-03 00:00:00,deposit,ETH,3,0',
  ].join('\n');
  const result = await compare(current, file(earlier));
  if (!result.ok || !result.comparison || !('identical' in result.comparison))
    throw Error('missing comparison');
  expect(result.stakingPairs).toBeUndefined();
  expect(result.unmatchedStaking?.count).toBe(6);
  expect(result.unmatchedStaking?.examples).toHaveLength(5);
  expect(await result.unmatchedStaking?.file.text()).toBe(
    'direction,staking_line,reason\r\n' +
      [3, 4, 5, 6, 7, 8].map((n) => `stake,${n},no_spot\r\n`).join(''),
  );
  expect(await result.comparison.earlierUnmatchedStaking?.file.text()).toBe(
    'direction,staking_line,reason\r\nunstake,2,quantity\r\n',
  );
  for (const lang of ['en', 'ja'] as const) {
    const html = render(result, lang);
    expect(html).toContain(lang === 'en' ? 'Line 3 · Stake' : '3行目 · ステーキング');
    expect(html).toContain(lang === 'en' ? 'Line 2 · Unstake' : '2行目 · ステーキング解除');
    expect(html).not.toMatch(/private-|DOT|ETH|Line 8 ·|8行目 ·/);
  }
  const same = await compare(current, file(current));
  if (!same.ok || !same.comparison || !('identical' in same.comparison))
    throw Error('missing comparison');
  expect(same.comparison.earlierUnmatchedStaking).toBeUndefined();
});

it('keeps warning rows across bounded reads and ignores partial line matches', async () => {
  const groups = previewWarningGroups(
    Array.from({ length: 9000 }, (_, i) => ({
      line: i % 3 === 0 ? 2 : 12,
      code: 'assumption',
      message: 'private',
    })),
  );
  const read = vi.spyOn(groups[0]!.file, 'slice');
  const signal = new AbortController().signal;
  expect(await countPreviewWarnings(groups, 2, signal)).toEqual([
    { code: 'assumption', count: 3000 },
  ]);
  expect(read.mock.calls.length).toBeGreaterThan(1);
  expect(await countPreviewWarnings(groups, 12, signal)).toEqual([
    { code: 'assumption', count: 6000 },
  ]);
});
it('refuses partial warning counts on cancellation or truncated local files', async () => {
  const groups = previewWarningGroups([
    { code: 'assumption', line: 4, message: 'private' },
    { code: 'unknown_type', line: 8, message: 'private' },
  ]);
  const stop = new AbortController();
  stop.abort();
  await expect(countPreviewWarnings(groups, 4, stop.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
  groups[1]!.file = groups[1]!.file.slice(0, -1);
  await expect(countPreviewWarnings(groups, 4, new AbortController().signal)).rejects.toThrow(
    'Incomplete warning list',
  );
});

it('traces both ends of a repeated ID past the examples, including separate first uses for fees', async () => {
  const result = await check(
    [
      'timestamp,type,id,sent_asset,sent_quantity,fee_asset,fee_quantity',
      '2026-01-01T00:00:00Z,withdrawal,private-out,ETH,1,,',
      '2026-01-01T00:00:00Z,fee,private-out:fee,,,BTC,0.031',
      ...Array(7).fill('2026-01-01T00:00:00Z,withdrawal,private-out,ETH,1,BTC,0.031'),
    ].join('\n'),
  );
  if (!result.ok) throw Error('expected a preview');
  const find = (line: number, differing = false, offset = 0) =>
    tracePreviewRepeats(result, line, differing, offset, new AbortController().signal);
  expect((await find(10)).pairs).toEqual([
    { line: 10, first: 2, fields: ['fee'] },
    { line: 10, first: 3, fields: [] },
  ]);
  expect((await find(2)).pairs).toHaveLength(5);
  expect(await find(2, false, 5)).toMatchObject({
    total: 7,
    pairs: [
      { line: 9, first: 2 },
      { line: 10, first: 2 },
    ],
  });
  expect((await find(1)).total).toBe(0);
  expect((await find(2, true)).total).toBe(7);
  expect((await find(3, true)).total).toBe(0);
  expect(render(result, 'en')).toContain('Find repeated IDs by line');
  expect(render(result, 'ja')).toContain('行番号で取引IDの重複を検索');
  expect(JSON.stringify(await find(10))).not.toMatch(/private|BTC/);
});

it('uses record starts, preserves unknown opposite positions and counts each pair once', async () => {
  const event = importCsv(csv, { accountId: 'wallet' }).events[0]!;
  const issues = locateImportIssues({
    events: ['lines 19,20', 'lines 19,20', 'private', 'lines 119,120'].map((sourceRef) => ({
      ...event,
      sourceRef,
    })),
    warnings: [],
  });
  const find = (line: number) =>
    tracePreviewRepeats(issues, line, false, 0, new AbortController().signal);
  expect(await find(19)).toMatchObject({
    total: 3,
    pairs: [
      { line: 19, first: 19 },
      { line: null, first: 19 },
      { line: 119, first: 19 },
    ],
  });
  expect((await find(20)).total).toBe(0);
  expect((await find(119)).total).toBe(1);
  const mapped = locateImportIssues(
    {
      events: [
        { ...event, sourceRef: 'private' },
        { ...event, sourceRef: 'lines 19,20' },
      ],
      warnings: [],
    },
    (n) => (n === 19 ? 52 : null),
  );
  expect(
    (await tracePreviewRepeats(mapped, 52, false, 0, new AbortController().signal)).pairs,
  ).toEqual([{ line: 52, first: null, fields: [] }]);
});

it('scans bounded report slices and refuses cancelled, incomplete or malformed repeat lists', async () => {
  const file = new Blob([
    'source_line,first_id_line,changed_fields\r\n',
    '14,4,quantity\r\n'.repeat(6000),
  ]);
  const report = { repeatDetails: file, repeats: 6000, conflicts: 6000 };
  const read = vi.spyOn(file, 'slice');
  const signal = new AbortController().signal;
  expect(await tracePreviewRepeats(report, 4, false, 5995, signal)).toMatchObject({ total: 6000 });
  expect(read.mock.calls.length).toBeGreaterThan(1);
  const stop = new AbortController();
  stop.abort();
  await expect(tracePreviewRepeats(report, 4, false, 0, stop.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
  await expect(
    tracePreviewRepeats({ ...report, repeats: 6001 }, 4, false, 0, signal),
  ).rejects.toThrow('Incomplete repeat list');
  await expect(
    tracePreviewRepeats(
      {
        ...report,
        conflicts: 1,
        repeatDetails: new Blob(['source_line,first_id_line,changed_fields\r\n4,private,fee\r\n']),
      },
      4,
      true,
      0,
      signal,
    ),
  ).rejects.toThrow('Invalid positions');
});

it('preserves two distinct candidates on the same pair and every row across chunk boundaries', async () => {
  const header = 'timestamp,type,id,sent_asset,sent_quantity,fee_asset,fee_quantity';
  const first = '2026-01-01T00:00:00Z,withdrawal,private-id,ETH,1,BTC,0.031';
  const result = await check(
    [header, first, ...Array(1025).fill(first.replace('0.031', '0.041'))].join('\n'),
  );
  if (!result.ok || !result.repeatDetails) throw Error('missing report');
  const rows = (await result.repeatDetails.text()).split('\r\n');
  expect(rows).toHaveLength(2052);
  expect(rows.slice(-5)).toEqual(['1026,2,', '1026,2,fee', '1027,2,', '1027,2,fee', '']);
  expect(
    (await tracePreviewRepeats(result, 1027, false, 0, new AbortController().signal)).pairs,
  ).toEqual([
    { line: 1027, first: 2, fields: [] },
    { line: 1027, first: 2, fields: ['fee'] },
  ]);
});

it.each(['private-field', 'fee|fee', 'constructor', 'fee|', '__proto__'])(
  'withholds unsafe report field %s',
  async (fields) => {
    const repeatDetails = new Blob([
      'source_line,first_id_line,changed_fields\r\n3,2,fee\r\n4,2,' + fields + '\r\n',
    ]);
    await expect(
      tracePreviewRepeats(
        { repeatDetails, repeats: 2, conflicts: 2 },
        3,
        false,
        0,
        new AbortController().signal,
      ),
    ).rejects.toThrow('Invalid fields');
  },
);

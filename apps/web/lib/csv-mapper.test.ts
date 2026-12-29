import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { importCsv, parseCsvRecords } from '@svdt/importers';
import { mapCsv, mappingProgress, targets, validChoices } from './csv-mapper';
import { maxImportBytes } from './upload-limits';

const headings = 'When,Action,Symbol,Units,Key,Private note';
const row = '2026-01-02T00:00:00Z,deposit,BTC,0.1234567890123456789,private-id,"secret, ignored"';
const choices = ['timestamp', 'type', 'received_asset', 'received_quantity', 'id', 'skip'];
const file = (text: string) => new File([text], 'private-filename.csv');
const convert = (text: string) => mapCsv({ action: 'convert', file: file(text), choices });
const sample = headings + '\r\n' + row;

describe('mapping an external CSV on the device', () => {
  it('separates unfinished columns from intentional omissions and missing required fields', () => {
    expect(mappingProgress(['skip', '', 'type', '', 'id'])).toEqual({
      mapped: 2,
      omitted: 1,
      pending: 2,
      firstPending: 1,
      missing: ['timestamp'],
    });
    expect(mappingProgress(['skip', 'skip'])).toEqual({
      mapped: 0,
      omitted: 2,
      pending: 0,
      firstPending: -1,
      missing: ['timestamp', 'type'],
    });
    expect(mappingProgress(choices)).toEqual({
      mapped: 5,
      omitted: 1,
      pending: 0,
      firstPending: -1,
      missing: [],
    });
  });
  it('matches the template and keeps unrecognized headings unresolved', async () => {
    const template = readFileSync(
      new URL('../public/templates/svdt-canonical-v1.csv', import.meta.url),
      'utf8',
    );
    expect(targets.join(',')).toEqual(template.trim());
    const result = await mapCsv({
      action: 'inspect',
      file: file('\uFEFFtimestamp,type,My note\nprivate-date,private-action,private-note'),
    });
    expect(result).toEqual({
      kind: 'columns',
      headings: ['timestamp', 'type', 'My note'],
      choices: ['timestamp', 'type', ''],
      rows: 1,
      encoding: 'utf-8',
    });
    expect(JSON.stringify(result)).not.toContain('private-');
  });
  it('recognizes Shift_JIS headings and rejects corrupt encodings', async () => {
    const sjis = new File(
      [new Uint8Array([0x93, 0xfa, 0x95, 0x74]), ',type\n2026-01-02,deposit'],
      'jp.csv',
    );
    expect(await mapCsv({ file: sjis, action: 'inspect' })).toMatchObject({
      kind: 'columns',
      headings: ['日付', 'type'],
      encoding: 'shift_jis',
    });
    expect(
      await mapCsv({ file: new File([new Uint8Array([0x81])], 'bad.csv'), action: 'inspect' }),
    ).toEqual({ kind: 'error', reason: 'encoding' });
  });
  it('round trips exact decimals, quotes and spreadsheet prefixes while omitting skipped data', async () => {
    const built = await convert(sample.replace('private-id', '"=private,""id"""'));
    expect(built).toMatchObject({ kind: 'ready', imported: 1, events: 1, skipped: 0 });
    if (built.kind !== 'ready') throw Error('missing CSV');
    const csv = await built.csv.text();
    expect(csv).not.toMatch(/secret|Private note|private-filename|ledger_format/);
    expect(parseCsvRecords(csv, { strictQuotes: true })[1]?.fields[18]).toBe('\'=private,"id"');
    const parsed = importCsv(csv, { accountId: 'wallet' });
    expect(parsed.warnings).toEqual([]);
    expect(parsed.events[0]).toMatchObject({
      id: 'canonical:wallet:=private,"id"',
      received: { asset: 'BTC', quantity: '0.1234567890123456789' },
    });
  });
  it('compares mapped values after omissions and reports both original line numbers', async () => {
    const missing = row.replace('private-id', '  ');
    const built = await convert(
      [headings, missing.replace('secret, ignored', 'first\nsecond'), '', missing, row].join('\n'),
    );
    if (built.kind !== 'ready' || !built.generatedIds) throw Error('missing mapped ID report');
    expect(built.generatedIds).toMatchObject({
      count: 2,
      repeated: 1,
      examples: [{ line: 5, firstLine: 2 }],
    });
    expect(await built.generatedIds.file.text()).toBe(
      'source_line,first_matching_line\r\n2,\r\n5,2\r\n',
    );
  });

  it('maps equivalent transactions to original source lines and preserves both rows', async () => {
    const missing = row.replace('private-id', '');
    const result = await convert(
      [
        headings,
        missing.replace('secret, ignored', 'one\ntwo'),
        '',
        missing.replace('6789,', '67890,'),
      ].join('\n'),
    );
    if (result.kind !== 'ready' || !result.generatedIds?.normalized)
      throw Error('no equivalent transactions');
    expect(result.events).toBe(2);
    expect(result.generatedIds.repeated).toBe(0);
    expect(await result.generatedIds.normalized.file.text()).toBe(
      'source_line,first_equivalent_line\r\n5,2\r\n',
    );
  });

  it('matches supplied IDs on original lines without conflating the default wallet with a named one', async () => {
    const missing = row.replace('private-id', '').replace('secret, ignored', 'one\ntwo');
    const mixed = await convert([headings, missing, '', row].join('\n'));
    if (mixed.kind !== 'ready' || !mixed.generatedIds?.identified) throw Error('expected overlap');
    expect(await mixed.generatedIds.identified.file.text()).toBe(
      'generated_id_line,first_supplied_id_line\r\n2,5\r\n',
    );
    const separate = await mapCsv({
      action: 'convert',
      choices: [...choices, 'account'],
      file: file([headings + ',Wallet', missing + ',', row + ',preview'].join('\n')),
    });
    if (separate.kind !== 'ready') throw Error('expected success');
    expect(separate.generatedIds?.identified).toBeUndefined();
  });

  it('traces original and converted lines through skipped rows, multiline cells and fees', async () => {
    const built = await mapCsv({
      action: 'convert',
      choices: [
        'timestamp',
        'type',
        'sent_asset',
        'sent_quantity',
        'fee_asset',
        'fee_quantity',
        'skip',
        'account',
      ],
      file: file(
        [
          'When,Action,Coin,Units,Fee,Cents,Note,Wallet',
          '',
          '2026-01-01T00:00:00Z,withdrawal,BTC,2,BTC,0.1,"private\nnotes",example',
          '2026-01-02T00:00:00Z,ignore,,,,,,example',
          '2026-01-03T00:00:00Z,fee,,,ETH,1,,"private\nwallet"',
          '',
          '2026-01-04T00:00:00Z,withdrawal,ETH,1,,,,example',
        ].join('\r\n'),
      ),
    });
    if (built.kind !== 'ready') throw Error(JSON.stringify(built));
    expect(built).toMatchObject({ imported: 3, skipped: 1, events: 4, generatedFees: 1 });
    expect(await built.lineGuide.text()).toBe(
      [
        'source_line,mapped_line,candidate_events,generated_fees',
        '3,2,2,1',
        '5,3,0,0',
        '6,4,1,0',
        '9,6,1,0',
        '',
      ].join('\r\n'),
    );
  });
  it('resolves later source errors after multiline cells and does not echo raw values', async () => {
    const multiline = sample.replace('secret, ignored', 'first\nsecond');
    const invalid = await convert(
      multiline + '\n\n' + row.replace('0.1234567890123456789', 'private-number'),
    );
    expect(invalid).toMatchObject({
      kind: 'error',
      reason: 'invalid',
      line: 5,
      warning: 'invalid_number',
    });
    expect(JSON.stringify(invalid)).not.toMatch(/private|secret/);
    expect(await convert(multiline + '\n' + row)).toMatchObject({
      kind: 'error',
      reason: 'repeat',
      line: 4,
    });
  });
  it('reports every structural error before mapping without including cells', async () => {
    const text = [
      headings,
      row.replace('secret, ignored', 'a\nb') + ',extra',
      '',
      row,
      row.replace(',BTC,', ','),
    ].join('\r\n');
    const result = await mapCsv({ file: file(text), action: 'inspect' });
    if (result.kind !== 'error' || !result.widthReport) throw Error('expected width report');
    expect(result).toMatchObject({ reason: 'width', line: 2, widthReport: { count: 2 } });
    expect(await result.widthReport.file.text()).toBe(
      'issue,source_line\r\ncolumn_count,2\r\ncolumn_count,6\r\n',
    );
  });
  it('pairs every repeat with its original physical line alongside redacted warnings', async () => {
    const invalid = row.replace('0.1234567890123456789', 'private-number');
    const text = [
      headings,
      '',
      row.replace('secret, ignored', 'first\nsecond'),
      invalid,
      '',
      row,
      row.replace('BTC', 'ETH'),
      ...Array(6).fill(invalid),
    ].join('\r\n');
    const result = await convert(text);
    if (result.kind !== 'error' || !result.issues) throw Error('expected issues');
    expect(result).not.toHaveProperty('csv');
    expect(result).not.toHaveProperty('recipe');
    expect(result).toMatchObject({
      reason: 'invalid',
      line: 5,
      issues: {
        warnings: [{ code: 'invalid_number', count: 7, examples: [5, 9, 10, 11, 12] }],
        repeats: 2,
        conflicts: 1,
        repeatExamples: [{ line: 7, firstLine: 3 }],
        conflictExamples: [{ line: 8, firstLine: 3 }],
        differences: [{ examples: [{ line: 8, firstLine: 3 }] }],
      },
    });
    expect(await result.issues.issueFile?.text()).toBe(
      [
        'issue,source_line,first_id_line',
        ...[5, 9, 10, 11, 12, 13, 14].map((n) => 'invalid_number,' + n + ','),
        'repeated_id,7,3',
        'repeated_id,8,3',
        '',
      ].join('\r\n'),
    );
    expect(await result.issues.conflictFile?.text()).toBe('source_line,first_id_line\r\n8,3\r\n');
    expect(await result.issues.repeatDetails?.text()).toBe(
      'source_line,first_id_line,changed_fields\r\n7,3,\r\n8,3,receivedAsset\r\n',
    );
    expect(JSON.stringify(result) + (await result.issues.warnings[0]!.file.text())).not.toMatch(
      /private|secret|BTC|ETH|0\.123/,
    );
  });
  it('maps unit conflicts back through omitted multiline notes without exposing source headings', async () => {
    const result = await convert(
      [
        headings,
        row.replace('secret, ignored', 'one\r\ntwo'),
        row.replace('0.1234567890123456789', '42 ETH'),
      ].join('\r\n'),
    );
    if (result.kind !== 'error' || !result.issues?.unitConflicts)
      throw Error('missing mapped conflicts');
    expect(result).toMatchObject({ reason: 'invalid', line: 4 });
    const report = result.issues.unitConflicts;
    expect(report.examples).toEqual([
      { line: 4, pairs: [['received_quantity', 'received_asset']] },
    ]);
    expect(await report.file.text()).toBe(
      'source_line,amount_column,unit_column\r\n4,received_quantity,received_asset\r\n',
    );
    expect(JSON.stringify(result)).not.toMatch(/private|Units|Symbol|ETH|BTC|42 ETH/);
  });

  it('returns only a checksum, choices and version in a reusable mapping', async () => {
    const built = await convert(sample);
    if (built.kind !== 'ready' || !built.recipe) throw Error('missing recipe');
    const text = await built.recipe.text();
    expect(text).not.toMatch(/private|When|BTC|secret|Units/i);
    const saved = JSON.parse(text);
    expect(saved).toEqual({
      format: 'svdt.csv-mapping.v1',
      header: expect.stringMatching(/^[0-9a-f]{64}$/),
      choices,
    });
    const load = (text: string, recipe: string) =>
      mapCsv({ file: file(text), action: 'load', recipe: file(recipe) });
    expect(await load(sample.replace('BTC', 'ETH'), text)).toMatchObject({
      kind: 'columns',
      choices,
    });
    expect(await load(sample.replace('Symbol,Units', 'Units,Symbol'), text)).toEqual({
      kind: 'error',
      reason: 'recipe',
    });
    for (const unsafe of [
      text.replace('timestamp', 'ledger_format'),
      text.replace('skip', 'type'),
      text.replace('v1', 'v2'),
      'null',
      'secret',
      ' '.repeat(9000),
    ])
      expect(await load(sample, unsafe)).toEqual({ kind: 'error', reason: 'recipe' });
  });
  it('never trusts incomplete mappings, duplicate targets or archive metadata', async () => {
    for (const set of [
      [],
      ['timestamp', 'type'],
      ['type', 'timestamp', 'skip', 'skip', 'skip', ''],
      ['skip', ...choices.slice(1)],
      ...[
        'timestamp',
        '__proto__',
        'constructor',
        'ledger_format',
        'text_encoding',
        'source_ref',
        0,
        null,
      ].map((k) => [...choices.slice(0, -1), k]),
    ]) {
      expect(validChoices(set, 6)).toBe(false);
    }
    expect(await mapCsv({ file: file(sample), action: 'convert', choices: [] })).toEqual({
      kind: 'error',
      reason: 'choices',
    });
  });
  it.each([
    [headings, 'empty'],
    [sample.replace('Units', 'symbol'), 'header'],
    [sample.replace('Units', ''), 'header'],
    [sample.replace('Units', 'text_encoding'), 'header'],
    [sample.replace('Units', 'ledger_format'), 'header'],
    [sample.replace('Units', 'a'.repeat(121)), 'header'],
    [sample + ',extra', 'width'],
    [sample.slice(0, -1), 'quotes'],
    [sample.replace('private-id', 'priv"ate'), 'quotes'],
    [sample.replace(',BTC,', ','), 'width'],
    [sample.replace('deposit', 'ignore'), 'empty'],
    [sample.replace('deposit', 'private-kind'), 'invalid'],
    ['', 'size'],
    ['a'.repeat(maxImportBytes + 1), 'size'],
  ] as const)('rejects bad input, case %#', async (text, reason) => {
    expect(await convert(text)).toMatchObject({ kind: 'error', reason });
  });
  it('maps both prior ID lines back through ignored multiline fields on a skipped pair', async () => {
    const choices = [
      'timestamp',
      'type',
      'sent_asset',
      'sent_quantity',
      'fee_asset',
      'fee_quantity',
      'id',
      'skip',
    ];
    const text = [
      choices.join(','),
      '2026-01-02T00:00:00Z,withdrawal,BTC,0.02,,,private,"ignored\nnote"',
      '2026-01-02T00:00:00Z,fee,,,BTC,0.001,private:fee,"more\nnotes"',
      '2026-01-02T00:00:00Z,withdrawal,BTC,0.02,BTC,0.001,private,ignored',
    ].join('\n');
    const result = await mapCsv({ file: file(text), action: 'convert', choices });
    if (result.kind !== 'error' || result.reason !== 'repeat' || !result.issues?.pairConflicts)
      throw Error('expected mapped pair');
    expect(await result.issues.pairConflicts.file.text()).toBe(
      'source_line,repeated_member,first_withdrawal_id_line,first_fee_id_line\r\n6,both,2,4\r\n',
    );
  });

  it('counts fee events separately from imported and deliberately ignored rows', async () => {
    const choices = [
      'timestamp',
      'type',
      'sent_asset',
      'sent_quantity',
      'fee_asset',
      'fee_quantity',
      'id',
    ];
    const first = '2026-01-02T00:00:00Z,withdrawal,BTC,0.02,BTC,0.001,tx1';
    const lines = [choices.join(','), first, '2026-01-02T00:00:00Z,ignore,,,,,'];
    const run = () => mapCsv({ file: file(lines.join('\n')), action: 'convert', choices });
    expect(await run()).toMatchObject({ kind: 'ready', imported: 1, skipped: 1, events: 2 });
    lines.push(first.replace('tx1', 'tx1:fee'));
    const result = await run();
    expect(result).toMatchObject({
      kind: 'error',
      reason: 'repeat',
      line: 4,
      issues: { conflictExamples: [{ line: 4, firstLine: 2 }] },
    });
  });

  it('rejects excessive column lists and stops when the mapped output exceeds the upload limit', async () => {
    const heading = Array.from({ length: 65 }, (_, i) => 'heading' + i).join(',');
    expect(await convert(heading + '\n' + heading)).toMatchObject({
      kind: 'error',
      reason: 'header',
    });
    const text = sample.replace('private-id', 'x'.repeat(maxImportBytes - sample.length));
    expect(await convert(text)).toEqual({ kind: 'error', reason: 'output' });
  });

  it('can still prepare a CSV without a local checksum provider', async () => {
    vi.stubGlobal('crypto', undefined);
    try {
      expect(await convert(sample)).toMatchObject({ kind: 'ready', recipe: null });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('manual Coincheck lending account staking mapping', () => {
  const fields = ['timestamp', 'received_asset', 'received_quantity', 'id', 'skip'];
  const header = 'When,Token,Units,Receipt,Memo\n';
  const first = '2026/1/1 00:01:02,ETH,0.000000000000000001,=id1,"private\nnote"';
  const rewards = (data: string, zone: 'explicit' | 'jst' | 'utc' = 'jst', selected = fields) =>
    mapCsv({
      file: file(header + data),
      action: 'convert',
      choices: selected,
      staking: { zone, confirmed: true },
    });
  it('requires a fresh mapping and rejects trading history and prior canonical exports', async () => {
    expect(
      await mapCsv({
        file: file('timestamp,id,received_asset\n1,a,ETH'),
        action: 'inspect',
        staking: true,
      }),
    ).toMatchObject({ choices: ['', '', ''] });
    for (const columns of [
      'timestamp,type,amount',
      '取引日時,取引種別,増加数量,減少数量',
      'Symbol,Income_Type,Units',
    ]) {
      expect(
        await mapCsv({ file: file(columns + '\n1,2,3'), action: 'inspect', staking: true }),
      ).toMatchObject({ kind: 'error', reason: 'rewardFile' });
    }
    expect(mappingProgress(['timestamp', 'id', 'skip'], true).missing).toEqual([
      'received_asset',
      'received_quantity',
    ]);
    for (const invalid of ['account', 'type', 'fee_quantity', 'income_type', 'timestamp', '']) {
      expect(await rewards(first, 'jst', [...fields.slice(0, 4), invalid])).toEqual({
        kind: 'error',
        reason: 'rewardChoices',
      });
    }
    for (const bad of [{ zone: 'utc', confirmed: false }, { zone: 'guess', confirmed: true }, {}]) {
      expect(
        await mapCsv({
          action: 'convert',
          file: file(header + first),
          choices: fields,
          staking: bad,
        } as Parameters<typeof mapCsv>[0]),
      ).toEqual({ kind: 'error', reason: 'rewardChoices' });
    }
    expect(
      await mapCsv({ action: 'convert', file: file(header + first), choices: fields }),
    ).toMatchObject({ kind: 'error', reason: 'choices' });
  });
  it('keeps the supplied offset and exact amounts, emits only staking and binds original lines', async () => {
    const built = await rewards(first + '\n2026-01-02T01:01:02-05:00,eth,1.5,id2,private');
    if (built.kind !== 'ready') throw Error('missing staking CSV');
    expect(built).toMatchObject({
      imported: 2,
      events: 2,
      skipped: 0,
      recipe: null,
      generatedFees: 0,
    });
    const csv = await built.csv.text();
    expect(csv).not.toMatch(/private|Receipt|Memo/);
    expect(csv).toContain("'=id1");
    const check = importCsv(csv, { accountId: 'lending' });
    expect(check.warnings).toEqual([]);
    expect(check.events).toMatchObject([
      {
        kind: 'income',
        incomeType: 'staking',
        accountId: 'lending',
        id: 'canonical:lending:=id1',
        timestamp: '2026-01-01T00:01:02+09:00',
        received: { asset: 'ETH', quantity: '0.000000000000000001' },
      },
      {
        kind: 'income',
        incomeType: 'staking',
        accountId: 'lending',
        timestamp: '2026-01-02T01:01:02-05:00',
        received: { asset: 'ETH', quantity: '1.5' },
      },
    ]);
    expect(await built.lineGuide.text()).toContain('2,2,1,0\r\n4,3,1,0');
  });
  it('supports UTC or required offsets, reports invalid dates and never skips bad rows', async () => {
    expect(await rewards(first, 'explicit')).toEqual({
      kind: 'error',
      reason: 'rewardZone',
      line: 2,
    });
    const utc = await rewards(first, 'utc');
    if (utc.kind !== 'ready') throw Error('missing UTC CSV');
    expect(await utc.csv.text()).toContain('2026/1/1 00:01:02Z');
    expect(await rewards(first.replace('00:01:02', '00:01:02+0900'), 'explicit')).toMatchObject({
      kind: 'ready',
    });
    expect(await rewards(first + '\n2026/2/30 02:00,ETH,1,id2,x')).toMatchObject({
      kind: 'error',
      warning: 'invalid_timestamp',
      line: 4,
    });
    expect(await rewards(first + '\n' + first)).toMatchObject({
      kind: 'error',
      reason: 'repeat',
      line: 4,
    });
    expect(await rewards(first.replace('0.000000000000000001', '0'))).toMatchObject({
      kind: 'error',
      reason: 'invalid',
    });
    for (const cells of [
      'ETH,1 USD,k',
      'ETH,-4,k',
      'ETH,¥42,k',
      'ETH,2,',
      'JPY,1,k',
      '999,1,k',
      '=ETH,1,k',
      'ETH,1e99,k',
    ]) {
      expect(await rewards(first + '\n2026/3/1 00:00,' + cells + ',x')).toEqual({
        kind: 'error',
        reason: 'rewardValue',
        line: 4,
      });
    }
    expect(await rewards(first, 'jst', [...fields.slice(0, 3), 'skip', 'skip'])).toMatchObject({
      kind: 'ready',
      events: 1,
      generatedIds: {},
    });
  });
});

import { it, expect } from 'vitest';
import { importConflictCsv, importSourceLine, type ImportConflictLocation } from './import-writes';

it('uses the start of a grouped record and leaves unknown lines empty', () => {
  expect(importSourceLine('lines 21,22')).toBe(21);
  expect(importSourceLine('line 36')).toBe(36);
  for (const ref of [undefined, 'line 0', 'record 3', 'line 7.5', 'line 9007199254740992'])
    expect(importSourceLine(ref)).toBeNull();
});

it('orders conflict locations by line and keeps ties stable without changing the receipt', () => {
  const entries: ImportConflictLocation[] = [
    { issue: 'other_account', line: null, firstLine: null, pairMember: null },
    { issue: 'repeated_id', line: 40, firstLine: null, pairMember: 'withdrawal' },
    { issue: 'repeated_id', line: 40, firstLine: 6, pairMember: 'fee' },
    { issue: 'other_account', line: 4, firstLine: null, pairMember: null },
  ];
  expect(importConflictCsv(entries)).toBe(
    'issue,source_line,first_id_line,pair_member\r\nother_account,4,,\r\nrepeated_id,40,,withdrawal\r\nrepeated_id,40,6,fee\r\nother_account,,,\r\n',
  );
  expect(entries.map((e) => e.line)).toEqual([null, 40, 40, 4]);
});

it('rejects arbitrary saved values before writing a CSV', () => {
  const valid: ImportConflictLocation = {
    issue: 'other_account',
    line: 3,
    firstLine: null,
    pairMember: null,
  };
  for (const invalid of [
    { line: '=42' },
    { line: -1 },
    { issue: 'private' },
    { pairMember: '=1+2' },
    { firstLine: 1 },
    { issue: 'repeated_id', firstLine: 2.5 },
  ])
    expect(() => importConflictCsv([{ ...valid, ...invalid } as ImportConflictLocation])).toThrow(
      'Invalid import conflict location',
    );
});

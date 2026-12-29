import { expect, it } from 'vitest';
import { combineRules, maxRuleBytes, planRules, readRules, writeRules } from './ether-token-rules';
const a = '1:0x' + 'a'.repeat(40),
  b = '1:0x' + 'b'.repeat(40),
  c = '1:0x' + 'c'.repeat(40);
const header = 'ethereum-token-rules-v1\n';
const read = (data: string) => readRules(new TextEncoder().encode(data).buffer);
it('exports sorted manual rules only and reads LF and CRLF', () => {
  const saved = writeRules(
    new Map([
      [b, 'spam'],
      [a, 'keep'],
      [c, 'auto'],
    ]),
  );
  expect(saved).toBe(header + 'keep ' + a + '\nspam ' + b + '\n');
  expect(read(saved.replaceAll('\n', '\r\n'))).toEqual(read(saved));
  expect(() => writeRules(new Map([[a, 'auto']]))).toThrow();
});
it('rejects the whole list on a duplicate, conflict, other chain, malformed line or unknown version', () => {
  const start = header + 'keep ' + a + '\n';
  for (const invalid of [
    'keep ' + a,
    'spam ' + a,
    'spam ' + b.slice(1),
    'auto ' + b,
    'spam 10' + b.slice(1),
    'keep ' + b + ' private',
    'keep ' + b.toUpperCase(),
    'keep ' + b.slice(0, -1),
    '',
    'spam  ' + b,
  ]) {
    expect(() => read(start + invalid + '\n')).toThrow();
  }
  for (const invalid of [header, start.trim(), start.replace('v1', 'v2')])
    expect(() => read(invalid)).toThrow();
  expect(() => readRules(new Uint8Array([255]).buffer)).toThrow();
  expect(() => readRules(new ArrayBuffer(maxRuleBytes + 1))).toThrow();
});
it('plans only exact matches that have no current manual decision', () => {
  const rules = read(header + 'keep ' + a + '\nspam ' + b + '\nspam ' + c + '\n');
  const choices = new Map([[a, 'spam']] as const);
  const tokens = [{ asset: a }, { asset: b }, { asset: c + '0' }];
  expect(planRules(rules, tokens, choices)).toEqual({
    keep: 0,
    spam: 1,
    decided: 1,
    absent: 1,
    additions: new Map([[b, 'spam']]),
  });
  expect(choices.get(a)).toBe('spam');
  expect(planRules(rules, tokens, new Map()).keep).toBe(1);
  expect(rules.size).toBe(3);
});

it('keeps file-only decisions and replaces only individually selected conflicts', () => {
  const outside = '1:0x' + 'd'.repeat(40);
  const original = header + 'keep ' + a + '\nspam ' + b + '\nkeep ' + outside + '\n';
  const rules = read(original);
  const choices = new Map([
    [a, 'spam'],
    [b, 'keep'],
    [c, 'keep'],
    [outside, 'auto'],
  ] as const);
  const initial = combineRules(rules, choices, new Set());
  expect(initial.conflicts).toEqual([
    { asset: a, file: 'keep', preview: 'spam' },
    { asset: b, file: 'spam', preview: 'keep' },
  ]);
  expect(initial.added).toBe(1);
  expect(initial.replaced).toBe(0);
  expect(initial.combined.get(a)).toBe('keep');
  const picked = combineRules(rules, choices, new Set([a, c, outside]));
  expect(picked.replaced).toBe(1);
  expect(read(writeRules(picked.combined))).toEqual(
    new Map([
      [a, 'spam'],
      [b, 'spam'],
      [c, 'keep'],
      [outside, 'keep'],
    ]),
  );
  expect(writeRules(rules)).toBe(original);
  expect(choices.get(b)).toBe('keep');
  expect(combineRules(rules, new Map([[a, 'keep']]), new Set([a])).conflicts).toEqual([]);
});

it('allows a full file but never offers a combined copy that cannot be reloaded', () => {
  const full = new Map<string, 'keep'>();
  for (let i = 0; i < Math.floor((maxRuleBytes - header.length) / 50); i++)
    full.set('1:0x' + i.toString(16).padStart(40, '0'), 'keep');
  const same = combineRules(full, new Map(), new Set());
  expect(same.tooLarge).toBe(false);
  expect(read(writeRules(same.combined)).size).toBe(full.size);
  const large = combineRules(full, new Map([[a, 'keep']]), new Set());
  expect(large.tooLarge).toBe(true);
  expect(() => writeRules(large.combined)).toThrow('size');
});

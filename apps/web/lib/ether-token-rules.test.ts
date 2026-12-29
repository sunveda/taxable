import { expect, it } from 'vitest';
import { maxRuleBytes, planRules, readRules, writeRules } from './ether-token-rules';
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

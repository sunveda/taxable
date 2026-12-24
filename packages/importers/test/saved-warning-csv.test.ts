import { expect, it } from 'vitest';
import { savedWarningCsv } from '../src/index';

it('keeps same-line issues in order and lists file-level issues last without messages', () => {
  const rows = [
    { code: 'assumption', line: null, message: 'private' },
    { code: 'unsupported_type', line: 9, message: 'private' },
    { code: 'invalid_number', line: 2, message: 'private' },
    { code: 'assumption', line: 2, message: 'private' },
  ];
  expect(savedWarningCsv(rows)).toBe(
    'issue,source_line\r\ninvalid_number,2\r\nassumption,2\r\nunsupported_type,9\r\nassumption,\r\n',
  );
  expect(savedWarningCsv(rows, 'assumption')).toBe(
    'issue,source_line\r\nassumption,2\r\nassumption,\r\n',
  );
  expect(rows[0]?.line).toBeNull();
});
it('refuses invalid stored codes or source positions', () => {
  expect(() => savedWarningCsv([{ code: '=private', line: 3 }])).toThrow('Invalid saved warning');
  for (const line of [-1, 0, 2.5, NaN, Infinity])
    expect(() => savedWarningCsv([{ code: 'assumption', line }])).toThrow('Invalid saved warning');
});

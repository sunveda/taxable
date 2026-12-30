import { describe, expect, it } from 'vitest';
import { importCsv, UnknownFormatError } from '../src';
const header =
  '約定日時,取引番号,取引区分,銘柄,注文先（自己または委託の別）,売買,数量,約定レート,建玉損益,建玉損益（円）,取引手数料,レバレッジ手数料,決済損益（円）,円転レート';
const funding = header.replace('レバレッジ手数料', 'ファンディングレート（円）');
const buy = '2025/1/1 0:01:02,90071992547409931,現物,BTC/JPY,自己,買,0.002,8000000,,,0,,,';
const sell =
  '2025/12/31 23:58:30,90071992547409932,現物取引,btc_jpy,委託,売り,0.001,"10,000,000",0,-,10円,0,0,1';
const read = (source: string, ...rows: string[]) =>
  importCsv([source, ...rows].join('\r\n'), { accountId: 'sbi:one' });

describe('SBI VC Trade synthetic spot reports', () => {
  it.each([header, funding])(
    'reads the exact %s layout without converting IDs into numbers',
    (head) => {
      const result = read('\uFEFF"intro\ncontinued"\n' + head, buy, sell);
      expect(result.importer).toMatchObject({
        id: 'sbi-vc.trade-record.csv.v1',
        format: { status: 'unverified' },
      });
      expect(result.events).toEqual([
        {
          id: 'sbi-vc:spot:sbi%3Aone:90071992547409931',
          kind: 'trade',
          timestamp: '2025-01-01T00:01:02+09:00',
          sourceRef: 'line 4',
          accountId: 'sbi:one',
          sent: { asset: 'fiat:JPY', quantity: '16000' },
          received: { asset: 'BTC', quantity: '0.002' },
        },
        {
          id: 'sbi-vc:spot:sbi%3Aone:90071992547409932',
          kind: 'trade',
          timestamp: '2025-12-31T23:58:30+09:00',
          sourceRef: 'line 5',
          accountId: 'sbi:one',
          sent: { asset: 'BTC', quantity: '0.001' },
          received: { asset: 'fiat:JPY', quantity: '10000' },
          fee: { asset: 'fiat:JPY', quantity: '10' },
        },
      ]);
      expect(result.warnings).toMatchObject([
        { line: 4, code: 'assumption', messageJa: expect.any(String) },
        { line: 5, code: 'assumption' },
      ]);
      expect(result.priorEventIdsByLine?.size).toBe(0);
      expect(read(funding, sell).events[0]?.id).toBe(result.events[1]?.id);
      expect(importCsv(head + '\n' + sell, { accountId: 'two' }).events[0]?.id).not.toBe(
        result.events[1]?.id,
      );
    },
  );
  it('avoids rounding before settlement and preserves explicit zones', () => {
    const result = read(
      funding,
      buy.replace('0:01:02', '0:01:02Z').replace('0.002,8000000', '0.0000031,1200000.01'),
    );
    expect(result.events[0]).toMatchObject({
      timestamp: '2025-01-01T00:01:02Z',
      sent: { quantity: '3.720000031' },
    });
  });
  it('withholds all rows sharing an execution number and retains invalid row pointers', () => {
    const result = read(header, buy, sell, buy, buy.replace('現物', '新規'));
    expect(result.stats).toEqual({ rows: 4, imported: 1, skipped: 0 });
    expect(result.events[0]?.sourceRef).toBe('line 3');
    expect([...result.priorEventIdsByLine!.keys()]).toEqual([2, 4, 5]);
    expect(result.warnings.map((w) => w.code)).toEqual([
      'unrecognized_row',
      'assumption',
      'unrecognized_row',
      'unrecognized_row',
    ]);
  });
  it('does not accept cash flows, similar statements or partial headers', () => {
    for (const head of [
      '日時,入出金の種別,暗号資産/通貨,数量,評価レート,入出金額（円）',
      header.replace('注文先（自己または委託の別）,', ''),
      header + ',手数料',
      header + ',数量',
      header.replace('レバレッジ手数料', '謎の手数料'),
    ]) {
      expect(() => read(head, buy)).toThrow(UnknownFormatError);
    }
    expect(() =>
      importCsv(funding + ',レバレッジ手数料' + '\n' + sell, {
        accountId: 'a',
        importerId: 'sbi-vc.trade-record.csv.v1',
      }),
    ).toThrow(UnknownFormatError);
  });
  it.each([
    [buy.replace('現物', '新規'), 'unsupported_type'],
    [buy.replace('現物', '決済'), 'unsupported_type'],
    [buy.replace('現物', 'レバレッジ'), 'unsupported_type'],
    [buy.replace('買', '取消'), 'unsupported_type'],
    [buy.replace('BTC/JPY', 'JPY/JPY'), 'unrecognized_row'],
    [buy.replace('BTC/JPY', 'BTC/USDT'), 'unrecognized_row'],
    [buy.replace('BTC/JPY', 'BTC'), 'unrecognized_row'],
    [buy.replace('2025/1/1', '2025/2/29'), 'invalid_timestamp'],
    [buy.replace('90071992547409931', '9.01E+16'), 'unrecognized_row'],
    [buy.replace('0.002', '-1'), 'invalid_number'],
    [buy.replace('8000000', '0'), 'invalid_number'],
    [buy.replace(',,,0,,,', ',1,,0,,,'), 'unrecognized_row'],
    [sell.replace('10円', '10'), 'invalid_number'],
    [sell.replace('10円', '-10円'), 'invalid_number'],
    [sell.replace('10円', '10 BTC'), 'invalid_number'],
    [sell.replace('10円', '10000円'), 'invalid_number'],
    [sell.replace('10円', ''), 'invalid_number'],
    [sell.replace('10円,0,0,1', '10円,1,0,1'), 'unrecognized_row'],
    [sell.replace('10円,0,0,1', '10円,0,5,1'), 'unrecognized_row'],
    [sell.replace('10円,0,0,1', '10円,0,0,123'), 'unrecognized_row'],
    [buy + ',extra', 'unrecognized_row'],
  ])('withholds ambiguous values at the physical line %s', (row, code) => {
    for (const head of [header, funding]) {
      const result = read(head, row);
      expect(result.events).toEqual([]);
      expect(result.warnings).toMatchObject([{ line: 2, code, messageJa: expect.any(String) }]);
    }
  });
});

import { describe, expect, it } from 'vitest';
import { suggestColumns } from './csv-column-suggestions';
import { targets, validChoices } from './csv-mapper';

describe('heading-only CSV mapping suggestions', () => {
  it('recognizes normalized template labels without activating an import', () => {
    const headings = targets.map((t) => t.toUpperCase().replaceAll('_', '-'));
    const choices = headings.map(() => '');
    const suggestions = suggestColumns(headings, choices);
    expect(suggestions.map((s) => s.target)).toEqual(targets);
    expect(choices.every((choice) => choice === '')).toBe(true);
    expect(validChoices(choices, headings.length)).toBe(false);
  });

  it('distinguishes directions, full-width letters and fee quantities in both languages', () => {
    const headings = [
      '取引日時',
      'Transaction   Type',
      '送付通貨',
      'Amount-out',
      'ＡＳＳＥＴ　ＩＮ',
      '受取数量',
      '手数料通貨',
      'fee_amount',
      '取引ＩＤ',
    ];
    const choices = headings.map(() => '');
    for (const { index, target } of suggestColumns(headings, choices)) choices[index] = target;
    expect(choices).toEqual([
      'timestamp',
      'type',
      'sent_asset',
      'sent_quantity',
      'received_asset',
      'received_quantity',
      'fee_asset',
      'fee_quantity',
      'id',
    ]);
    expect(validChoices(choices, headings.length)).toBe(true);
  });

  it('withholds every competing choice and respects explicit decisions', () => {
    const headings = ['Amount in', '受取数量', 'When', 'Action', 'Transaction ID', 'Private'];
    const choices = ['', '', 'timestamp', '', 'skip', 'type'];
    expect(suggestColumns(headings, choices)).toEqual([]);
    choices[0] = 'skip';
    expect(suggestColumns(headings, choices)).toEqual([{ index: 1, target: 'received_quantity' }]);
    expect(suggestColumns(['type', 'Action', 'Transaction Type'], ['type', '', ''])).toEqual([]);
    expect(suggestColumns(headings, [])).toEqual([]);
  });

  it('leaves generic units, references, archive markers and partial matches unresolved', () => {
    const headings = [
      'Date',
      'Amount',
      'Currency',
      'Reference',
      'Fee',
      'Order ID',
      'txid',
      '入出金数量',
      'Amount in (USD)',
      'fee_qty_jpy',
      'text_encoding',
      'ledger_format',
      '__proto__',
      'constructor',
    ];
    expect(
      suggestColumns(
        headings,
        headings.map(() => ''),
      ),
    ).toEqual([]);
  });
});

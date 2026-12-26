import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { SavedReportComparison } from '../../../lib/api-types';
import { ComparisonChanges } from './comparison-changes';

type Outcomes = NonNullable<SavedReportComparison['correctionOutcomes']>;
const result: SavedReportComparison = {
  before: 'a'.repeat(64),
  after: 'b'.repeat(64),
  changedInputs: ['overrides'],
  changes: [{ path: '/example', change: 'removed', before: 'original' }],
  totalChanges: 1,
  nextOffset: null,
};
const row: Outcomes['rows'][number] = {
  overrideId: 'a&<1>',
  eventId: '<event>',
  before: { status: 'applied', details: true },
  after: { status: 'event_not_found', reason: 'matched_transfer_source', details: true },
};
const changes = { added: 0, removed: 0, changed: 1, rows: [row] };

function render(outcomes?: Outcomes, savedAfter = true, lang: 'en' | 'ja' = 'en') {
  return renderToStaticMarkup(
    createElement(ComparisonChanges, {
      result: { ...result, ...(outcomes && { correctionOutcomes: outcomes }) },
      pathname: '/report/saved/compare',
      query: {},
      offset: '0',
      savedAfter,
      lang,
    }),
  );
}

it('encodes the correction ID and links each saved side to its own evidence', () => {
  const html = render(changes);
  expect(html).toContain('&lt;event&gt;');
  expect(html).toContain('View differences (1 of 1)');
  for (const id of [result.before, result.after]) {
    expect(html).toContain(
      '/report/saved/' + id + '/figures?correction=a%26%3C1%3E#linked-corrections',
    );
  }
  expect(html).toContain('/example');
});

it('shows the Japanese transfer explanation but never links an unsaved preview', () => {
  const html = render(changes, false, 'ja');
  expect(html).toContain('振替の一部');
  expect(html).toContain('修正の詳細 · 変更前');
  expect(html).not.toContain(result.after);
  expect(html).not.toContain('event_not_found');
});

it('distinguishes missing evidence from a missing outcome, with separate preview guidance', () => {
  const outcomes = {
    added: 11,
    removed: 0,
    changed: 0,
    rows: [{ ...row, before: null, after: { status: 'applied' as const, details: false } }],
  };
  const html = render(outcomes);
  expect(html).not.toContain('/figures');
  expect(html).toContain('View differences (1 of 11)');
  expect(html).toContain('Download all changes as JSON');
  expect(render(outcomes, false)).toContain('save this calculation');
});

it('distinguishes unchanged outcomes from reports without a summary', () => {
  const html = render({ ...changes, changed: 0, rows: [] });
  expect(html).toContain('All correction statuses and reasons match');
  expect(html).not.toContain('<details');
  expect(render()).not.toContain('Correction outcomes');
  expect(render()).toContain('original');
});

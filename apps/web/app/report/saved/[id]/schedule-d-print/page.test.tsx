import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import ScheduleD from './page';

const { download, session } = vi.hoisted(() => ({ download: vi.fn(), session: vi.fn() }));
vi.mock('../../../../../lib/backend', () => ({
  getBackend: () => ({ mode: 'api', downloadSavedCalculation: download }),
}));
vi.mock('../../../../../lib/session', () => ({ getSession: session }));

const id = 'c'.repeat(64);
const statementId = '33333333-aaaa-4aaa-bbbb-000000000000';
const columns = {
  proceeds: '10.00',
  costBasis: '11.25',
  gain: '-1.25',
  adjustment: null,
  adjustmentCode: null,
};
const drafts = ['G', 'H', 'J', 'K'].map((box, index) => ({
  sourceLine: index + 2,
  status: 'draft',
  columns: { ...columns, box },
}));
const proposal = {
  sourceLine: 6,
  status: 'verify_basis_correction',
  columns: { ...columns, box: 'G', adjustmentCode: 'B', adjustment: '0.50', gain: '-0.75' },
};
const entries = [
  ...drafts,
  proposal,
  { sourceLine: 7, status: 'needs_review', reason: 'unresolved_match' },
];
const broker = {
  accountName: 'broker',
  statementId,
  lines: entries.map((row) => ({
    sourceLine: row.sourceLine,
    disposalIds: row.sourceLine === 7 ? [] : [String(row.sourceLine)],
  })),
  form8949Worksheet: { status: 'available', entries },
};
const sales = {
  accountName: 'vault',
  statementIds: [],
  entries: [
    { disposalId: 'i', status: 'draft', columns: { ...columns, box: 'I' } },
    { disposalId: 'l', status: 'draft', columns: { ...columns, box: 'L' } },
    { disposalId: 'pending', status: 'awaiting_confirmation', reviewKey: 'private-key' },
  ],
};
const saved = {
  provenance: { reportId: id },
  rulePack: { id: 'us' },
  summary: { model: 'us_capital_gains' },
  reportingCurrency: 'USD',
  taxYear: 2025,
  issues: [{ message: 'private-issue' }],
  reconciliation: broker,
  unreportedSalesWorksheet: sales,
  disposals: [
    ...['2', '3', '4', '5', '6'].map((id) => ({
      id,
      accountId: 'broker',
      term: ['4', '5'].includes(id) ? 'long' : 'short',
    })),
    ...['i', 'l', 'pending'].map((id) => ({
      id,
      accountId: 'vault',
      term: id === 'l' ? 'long' : 'short',
    })),
  ],
};
async function render(report: unknown, status = 200) {
  download.mockResolvedValueOnce(Response.json(report, { status }));
  return renderToStaticMarkup(await ScheduleD({ params: Promise.resolve({ id }) }));
}
beforeEach(() => {
  download.mockReset();
  session.mockResolvedValue({ userId: 'owner', lang: 'en', taxYear: 2026, jurisdiction: 'jp' });
});

it('routes six 2025 digital asset boxes to the Form 8949 line 2 references, without pooling corrections', async () => {
  const html = await render(saved);
  expect(download).toHaveBeenCalledExactlyOnceWith('owner', id, true);
  for (const [box, line] of Object.entries({ G: '1b', H: '2', I: '3', J: '8b', K: '9', L: '10' })) {
    expect(html).toContain(
      'Box ' +
        box +
        ' → Schedule D Line ' +
        line +
        ' <small>USD · ' +
        id.slice(0, 12) +
        '</small></h3>',
    );
  }
  expect(html.match(/Box G →/g)).toHaveLength(2);
  expect(html.match(/<dd>-1.25<\/dd>/g)).toHaveLength(6);
  expect(html).toContain('Statement rows excluded for review · 1');
  expect(html).toContain('awaiting confirmation or needing review · 1');
  expect(html).toContain('Proposed basis corrections');
  expect(html).toContain('<dd>0.50</dd>');
  expect(html).toContain('<dd>-0.75</dd>');
  expect(html).not.toContain('private-');
  expect(html).not.toContain('20.00');
  expect(html).toContain('referrerPolicy="no-referrer"');
});

it('allows either worksheet and separates explicit zero from blank adjustments', async () => {
  const accountOnly = await render({ ...saved, reconciliation: undefined });
  expect(accountOnly).toContain('Box I');
  expect(accountOnly).not.toContain('Box G');
  const zero = {
    ...proposal,
    columns: { ...proposal.columns, box: 'H', adjustment: '0.00', gain: '-1.25' },
  };
  const brokerOnly = await render({
    ...saved,
    unreportedSalesWorksheet: undefined,
    reconciliation: {
      ...broker,
      form8949Worksheet: { status: 'available', entries: [...drafts, zero, entries[5]] },
    },
  });
  expect(brokerOnly).toContain('<dd>0.00</dd>');
  expect(brokerOnly).toContain('<dd>—</dd>');
  expect(brokerOnly).not.toContain('Box I');
});

it('withholds all groups for incomplete, ambiguous, inconsistent, or unsupported reports', async () => {
  for (const patch of [
    { taxYear: 2026 },
    { reportingCurrency: 'JPY' },
    { rulePack: { id: 'jp' } },
    { provenance: { reportId: 'other' } },
    { reconciliation: undefined, unreportedSalesWorksheet: undefined },
    { disposals: saved.disposals.slice(1) },
    { reconciliation: { ...broker, lines: broker.lines.slice(1) } },
    { reconciliation: { ...broker, statementId: 'bogus' } },
    { unreportedSalesWorksheet: { ...sales, entries: sales.entries.slice(1) } },
    { unreportedSalesWorksheet: { ...sales, entries: [...sales.entries, sales.entries[0]] } },
    { unreportedSalesWorksheet: { ...sales, statementIds: [statementId] } },
    ...[
      null,
      drafts[1],
      { ...drafts[0], status: 'invalid' },
      ...[{ gain: '12.1' }, { box: 'J' }, { costBasis: '11.250' }, { adjustment: '0.00' }].map(
        (change) => ({ ...drafts[0], columns: { ...drafts[0]!.columns, ...change } }),
      ),
    ].map((first) => ({
      reconciliation: {
        ...broker,
        form8949Worksheet: { status: 'available', entries: [first, ...entries.slice(1)] },
      },
    })),
  ]) {
    const html = await render({ ...saved, ...patch });
    expect(html).toContain('role="alert"');
    expect(html).not.toContain('Print or save');
    expect(html).not.toContain('Box G');
  }
  expect(await render(saved, 206)).toContain('role="alert"');
});

it('does not count a statement disposal again as unreported for the same account', async () => {
  const account = {
    accountName: 'broker',
    statementIds: [statementId],
    entries: broker.lines
      .slice(0, 5)
      .map((r) => ({ disposalId: String(r.sourceLine), status: 'reported' })),
  };
  expect(await render({ ...saved, unreportedSalesWorksheet: account })).toContain('Box G');
  const overlap = {
    ...account,
    entries: [{ ...sales.entries[0], disposalId: '2' }, ...account.entries.slice(1)],
  };
  expect(await render({ ...saved, unreportedSalesWorksheet: overlap })).toContain('role="alert"');
});

it('offers Japanese labels and refuses malformed report paths before a read', async () => {
  session.mockResolvedValue({ userId: 'owner', lang: 'ja' });
  const html = renderToStaticMarkup(
    await ScheduleD({ params: Promise.resolve({ id: '../other' }) }),
  );
  expect(html).toContain('role="alert"');
  expect(download).not.toHaveBeenCalled();
  expect(await render(saved)).toContain('区分 L → Schedule D 行 10');
});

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
  description: '1 SAMPLE',
  dateAcquired: '2024-02-29',
  dateSold: '2025-11-01',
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

async function browse(query: Record<string, string | string[]>, report: unknown = saved) {
  download.mockResolvedValueOnce(Response.json(report));
  return renderToStaticMarkup(
    await ScheduleD({ params: Promise.resolve({ id }), searchParams: Promise.resolve(query) }),
  );
}

it('scopes entries by source and stage, including proposals in a shared box', async () => {
  const plain = await render(saved);
  expect(plain).toContain(
    'id="subtotal-draft-G" href="?group=draft-G&amp;offset=0#schedule-items"',
  );
  expect(plain).not.toContain('id="schedule-items"');
  const ordinary = (await browse({ group: 'draft-G' })).split('id="schedule-items"')[1]!;
  expect(ordinary).toContain('Statement line <bdi>2</bdi>');
  expect(ordinary).not.toContain('Statement line <bdi>6</bdi>');
  expect(ordinary).toContain('href="#subtotal-draft-G"');
  const proposed = (await browse({ group: 'correction-G', offset: '0' })).split(
    'id="schedule-items"',
  )[1]!;
  expect(proposed).toContain('Statement line <bdi>6</bdi>');
  expect(proposed).not.toContain('Statement line <bdi>2</bdi>');
  expect(proposed).toContain('<dd>0.50</dd>');
  expect(proposed).toContain('href="#subtotal-correction-G"');
  const account = (await browse({ group: 'confirmed-L' })).split('id="schedule-items"')[1]!;
  expect(account).toContain('Disposal ID <bdi>l</bdi>');
  expect(account).not.toContain('pending');
  expect(account).not.toContain('private-key');
});

it('pages by 25 matching rows in worksheet order while preserving all subtotals', async () => {
  const entries = Array.from({ length: 51 }, (_, i) => ({
    ...sales.entries[1],
    disposalId: 'long-' + (51 - i),
  }));
  const report = {
    ...saved,
    unreportedSalesWorksheet: { ...sales, entries: [sales.entries[0], ...entries] },
    disposals: [
      ...saved.disposals.filter((d) => d.id !== 'pending' && d.id !== 'l'),
      ...entries.map((d) => ({ id: d.disposalId, term: 'long', accountId: 'vault' })),
    ],
  };
  const html = await browse({ group: 'confirmed-L', offset: '25' }, report);
  const parts = html.split('id="schedule-items"');
  expect(parts[0]).toContain('<dd>-63.75</dd>');
  expect(parts[1]!.match(/Disposal ID/g)).toHaveLength(25);
  expect(parts[1]).toContain('Rows 26–50 / 51');
  expect(parts[1]).toContain('long-26</bdi>');
  expect(parts[1]).toContain('long-2</bdi>');
  expect(parts[1]).not.toContain('long-1</bdi>');
  for (const offset of [0, 50])
    expect(parts[1]).toContain(
      'href="?group=confirmed-L&amp;offset=' + offset + '#schedule-items"',
    );
  const last = await browse({ group: 'confirmed-L', offset: '50' }, report);
  expect(last).toContain('long-1</bdi>');
  expect(await browse({ sale: '56' }, report)).toBe(last);
  expect(await browse({ sale: '31' }, report)).toBe(html);
  expect(last).not.toContain('>Next page</a>');
  expect(last).toContain('href="#subtotal-confirmed-L"');
});

it('reports ambiguous or invalid page requests without substituting a different group', async () => {
  for (const query of [
    { offset: '25' },
    { group: 'draft-g' },
    { group: 'draft-L' },
    { group: 'correction-H' },
    { group: ['draft-G', 'correction-G'] },
    ...['00', '-1', '1', '25', '1e2', '0.0', '999999999999', ['0', '0']].map((offset) => ({
      group: 'draft-G',
      offset,
    })),
  ]) {
    const html = await browse(query);
    expect(html).toContain('role="alert"');
    expect(html).not.toContain('Statement line <bdi>');
    expect(html).not.toContain('Disposal ID <bdi>');
    expect(html).toContain('Print or save');
  }
});

it('traces all sales on a grouped line even when the statement order differs from the ledger', async () => {
  const lines = broker.lines
    .map((row) => (row.sourceLine === 2 ? { ...row, disposalIds: ['extra', '2'] } : row))
    .reverse();
  const report = {
    ...saved,
    disposals: [...saved.disposals, { id: 'extra', accountId: 'broker', term: 'short' }],
    reconciliation: { ...broker, lines },
  };
  const html = await browse({ group: 'draft-G' }, report);
  for (const index of [8, 0]) {
    expect(html).toContain(
      'id="schedule-sale-' +
        index +
        '" href="/report/saved/' +
        id +
        '/figures?path=%2Fdisposals%2F' +
        index +
        '%2Fgain&amp;worksheet=schedule"',
    );
    expect(await browse({ sale: String(index) }, report)).toBe(html);
  }
  expect(html.match(/Explain ledger gain/g)).toHaveLength(2);
  expect(html.indexOf('Sale #9')).toBeLessThan(html.indexOf('Sale #1'));
  expect(html).not.toContain('schedule-sale-4');
  expect(await browse({ sale: '4' }, report)).toBe(await browse({ group: 'correction-G' }, report));
  expect(await browse({ sale: '6' }, report)).toBe(await browse({ group: 'confirmed-L' }, report));
});

it('rejects invalid, excluded or ambiguous sale returns', async () => {
  for (const query of [
    { sale: '0', group: 'draft-G' },
    { sale: '0', offset: '0' },
    ...['', '00', '-1', '7', '8', '1e0', '0.0', '999999999999', ['1', '1']].map((sale) => ({
      sale,
    })),
  ]) {
    const html = await browse(query);
    expect(html).toContain('role="alert"');
    expect(html).not.toContain('schedule-sale-');
  }
});

it('prints every saved entry in the requested subtotal, with a single total and without sale IDs', async () => {
  const many = Array.from({ length: 51 }, (_, i) => ({
    ...sales.entries[1],
    disposalId: 'private-sale-' + i,
    columns: { ...columns, box: 'L', description: '1 ASSET' + i },
  }));
  const html = await browse(
    { printGroup: 'confirmed-L' },
    {
      ...saved,
      unreportedSalesWorksheet: { ...sales, entries: many },
      disposals: [
        ...saved.disposals.filter((d) => d.accountId === 'broker'),
        ...many.map((r) => ({ id: r.disposalId, term: 'long', accountId: 'vault' })),
      ],
    },
  );
  expect(html).toContain('href="/report/saved/' + id + '/schedule-d-print#subtotal-confirmed-L"');
  expect(html.match(/scope="row"/g)).toHaveLength(52);
  expect(html.match(/ledger-total/g)).toHaveLength(1);
  expect(html).toContain('Subtotal (51)');
  expect(html).not.toContain('Part total');
  expect(html.match(/1 ASSET\d+/g)).toEqual(many.map((d) => d.columns.description));
  expect(html).toContain('<bdi>-63.75</bdi>');
  expect(html).not.toContain('private-sale-');
  expect(html).not.toContain('Statement line');
  expect(html).not.toContain('schedule-sale');
  expect(html).not.toContain('private-issue');
});

it('prints separate drafts and proposals including explicit zero adjustments', async () => {
  const plain = await render(saved);
  expect(Array.from(plain.matchAll(/href="\?printGroup=([^"]+)"/g), (match) => match[1])).toEqual([
    'all',
    'draft-G',
    'draft-H',
    'draft-J',
    'draft-K',
    'correction-G',
    'confirmed-I',
    'confirmed-L',
  ]);
  const draft = await browse({ printGroup: 'draft-G' });
  expect(draft).toContain('(a) Description');
  expect(draft).toContain('(h)');
  expect(draft).not.toContain('Proposed corrections');
  expect(draft).not.toContain('<bdi>B</bdi>');
  const amended = {
    ...proposal,
    columns: { ...proposal.columns, dateAcquired: 'VARIOUS', adjustment: '0.00', gain: '-1.25' },
  };
  const report = {
    ...saved,
    reconciliation: {
      ...broker,
      form8949Worksheet: { status: 'available', entries: [...drafts, amended, entries.at(-1)] },
    },
  };
  const correction = await browse({ printGroup: 'correction-G' }, report);
  expect(correction).toContain('Proposed corrections only');
  expect(correction).toContain('<bdi>B</bdi>');
  expect(correction).toContain('<bdi>VARIOUS</bdi>');
  expect(correction.match(/<bdi>0\.00<\/bdi>/g)).toHaveLength(2);
  expect(correction.match(/scope="row"/g)).toHaveLength(2);
  session.mockResolvedValue({ userId: 'owner', lang: 'ja' });
  expect(await browse({ printGroup: 'correction-G' })).toContain('取得費の修正案のみ');
});

it('refuses ambiguous print requests and incomplete or impossible saved dates', async () => {
  for (const query of [
    { printGroup: ['draft-G', 'confirmed-L'] },
    { printGroup: 'draft-G', offset: '0' },
    { printGroup: 'draft-G', sale: '1' },
    { printGroup: 'confirmed-L', group: 'confirmed-L' },
    { printGroup: 'draft-I' },
  ]) {
    const html = await browse(query);
    expect(html).toContain('role="alert"');
    expect(html).not.toContain('Print or save');
  }
  for (const patch of [
    { description: ' ' },
    { description: null },
    { dateSold: '2025-02-29' },
    { dateAcquired: '2025-12-01' },
    { dateSold: '2024-11-01' },
    { dateAcquired: '2024-02-30' },
    { dateSold: 'VARIOUS' },
  ]) {
    const first = { ...drafts[0], columns: { ...drafts[0]!.columns, ...patch } };
    const html = await browse(
      { printGroup: 'draft-G' },
      {
        ...saved,
        reconciliation: {
          ...broker,
          form8949Worksheet: { status: 'available', entries: [first, ...entries.slice(1)] },
        },
      },
    );
    expect(html).toContain('role="alert"');
    expect(html).not.toContain('<table');
    expect(html).not.toContain('Print or save');
  }
});

it('prints a complete packet in summary order with one control and separate subtotals', async () => {
  const html = await browse({ printGroup: 'all' });
  expect(html).toContain('href="/report/saved/' + id + '/schedule-d-print#all-sheets"');
  expect(html.match(/<button/g)).toHaveLength(1);
  expect(html).toContain('2025 Form 8949 review packet (7)');
  expect(html).toContain('id="index-correction-G" href="#sheet-correction-G"');
  expect(html).toContain('id="sheet-correction-G" tabindex="-1"');
  expect(html).toContain('href="#index-correction-G"');
  expect(html.match(/<table /g)).toHaveLength(7);
  expect(html.match(/class="ledger-total"/g)).toHaveLength(7);
  expect(html.match(/Proposed corrections only/g)).toHaveLength(1);
  expect(html).toContain('Statement rows excluded for review · 1');
  expect(html).toContain('Sales excluded as reported, awaiting confirmation or needing review · 1');
  expect(html).not.toContain('private-issue');
  expect(
    Array.from(
      html.matchAll(/<h2>(\d) \/ 7 · 2025 Form 8949 review sheet · Box ([G-L])<\/h2>/g),
      (m) => m.slice(1).join(''),
    ),
  ).toEqual(['1G', '2H', '3J', '4K', '5G', '6I', '7L']);
});

it('refuses a partial packet while leaving a valid single group accessible', async () => {
  const incomplete = { ...sales.entries[1], columns: { ...columns, box: 'L', dateSold: 'wrong' } };
  const report = {
    ...saved,
    unreportedSalesWorksheet: {
      ...sales,
      entries: [sales.entries[0], incomplete, sales.entries[2]],
    },
  };
  expect(await browse({ printGroup: 'draft-G' }, report)).toContain('<table');
  for (const query of [
    { printGroup: 'all' },
    { printGroup: 'all', sale: '0' },
    { printGroup: 'all', group: 'confirmed-L' },
    { printGroup: ['all', 'all'] },
  ]) {
    const html = await browse(query, report);
    expect(html).toContain('role="alert"');
    expect(html).not.toContain('Print or save');
    expect(html).not.toContain('<table');
  }
});

it('omits the packet option if all sales are awaiting confirmation', async () => {
  const report = {
    ...saved,
    reconciliation: undefined,
    disposals: saved.disposals.filter((d) => d.id === 'pending'),
    unreportedSalesWorksheet: { ...sales, entries: [sales.entries[2]] },
  };
  const page = await render(report);
  expect(page).toContain('Print or save');
  expect(page).not.toContain('?printGroup=all');
  expect(await browse({ printGroup: 'all' }, report)).toContain('role="alert"');
});

it('shows exclusion reasons by source and never exposes confirmation keys', async () => {
  const plain = await render(saved);
  expect(plain).toContain(
    'href="?group=statement-unresolved_match&amp;offset=0#schedule-items">Match unresolved (1)',
  );
  expect(plain).toContain('Awaiting confirmation (1)');
  const rows = await browse({ group: 'statement-unresolved_match' });
  expect(rows).toContain('Statement line <bdi>7</bdi>');
  expect(rows).not.toContain('Disposal ID <bdi>');
  expect(rows).toContain('href="#reason-statement-unresolved_match"');
  const pending = await browse({ group: 'account-awaiting_confirmation' });
  expect(pending).toContain('Disposal ID <bdi>pending</bdi>');
  expect(pending).not.toContain('private-');
  expect(pending).not.toContain('Statement line <bdi>');
  expect(await browse({ printGroup: 'all' })).not.toContain('reason-account-');
});

it('separates identical reason codes and reported sales across worksheets in Japanese', async () => {
  session.mockResolvedValue({ userId: 'owner', lang: 'ja' });
  const row = { sourceLine: 7, status: 'needs_review', reason: 'holding_period' };
  const combined = {
    ...saved,
    reconciliation: {
      ...broker,
      form8949Worksheet: { status: 'available', entries: [...drafts, proposal, row] },
    },
    unreportedSalesWorksheet: {
      ...sales,
      entries: [
        { disposalId: 'i', status: 'needs_review', reason: 'holding_period' },
        { disposalId: 'l', status: 'reported' },
        { disposalId: 'pending', status: 'needs_review', reason: 'statement_match' },
      ],
    },
  };
  const result = await browse({ group: 'account-holding_period' }, combined);
  expect(result).toContain('id="reason-statement-holding_period"');
  expect(result).toContain('集計対象外の売却 · 保有期間が未確定');
  expect(result).toContain('現行の明細に記載あり (1)');
  expect(result).toContain('明細との対応が不明 (1)');
  expect(result).toContain('処分ID <bdi>i</bdi>');
  expect(result).not.toContain('<bdi>l</bdi>');
  expect(result).not.toContain('<bdi>7</bdi>');
  expect(await browse({ group: 'account-reported' }, combined)).toContain('処分ID <bdi>l</bdi>');
});

it('paginates excluded sales in worksheet order without adding any to drafts', async () => {
  const ids = Array.from({ length: 51 }, (_, i) => 'sale-' + (51 - i));
  const report = {
    ...saved,
    reconciliation: undefined,
    unreportedSalesWorksheet: {
      ...sales,
      entries: ids.map((disposalId) => ({
        disposalId,
        status: 'awaiting_confirmation',
        reviewKey: 'secret',
      })),
    },
    disposals: [...ids].reverse().map((id) => ({ id, accountId: 'vault' })),
  };
  const html = await browse({ group: 'account-awaiting_confirmation', offset: '25' }, report);
  expect(html).toContain('Awaiting confirmation (51)');
  expect(await browse({ excludedSale: '25' }, report)).toBe(html);
  const end = await browse({ excludedSale: '0' }, report);
  expect(end).toContain('Rows 51–51 / 51');
  expect(end).toContain('Disposal ID <bdi>sale-1</bdi>');
  expect(end).toContain('id="schedule-sale-0"');
  expect(end).not.toContain('secret');
  expect(html).toContain('Rows 26–50 / 51');
  expect(html.match(/Disposal ID <bdi>/g)).toHaveLength(25);
  expect(html).toContain('<bdi>sale-26</bdi>');
  expect(html).toContain('<bdi>sale-2</bdi>');
  expect(html).not.toContain('<bdi>sale-1</bdi>');
  expect(html).not.toContain('secret');
  expect(html).not.toContain('?printGroup');
  for (const offset of [0, 50])
    expect(html).toContain(
      '?group=account-awaiting_confirmation&amp;offset=' + offset + '#schedule-items',
    );
});

it('rejects conflicting, empty or noncanonical exclusion selections', async () => {
  const group = 'account-awaiting_confirmation';
  for (const query of [
    { group, sale: '1' },
    { group: [group, group] },
    { group: 'statement-reported' },
    { group: 'account-draft' },
    ...['00', '1', '25', '-1', '2e3', ['0', '25']].map((offset) => ({ group, offset })),
    { group, printGroup: 'all' },
    { printGroup: group },
  ]) {
    const html = await browse(query);
    expect(html).toContain('role="alert"');
    expect(html).not.toContain('Disposal ID <bdi>');
    expect(html).not.toContain('<table');
  }
});

it('preserves a legacy exclusion count without reflecting an arbitrary saved reason', async () => {
  const report = {
    ...saved,
    unreportedSalesWorksheet: {
      ...sales,
      entries: [
        ...sales.entries.slice(0, 2),
        { disposalId: 'pending', status: 'needs_review', reason: 'private-reason' },
      ],
    },
  };
  const html = await browse({ group: 'account-unknown' }, report);
  expect(html).toContain('Review reason unavailable (1)');
  expect(html).toContain('Disposal ID <bdi>pending</bdi>');
  expect(html).not.toContain('private-');
});

it('returns a sale to its original exclusion even if it also contributes to a statement subtotal', async () => {
  const report = {
    ...saved,
    unreportedSalesWorksheet: {
      accountName: broker.accountName,
      statementIds: [statementId],
      entries: saved.disposals
        .filter((row) => row.accountId === broker.accountName)
        .map((row) => ({ disposalId: row.id, status: 'reported' }))
        .reverse(),
    },
  };
  const excluded = await browse({ excludedSale: '0' }, report);
  expect(excluded).toBe(await browse({ group: 'account-reported' }, report));
  expect(excluded).toContain('href="#reason-account-reported"');
  expect(excluded).toContain(
    'id="schedule-sale-0" href="/report/saved/' +
      id +
      '/figures?path=%2Fdisposals%2F0%2Fgain&amp;worksheet=excluded"',
  );
  expect(excluded.indexOf('Sale #5')).toBeLessThan(excluded.indexOf('Sale #1'));
  const included = await browse({ sale: '0' }, report);
  expect(included).toContain('href="#subtotal-draft-G"');
  expect(included).not.toContain('worksheet=excluded');
});

it('does not guess a ledger sale from an unresolved statement or an invalid exclusion return', async () => {
  const unresolved = await browse({ group: 'statement-unresolved_match' });
  expect(unresolved).not.toContain('schedule-sale-');
  for (const query of [
    { excludedSale: '7', group: 'account-awaiting_confirmation' },
    { excludedSale: '7', offset: '0' },
    { excludedSale: '7', sale: '7' },
    { excludedSale: '7', printGroup: 'all' },
    ...['0', '5', '6', '8', '07', '7.0', '7e0', '-1', '', ['7', '7']].map((excludedSale) => ({
      excludedSale,
    })),
  ]) {
    const html = await browse(query);
    expect(html).toContain('role="alert"');
    expect(html).not.toContain('schedule-sale-');
    expect(html).not.toContain('<table');
  }
});

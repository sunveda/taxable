import { hash } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { parseBrokerStatement } from '@svdt/importers';
import StatementPage from './page';

const { getStatement, getStatementSource, calculate } = vi.hoisted(() => ({
  getStatement: vi.fn(),
  calculate: vi.fn(),
  getStatementSource: vi.fn(),
}));
vi.mock('../../../lib/session', () => ({
  getSession: async () => ({ userId: 'owner', lang: 'en', jurisdiction: 'us', method: 'FIFO' }),
}));
vi.mock('../../../lib/backend', () => ({
  getBackend: () => ({ mode: 'demo', getStatement, getStatementSource, calculate }),
}));

it('keeps the checksum-pinned original available when a normalized row is missing', async () => {
  const id = '23ce0e61-7461-40df-9906-d8e46b269b83';
  const csv =
    'kind,asset,quantity,date_sold,proceeds_usd,basis_usd,coverage\nsale,BTC,1,2025-06-01,50,10,covered';
  const sha256 = hash('sha256', csv);
  getStatement.mockResolvedValueOnce({ id, sha256, taxYear: 2025, lineCount: 1, lines: [] });
  getStatementSource.mockResolvedValueOnce(new Response(csv));
  const html = renderToStaticMarkup(
    await StatementPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }),
  );
  expect(html).toContain('/broker-statements/' + id + '/source?sha256=' + sha256);
  expect(html).toContain('Could not verify the statement rows');
  expect(html).not.toContain('<table');
  expect(html).not.toContain('/snapshot?');
});

async function review(query: Record<string, string | string[]>, mode = 'normal') {
  const id = '23ce0e61-7461-40df-9906-d8e46b269b83';
  const taxYear = mode === 'unsupported' ? 2026 : 2025;
  const csv = [
    'kind,asset,quantity,date_sold,proceeds_usd,basis_usd,coverage',
    ...Array.from(
      { length: mode === 'large' ? 1000 : 31 },
      (_, i) => `sale,BTC,1,${taxYear}-06-01,${100 + i},10,covered`,
    ),
  ].join('\n');
  const lines = parseBrokerStatement(csv, taxYear);
  const sha256 = hash('sha256', csv);
  const accountName = 'exchange';
  getStatement.mockResolvedValueOnce({
    id,
    sha256,
    taxYear,
    lineCount: lines.length,
    lines,
    accountName,
  });
  getStatementSource.mockResolvedValueOnce(new Response(csv));
  const outcomes = lines.map(({ sourceLine }) => ({
    sourceLine,
    statuses:
      sourceLine === 2
        ? ['matched']
        : sourceLine === 32
          ? ['proceeds_mismatch', 'basis_mismatch']
          : ['basis_mismatch'],
    disposalIds: sourceLine === 32 ? ['sale-32'] : [],
  }));
  const entries = lines.map(({ sourceLine }) =>
    mode === 'mixed' && sourceLine >= 29
      ? {
          sourceLine,
          status: sourceLine === 29 ? 'verify_basis_correction' : 'draft',
          columns: {
            box: ['G', 'H', 'J', 'K'][sourceLine - 29],
            proceeds: '101.55',
            costBasis: '120.00',
            adjustmentCode: sourceLine === 29 ? 'B' : null,
            adjustment: sourceLine === 29 ? '-2.05' : null,
            gain: sourceLine === 29 ? '-20.50' : '-18.45',
          },
        }
      : {
          sourceLine,
          status: 'needs_review',
          reason: mode === 'mixed' && sourceLine === 2 ? 'engine_issue' : 'holding_period',
        },
  );
  const sales =
    mode === 'sales'
      ? Array.from({ length: 103 }, (_, i) => ({
          disposalId: 'lot-' + i,
          status: i % 2 ? 'not_on_form' : 'needs_review',
        }))
      : [{ disposalId: 'other', status: 'not_on_form' }];
  if (mode === 'duplicate') outcomes[1] = outcomes[0]!;
  if (mode === 'missing') entries.pop();
  if (mode === 'offline') calculate.mockRejectedValueOnce(new Error('offline'));
  else
    calculate.mockResolvedValueOnce({
      taxYear,
      reportingCurrency: 'USD',
      rulePack: { id: 'us' },
      timeZone: 'America/New_York',
      disposals: [
        { id: 'sale-32', eventId: 'sale & /#32' },
        ...sales.map(({ disposalId }) => ({
          id: disposalId,
          eventId: disposalId + '/id',
          quantity: '0.5',
          asset: 'ETH',
          disposedAt: '2025-11-30T00:30:00Z',
        })),
      ],
      transferMatches: [],
      reconciliation: {
        statementId: id,
        statementSha256: sha256,
        accountName,
        toleranceUsd: '0.01',
        lines: outcomes.reverse(),
        unpairedDisposals: sales,
        ...(mode === 'legacy'
          ? {}
          : {
              form8949Worksheet:
                mode === 'unsupported'
                  ? { status: 'unsupported_year', entries: [] }
                  : { status: 'available', entries: entries.reverse() },
            }),
      },
    });
  return renderToStaticMarkup(
    await StatementPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve(query) }),
  );
}

it('pages the same source lines in both tables in original order and keeps the active filters', async () => {
  const first = await review({ status: 'basis_mismatch', worksheet: 'needs_review' });
  expect(first).toContain('Basis differs (30)');
  expect(first).toContain('Proceeds differ (1)');
  expect(first).toContain('Review required (31)');
  expect(first).toContain(
    'status=basis_mismatch&amp;worksheet=needs_review&amp;page=2#statement-review',
  );
  for (const prefix of ['broker-line-', 'worksheet-line-']) {
    expect(first.match(new RegExp('id="' + prefix + '[0-9]+"', 'g'))).toHaveLength(25);
    expect(first.indexOf('id="' + prefix + '3"')).toBeLessThan(
      first.indexOf('id="' + prefix + '27"'),
    );
    expect(first).not.toContain('id="' + prefix + '28"');
  }
  const last = await review({ status: 'basis_mismatch', page: '999' });
  expect(last).toContain('id="worksheet-line-32"');
  expect(last).toContain('id="broker-line-28"');
  expect(last).not.toContain('id="broker-line-27"');
  expect(last).toContain('status=basis_mismatch#statement-review');
});

it('opens the exact source and worksheet pair and links both matched and unpaired sales', async () => {
  const html = await review({ line: '32', status: 'proceeds_mismatch' });
  expect(html).toContain('href="#worksheet-line-32"');
  expect(html).toContain('href="#broker-line-32"');
  expect(html).toContain('/transactions?eventId=sale+%26+%2F%2332');
  expect(html).toContain('/transactions?eventId=other%2Fid');
  expect(html).not.toContain('id="broker-line-31"');
  expect(html).toContain('sale-32');
});

it('keeps unpaired sales and original downloads visible when no line matches', async () => {
  const html = await review({ line: '2', status: 'basis_mismatch' });
  expect(html).toContain('No statement rows match');
  expect(html).toContain('/transactions?eventId=other%2Fid');
  expect(html).toContain('/source?sha256=');
  expect(html).not.toContain('<table');
});

it.each(['duplicate', 'missing', 'offline'])(
  'preserves verified source lines without showing a misleading %s comparison',
  async (mode) => {
    const html = await review({ line: '32', status: 'matched' }, mode);
    expect(html).toContain('id="broker-line-32"');
    expect(html).toContain('role="alert"');
    expect(html).not.toContain('id="worksheet-line-');
    expect(html).not.toContain('sale-32');
    expect(html).not.toContain('name="status"');
  },
);

it('supports older reports without a worksheet and rejects ambiguous filters', async () => {
  const html = await review({ line: '32' }, 'legacy');
  expect(html).toContain('id="broker-line-32"');
  expect(html).not.toContain('href="#worksheet-line-');
  expect(html).not.toContain('name="worksheet"');
  for (const query of [
    { line: ['2', '3'] },
    { line: '2.1' },
    { status: 'constructor' },
    { worksheet: 'not_in_engine' },
    { detail: ['holding_period', 'G'] },
    { detail: 'I' },
    { detail: 'constructor' },
  ]) {
    expect(await review(query)).toContain('Check the filters');
  }
});

it('keeps ledger filters available outside the worksheet year without linking to a missing draft', async () => {
  const html = await review({ status: 'proceeds_mismatch' }, 'unsupported');
  expect(html).toContain('The draft worksheet is available for 2025 statements.');
  expect(html).toContain('id="broker-line-32"');
  expect(html).not.toContain('id="broker-line-31"');
  expect(html).not.toContain('href="#worksheet-line-');
  expect(html).not.toContain('name="worksheet"');
});

it('keeps the full statement count but renders only the last 25 of 1,000 source and worksheet lines', async () => {
  const html = await review({ page: '40' }, 'large');
  expect(html).toContain('Showing 976–1000 of 1000 matches');
  expect(html.match(/page=39#statement-review/g)).toHaveLength(2);
  expect(html.lastIndexOf('page=39#statement-review')).toBeGreaterThan(
    html.lastIndexOf('</table>'),
  );
  expect(html).not.toContain('page=41');
  for (const prefix of ['broker-line-', 'worksheet-line-']) {
    expect(html).toContain('id="' + prefix + '1001"');
    expect(html).not.toContain('id="' + prefix + '976"');
    expect(html.match(new RegExp('id="' + prefix + '[0-9]+"', 'g'))).toHaveLength(25);
  }
});

it('links full statement subtotals to their status and box, preserving only unpaired filters', async () => {
  const html = await review({ line: '2', unpaired: 'not_on_form' }, 'mixed');
  expect(html).toContain('Statement subtotals by box');
  expect(html).toContain('Adjustment B · -2.05');
  expect(html).toContain('Gain or loss · -20.50');
  expect(html).toContain(
    '?unpaired=not_on_form&amp;worksheet=verify_basis_correction&amp;detail=G#statement-review',
  );
  expect(html).toContain('?unpaired=not_on_form&amp;worksheet=draft&amp;detail=J#statement-review');
  expect(html).not.toContain('id="worksheet-line-29"');
  for (const mode of ['offline', 'legacy', 'unsupported', 'missing', 'normal']) {
    expect(await review({}, mode)).not.toContain('Statement subtotals by box');
  }
});
it('pairs review reasons with original CSV lines and retains statement-wide counts', async () => {
  const html = await review({ detail: 'holding_period' }, 'mixed');
  expect(html).toContain('Holding period unresolved (26)');
  expect(html).toContain('Ledger issue (1)');
  expect(html).toContain('Box G (1)');
  expect(html).toContain('detail=holding_period&amp;page=2#statement-review');
  const page = await review({ detail: 'holding_period', page: '2' }, 'mixed');
  expect(page).toContain('Showing 26–26 of 26 matches');
  expect(page).toContain('detail=holding_period#statement-review');
  for (const table of ['broker-line-', 'worksheet-line-']) {
    expect(page).toContain('id="' + table + '28"');
    expect(page).not.toContain('id="' + table + '29"');
  }
});
it('filters draft and correction boxes across both tables without changing unpaired rows', async () => {
  for (const [i, detail] of ['G', 'H', 'J', 'K'].entries()) {
    const worksheet = i === 0 ? 'verify_basis_correction' : 'draft';
    const html = await review({ detail, worksheet, status: 'basis_mismatch' }, 'mixed');
    expect(html).toContain('1 match · 31 rows in total');
    expect(html).toContain('id="worksheet-line-' + (29 + i) + '"');
    expect(html).toContain('id="broker-line-' + (29 + i) + '"');
    expect(html).toContain('/transactions?eventId=other%2Fid');
    expect(html).toContain('/source?sha256=');
  }
  expect(await review({ detail: 'G', worksheet: 'needs_review' }, 'mixed')).toContain(
    'No statement rows match',
  );
  expect(await review({ detail: 'G' })).toContain('Box G (0)');
});
it.each(['legacy', 'unsupported', 'offline', 'missing', 'duplicate'])(
  'keeps the source line available without a reliable worksheet (%s)',
  async (mode) => {
    const html = await review({ detail: 'holding_period', line: '32' }, mode);
    expect(html).not.toContain('name="detail"');
    expect(html).toContain('id="broker-line-32"');
    expect(html).not.toContain('id="broker-line-31"');
  },
);

it('keeps both pagers, forms and reset links independent on a large statement', async () => {
  const html = await review(
    {
      status: 'basis_mismatch',
      detail: 'holding_period',
      page: '99',
      unpaired: 'needs_review',
      salesPage: '99',
    },
    'sales',
  );
  const [paired, sales] = html.split('id="unpaired-sales"');
  expect(paired).toContain('href="#unpaired-sales"');
  expect(paired).toContain('id="broker-line-32"');
  expect(paired).toContain('id="worksheet-line-32"');
  expect(paired).toContain('name="salesPage" value="3"');
  expect(paired).toContain('?unpaired=needs_review&amp;salesPage=3#statement-review');
  expect(paired).toContain(
    'salesPage=3&amp;status=basis_mismatch&amp;detail=holding_period#statement-review',
  );
  expect(sales).toContain('name="page" value="2"');
  expect(sales).toContain('name="detail" value="holding_period"');
  expect(sales).toContain(
    '?status=basis_mismatch&amp;detail=holding_period&amp;page=2#unpaired-sales',
  );
  expect(sales).toContain('page=2&amp;unpaired=needs_review&amp;salesPage=2#unpaired-sales');
  expect(sales).toContain('51–52 of 52 matches');
  expect(sales).toContain('Absent from this statement (51)');
  expect(sales).toContain('Nov 29, 2025');
  expect(sales).toContain('0.5 ETH');
  expect(sales?.match(/eventId=lot-\d+%2Fid/g)).toEqual([
    'eventId=lot-100%2Fid',
    'eventId=lot-102%2Fid',
  ]);
  const first = await review({ salesPage: ['2', '3'] }, 'sales');
  expect(first.match(/eventId=lot-\d+%2Fid/g)).toHaveLength(25);
  expect(first).toContain('eventId=lot-0%2Fid');
  expect(first).not.toContain('eventId=lot-25%2Fid');
});

it('isolates invalid and zero-match sale filters from the worksheet and omits arbitrary query values', async () => {
  for (const unpaired of [['needs_review', 'not_on_form'], 'unknown-token']) {
    const html = await review({ unpaired, line: '32' });
    expect(html).toContain('id="worksheet-line-32"');
    expect(html).toContain('Choose one unpaired sale status');
    expect(html).not.toContain('other%2Fid');
    expect(html).not.toContain('unknown-token');
    expect(html).toContain('?unpaired=invalid#statement-review');
  }
  const empty = await review({ unpaired: 'needs_review', line: '32' });
  expect(empty).toContain('No unpaired sales match');
  expect(empty).toContain('id="broker-line-32"');
  expect(empty).not.toContain('other%2Fid');
  const badLine = await review({ line: 'invalid-token' }, 'sales');
  expect(badLine).toContain('?line=invalid&amp;salesPage=2#unpaired-sales');
  expect(badLine).not.toContain('invalid-token');
});

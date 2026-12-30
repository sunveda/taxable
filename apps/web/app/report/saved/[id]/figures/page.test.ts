import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import SavedFigures from './page';

const { downloadSavedCalculation, savedSource, explainFigure, explainTotal } = vi.hoisted(() => ({
  downloadSavedCalculation: vi.fn(),
  savedSource: vi.fn(),
  explainFigure: vi.fn(),
  explainTotal: vi.fn(),
}));
vi.mock('../../../../../lib/backend', () => ({
  getBackend: () => ({
    mode: 'api',
    downloadSavedCalculation,
    savedSource,
    explainFigure,
    explainTotal,
  }),
}));
vi.mock('../../../../../lib/session', () => ({
  getSession: async () => ({ userId: 'owner', lang: 'en', jurisdiction: 'us', taxYear: 2026 }),
}));

const id = 'a'.repeat(64);
const event = 'canonical:vault:rx&1';
const report = {
  provenance: { reportId: id },
  correctionSourceEventIds: [event],
  summary: {},
  disposals: [],
  income: [],
  expenses: [],
  lots: [],
};
const source = {
  eventId: event,
  sha256: 'b'.repeat(64),
  filename: 'initial.csv',
  sourceRows: { header: ['amount'], rows: [{ line: 7, fields: ['0.98765'] }] },
};
const page = async (selection?: string) =>
  renderToStaticMarkup(
    await SavedFigures({
      params: Promise.resolve({ id }),
      searchParams: Promise.resolve(
        selection === undefined ? { section: 'lots', offset: '25' } : { event: selection },
      ),
    }),
  );
beforeEach(() => {
  downloadSavedCalculation.mockReset().mockResolvedValue(Response.json(report));
  savedSource.mockReset().mockResolvedValue(source);
});

it('links only earlier US reports with choices, without embedding their references', async () => {
  const identified = {
    ...report,
    timeZone: 'America/New_York',
    taxYear: 2025,
    rulePack: { id: 'us' },
    specificIdentifications: [{ reference: 'internal-ref' }],
  };
  for (const variant of [
    report,
    { ...identified, taxYear: 2026 },
    { ...identified, rulePack: { id: 'jp' } },
    { ...identified, specificIdentifications: [] },
  ]) {
    downloadSavedCalculation.mockResolvedValueOnce(Response.json(variant));
    expect(await page()).not.toContain('/report/identify?from=');
  }
  downloadSavedCalculation.mockResolvedValueOnce(Response.json({ ...identified, taxYear: 2026 }));
  const replayLinks = await page();
  expect(replayLinks).toContain('/preview-sale?from=' + id);
  expect(replayLinks).toContain('/report/saved/' + id + '/preview?lots=saved');
  downloadSavedCalculation.mockResolvedValueOnce(Response.json(identified));
  const html = await page();
  expect(html).toContain('/report/identify?from=' + id);
  expect(html).toContain('Saved report · United States · Tax year 2025 · America/New_York');
  expect(html).not.toContain('internal-ref');
});

it('lists preview and download links without reading source files', async () => {
  const html = await page();
  expect(html).toContain(
    'section=lots&amp;offset=25&amp;event=canonical%3Avault%3Arx%261#correction-rows',
  );
  expect(html).toContain('eventId=canonical%3Avault%3Arx%261&amp;version=2');
  expect(savedSource).not.toHaveBeenCalled();
});

it('loads the selected archived correction and renders its original cells and checksum', async () => {
  const html = await page(event);
  expect(downloadSavedCalculation).toHaveBeenCalledWith('owner', id, true);
  expect(savedSource).toHaveBeenCalledWith('owner', id, event);
  for (const text of [
    'aria-current="location"',
    source.filename,
    '0.98765',
    source.sha256,
    'scope="row">7<',
  ])
    expect(html).toContain(text);
});

it('withholds unrelated or mismatched correction sources', async () => {
  expect(await page('other')).toContain('role="alert"');
  expect(savedSource).not.toHaveBeenCalled();
  downloadSavedCalculation.mockResolvedValue(Response.json(report));
  savedSource.mockResolvedValue({ ...source, eventId: 'other' });
  const html = await page(event);
  expect(html).toContain('role="alert"');
  expect(html).not.toContain(source.filename);
});

const send = 'sender';
function matchedCalculation() {
  const pair = 'matched-id';
  const makeEntry = (id: string, eventId: string) => ({
    id,
    eventId,
    author: 'reviewer',
    createdAt: '2025-01-01T02:00:00Z',
    note: id + ' note',
    action: { type: 'set_cost_basis', costBasis: '10', acquiredAt: '2025-01-01T02:00:00Z' },
  });
  const correctionHistory = [
    makeEntry('deposit-fix', event),
    makeEntry('transfer-fix', pair),
    { ...makeEntry('undo', pair), action: { type: 'revoke', overrideId: 'transfer-fix' } },
    makeEntry('withdrawal-fix', send),
    makeEntry('unrelated-fix', 'another'),
  ];
  return {
    ...report,
    correctionSourceEventIds: [event, send],
    taxYear: 2025,
    reportingCurrency: 'USD',
    timeZone: 'America/New_York',
    transferMatches: [{ transferId: pair, depositId: event, withdrawalId: send }],
    correctionHistory,
    overrides: correctionHistory.map(({ id, eventId }) => ({
      overrideId: id,
      eventId,
      status:
        id === 'deposit-fix' ? 'event_not_found' : id === 'transfer-fix' ? 'revoked' : 'applied',
      reason: id === 'deposit-fix' ? 'matched_transfer_source' : undefined,
    })),
  };
}

it.each([
  { archived: [event], missing: [[send, 'Transfer withdrawal']] },
  { archived: [send], missing: [[event, 'Transfer deposit']] },
  {
    archived: [],
    missing: [
      [send, 'Transfer withdrawal'],
      [event, 'Transfer deposit'],
    ],
  },
])(
  'identifies each missing transfer receipt without offering a download',
  async ({ archived, missing }) => {
    const calculation = { ...matchedCalculation(), correctionSourceEventIds: archived };
    downloadSavedCalculation.mockImplementation(async () => Response.json(calculation));
    async function lookup(correction: string) {
      return renderToStaticMarkup(
        await SavedFigures({
          params: Promise.resolve({ id }),
          searchParams: Promise.resolve({ correction }),
        }),
      );
    }
    const html = await lookup('transfer-fix');
    for (const [sourceId = '', role] of missing) {
      expect(html).toContain(role + ' · No archived CSV rows');
      expect(html).toContain(sourceId.replaceAll('&', '&amp;') + '</code>');
      expect(html).not.toContain('eventId=' + encodeURIComponent(sourceId));
    }
    for (const sourceId of archived)
      expect(html).toContain('eventId=' + encodeURIComponent(sourceId));
    for (const correction of ['', 'deposit-fix', 'unrelated-fix', 'unknown']) {
      expect(await lookup(correction)).not.toContain(' · No archived CSV rows');
    }
    expect(savedSource).not.toHaveBeenCalled();
  },
);

it('joins each archived leg to its own corrections and those on the matched transfer', async () => {
  downloadSavedCalculation.mockImplementation(async () => Response.json(matchedCalculation()));
  const first = await page(event);
  for (const text of [
    'deposit-fix note',
    'transfer-fix note',
    '10 USD (original currency not recorded)',
    'undo note',
    'reviewer',
    'Withdrawn',
    'Withdrew an earlier correction',
    'is part of a matched transfer',
    '2024-12-31',
  ])
    expect(first).toContain(text);
  expect(first).not.toContain('withdrawal-fix note');
  expect(first).not.toContain('unrelated-fix note');
  savedSource.mockResolvedValue({ ...source, eventId: send });
  const second = await page(send);
  expect(second).toContain('withdrawal-fix note');
  expect(second).toContain('transfer-fix note');
  expect(second).not.toContain('deposit-fix note');
});

const lookup = async (correction: string | string[], selection?: string) =>
  renderToStaticMarkup(
    await SavedFigures({
      params: Promise.resolve({ id }),
      searchParams: Promise.resolve({
        section: 'lots',
        offset: '25',
        correction,
        ...(selection && { event: selection }),
      }),
    }),
  );

it('finds archived rows by the exact in-year correction ID and scopes the row preview', async () => {
  const calculation = matchedCalculation();
  calculation.overrides.push({ ...calculation.overrides[0]!, overrideId: 'older-year' });
  downloadSavedCalculation.mockImplementation(async () => Response.json(calculation));
  const pair = await lookup(' transfer-fix ');
  expect(pair).toContain('correction=transfer-fix&amp;event=sender');
  expect(pair).toContain('correction=transfer-fix&amp;event=canonical%3Avault');
  expect(pair).toContain('section=lots&amp;offset=25&amp;correction=#correction-sources');
  const sourceList = pair.split('id="correction-sources"')[1]!.split('<ul>')[1]!.split('</ul>')[0]!;
  const items = sourceList.split('</li>');
  expect(items.find((item) => item.includes('event=sender'))).toContain('Transfer withdrawal');
  expect(items.find((item) => item.includes('event=canonical%3Avault'))).toContain(
    'Transfer deposit',
  );
  expect(await lookup('deposit-fix')).toContain('Direct correction');
  expect(await lookup('')).not.toContain('Transfer withdrawal');
  const leg = await lookup('deposit-fix', send);
  expect(leg).not.toContain('event=sender');
  expect(leg).toContain('role="alert"');
  expect(leg).not.toContain('check-correction-source');
  for (const unknown of ['transfer', 'older-year']) {
    expect(await lookup(unknown, event)).toContain('no archived CSV rows for that correction ID');
  }
  expect(await lookup(['transfer-fix', 'deposit-fix'])).toContain('role="alert"');
  expect(savedSource).not.toHaveBeenCalled();
  const preview = await lookup('transfer-fix', event);
  expect(preview).toContain('transfer-fix note');
  expect(preview).toContain('check-correction-source');
  expect(preview).toContain('/download?verify=1');
  expect(preview).not.toContain('deposit-fix note');
  expect(savedSource).toHaveBeenCalledWith('owner', id, event);
  expect(await lookup('')).toContain('section=lots&amp;offset=25&amp;event=sender');
});

it('follows effective withdrawals in both directions on the same archived transfer leg', async () => {
  const calculation = matchedCalculation();
  const undo = calculation.correctionHistory[2]!;
  const outcome = calculation.overrides[2]!;
  for (const [id, eventId, status] of [
    ['undo-again', undo.eventId, 'applied'],
    ['failed', undo.eventId, 'not_applicable'],
    ['wrong-event', event, 'applied'],
  ] as const) {
    calculation.correctionHistory.push({ ...undo, id, eventId, note: id + ' note' });
    calculation.overrides.push({ ...outcome, overrideId: id, eventId, status });
  }
  downloadSavedCalculation.mockImplementation(async () => Response.json(calculation));
  const href = (target: string) =>
    '/report/saved/' +
    id +
    '/figures?section=lots&amp;offset=25&amp;correction=' +
    target +
    '&amp;event=' +
    encodeURIComponent(event) +
    '#linked-corrections';
  const original = await lookup('transfer-fix', event);
  expect(original).toContain(href('undo'));
  expect(original).toContain(href('undo-again'));
  expect(original).not.toContain(href('failed'));
  expect(original).not.toContain(href('wrong-event'));
  expect(original).not.toContain('undo note');
  const withdrawal = await lookup('undo', event);
  expect(withdrawal).toContain(href('transfer-fix'));
  expect(withdrawal).not.toContain('transfer-fix note');
  for (const invalid of ['failed', 'wrong-event']) {
    const html = await lookup(invalid, event);
    expect(html).toContain('transfer-fix');
    expect(html).not.toContain(href('transfer-fix'));
  }
});

it('keeps absolute lot indices and only links recorded closing amounts, including zero', async () => {
  const lot = {
    asset: 'BTC',
    accountId: 'vault',
    quantity: '1',
    costBasis: '10',
    acquiredAt: '2025-01-05T10:00:00Z',
  };
  const lots = [
    ...Array(26).fill(lot),
    { ...lot, yearEnd: { quantity: '0.00000000001', costBasis: '0' } },
  ];
  downloadSavedCalculation.mockResolvedValueOnce(
    Response.json({ ...report, reportingCurrency: 'USD', lots }),
  );
  const html = await page();
  expect(html).toContain('Year-end cost basis');
  expect(html).toContain('Year-end quantity');
  expect(html).toContain('path=%2Flots%2F26%2FyearEnd%2Fquantity');
  expect(html).toContain('path=%2Flots%2F26%2FyearEnd%2FcostBasis');
  expect(html).toContain('0.00000000001 BTC');
  expect(html).toContain('>0 USD</a>');
  expect(html).toContain('path=%2Flots%2F25%2Fquantity');
  expect(html).not.toContain('path=%2Flots%2F25%2FyearEnd');
  expect(savedSource).not.toHaveBeenCalled();
  downloadSavedCalculation.mockResolvedValueOnce(
    Response.json({ ...report, reportingCurrency: 'USD', lots: lots.slice(0, 26) }),
  );
  expect(await page()).not.toContain('Year-end quantity');
});

type HistoryQuery = {
  outcome?: string | string[];
  compared?: string | string[];
  historySource?: string | string[];
  history?: string | string[];
  historyPage?: string | string[];
  correction?: string;
  event?: string;
};

const historyPage = async (query: HistoryQuery) =>
  renderToStaticMarkup(
    await SavedFigures({
      params: Promise.resolve({ id }),
      searchParams: Promise.resolve({ section: 'lots', offset: '25', ...query }),
    }),
  );

it('browses only saved corrections, keeping notes private until a specific correction is chosen', async () => {
  const calc = matchedCalculation();
  calc.correctionSourceEventIds = [];
  calc.overrides.push({ ...calc.overrides[0]!, overrideId: 'earlier-year' });
  downloadSavedCalculation.mockImplementation(async () => Response.json(calc));
  const initial = await historyPage({});
  expect(initial).toContain('All corrections (5)');
  expect(initial).toContain('2025 report · USD · America/New_York');
  expect(initial).not.toContain('transfer-fix note');
  expect(initial).not.toContain('correction=transfer-fix');
  const all = await historyPage({ history: 'all' });
  expect(all).toContain(
    'section=lots&amp;offset=25&amp;history=all&amp;historyPage=1&amp;correction=transfer-fix#correction-sources',
  );
  expect(all).not.toContain('earlier-year');
  expect(all).not.toContain('transfer-fix note');
  expect(all).not.toContain('reviewer');
  expect(all.indexOf('correction=undo')).toBeLessThan(all.indexOf('correction=transfer-fix'));
  const detail = await historyPage({ history: 'all', correction: 'transfer-fix' });
  expect(detail).toContain('transfer-fix note');
  expect(detail).toContain('reviewer');
  expect(detail).toContain('history=all&amp;historyPage=1&amp;correction=undo#linked-corrections');
  expect(detail).toContain('No archived CSV rows');
  expect(detail).not.toContain('undo note');
  expect(detail).not.toContain('check-correction-source');
  expect(detail).not.toContain('source-evidence?');
  const undo = await historyPage({ history: 'all', correction: 'undo' });
  expect(undo).toContain('correction=transfer-fix#linked-corrections');
  expect(undo).not.toContain('transfer-fix note');
  expect(savedSource).not.toHaveBeenCalled();
  expect(downloadSavedCalculation).toHaveBeenCalledTimes(4);
  expect(downloadSavedCalculation).toHaveBeenCalledWith('owner', id, true);
});

it('limits currency checks to matching saved outcomes and distinguishes zero from unspecified proceeds', async () => {
  const base = matchedCalculation();
  const actions = [
    { type: 'set_unit_price', asset: 'SOL', unitPrice: '9' },
    { type: 'classify_withdrawal', as: 'spent', proceeds: '0' },
    { type: 'classify_withdrawal', as: 'spent' },
    { type: 'classify_withdrawal', as: 'own_wallet' },
    { type: 'set_cost_basis', costBasis: '200', currency: 'USD' },
    { type: 'set_cost_basis', costBasis: '210', currency: 'JPY' },
    { type: 'set_cost_basis', costBasis: '35' },
    { type: 'set_cost_basis', costBasis: '45' },
    { type: 'set_cost_basis', costBasis: '50' },
    { type: 'set_cost_basis', costBasis: '52' },
  ];
  const correctionHistory = actions.map((action, i) => ({
    ...base.correctionHistory[0],
    id: 'record-' + i,
    eventId: event,
    action,
  }));
  const overrides = correctionHistory.slice(0, -1).map((entry, i) => ({
    overrideId: entry.id,
    eventId: i === 8 ? 'elsewhere' : event,
    status: i === 5 ? 'not_applicable' : i === 6 ? 'revoked' : i === 7 ? 'superseded' : 'applied',
    ...(i === 5 && { reason: 'currency_mismatch' }),
  }));
  downloadSavedCalculation.mockImplementation(async () =>
    Response.json({ ...base, correctionHistory, overrides }),
  );
  const legacy = await historyPage({ history: 'unrecorded' });
  expect(legacy).toContain('Applied without a recorded currency (2)');
  expect(legacy).toContain('Check them against the original transactions.');
  expect(legacy).toContain('0 USD (original currency not recorded)');
  expect(legacy).toContain('9 USD (original currency not recorded)');
  expect(legacy.match(/correction=record-\d/g)).toEqual([
    'correction=record-1',
    'correction=record-0',
  ]);
  const excluded = await historyPage({ history: 'excluded' });
  expect(excluded).toContain('Excluded for a different currency (1)');
  expect(excluded.match(/correction=record-\d/g)).toEqual(['correction=record-5']);
  expect(excluded).toContain('210 JPY');
  const details = await historyPage({ history: 'excluded', correction: 'record-5' });
  expect(details).toContain('excluded without conversion');
  expect(details).toContain(
    'history=excluded&amp;historyPage=1&amp;correction=record-5&amp;event=canonical',
  );
  const mismatch = await historyPage({ history: 'all', correction: 'record-8' });
  expect(mismatch.split('id="linked-corrections"')[1]).toContain('Status unavailable');
  expect(mismatch).toContain('href="#saved-corrections"');
  expect(mismatch).toContain('aria-current="location"');
  expect(mismatch.split('id="linked-corrections"')[1]).not.toContain('>Applied<');
  expect(savedSource).not.toHaveBeenCalled();
});

it('paginates the saved correction list independently of the figure table and escapes identifiers', async () => {
  const base = matchedCalculation();
  const correctionHistory = Array.from({ length: 21 }, (_, i) => ({
    ...base.correctionHistory[0]!,
    id: i === 0 ? 'id & ?#<x>' : 'row-' + i,
  }));
  downloadSavedCalculation.mockImplementation(async () =>
    Response.json({ ...base, correctionHistory, overrides: [] }),
  );
  const first = await historyPage({ history: 'all' });
  expect(first.match(/correction=row-/g)).toHaveLength(20);
  expect(first).toContain(
    'section=lots&amp;offset=25&amp;history=all&amp;historyPage=2#saved-corrections',
  );
  const next = await historyPage({ history: 'all', historyPage: '2' });
  expect(next).toContain('id &amp; ?#&lt;x&gt;');
  expect(next).toContain('historyPage=2&amp;correction=id+%26+%3F%23%3Cx%3E#correction-sources');
  expect(next).not.toContain('correction=row-');
  expect(next).toContain('historyPage=1#saved-corrections');
  expect(next).not.toContain('historyPage=3');
  const stale = await historyPage({ history: 'all', historyPage: '88' });
  expect(stale).toContain('historyPage=2#saved-corrections');
  expect(stale).not.toContain('correction=row-');
  expect(savedSource).not.toHaveBeenCalled();
});

it('rejects ambiguous correction filters and invalid pages before reading an archive', async () => {
  for (const query of [
    { history: ['all', 'excluded'] },
    { history: 'constructor' },
    { historyPage: '2' },
    ...['0', '01', '1.5', '-1', '123456789', ['1', '2']].map((historyPage) => ({
      history: 'all',
      historyPage,
    })),
  ]) {
    expect(await historyPage(query)).toContain('role="alert"');
  }
  expect(downloadSavedCalculation).not.toHaveBeenCalled();
  expect(savedSource).not.toHaveBeenCalled();
});

it('explains saved figures with exact inputs and never fetches replacement evidence', async () => {
  const view = async (path: string, valuationInputs?: unknown[]) => {
    explainFigure.mockResolvedValueOnce({
      reportId: id,
      path,
      row: {},
      value: path.startsWith('/summary/') ? '100' : '0',
      unit: 'USD',
      reportingCurrency: 'USD',
      taxYear: 2025,
      rulePack: { id: 'us' },
      rules: [],
      lotHistory: { status: 'not_applicable', lots: [] },
      sourceTransactions: [],
      valuationInputs,
    });
    return renderToStaticMarkup(
      await SavedFigures({
        params: Promise.resolve({ id }),
        searchParams: Promise.resolve({ path }),
      }),
    );
  };
  const html = await view('/summary/form8949/0/proceeds', [
    {
      field: 'proceeds',
      amount: '100.002',
      source: {
        kind: 'price_quote',
        asset: 'BTC',
        quote: {
          asset: 'BTC',
          currency: 'USD',
          timestamp: '2025-05-01T08:00:00+09:00',
          unitPrice: '0.00000123',
          source: 'Test & Co',
        },
      },
    },
    {
      field: 'sellingCosts',
      amount: '0.002',
      source: {
        kind: 'unit_price_override',
        asset: 'ETH',
        unitPrice: '0.02',
        overrideId: 'fee-id',
      },
    },
  ]);
  for (const text of [
    'Saved report · United States · Tax year 2025',
    'Gross proceeds',
    '100.002 USD',
    'Selling costs',
    '0.002 USD',
    '0.00000123 USD/BTC',
    'Test &amp; Co',
    '2025-05-01T08:00:00+09:00',
    'Correction fee-id',
    'rounded after subtracting selling costs',
  ])
    expect(html).toContain(text);
  const missing = await view('/expenses/0/value', [
    { field: 'value', amount: '0', source: { kind: 'missing_price' } },
  ]);
  expect(missing).toContain('No usable price');
  expect(missing).not.toContain('Form 8949 proceeds');
  const archived = await view('/income/0/value', [{ field: 'value', amount: '0', source: null }]);
  expect(archived).toContain('No usable valuation source');
  expect(archived).not.toContain('No usable price');
  expect(await view('/expenses/0/value')).not.toContain('Valuation source');
  expect(downloadSavedCalculation).not.toHaveBeenCalled();
  expect(savedSource).not.toHaveBeenCalled();
});

it('links only positive saved correction counts from the selected figure without another read', async () => {
  const path = '/lots/27/quantity';
  explainFigure.mockResolvedValueOnce({
    reportId: id,
    path,
    row: {},
    value: '1',
    unit: 'BTC',
    rules: [],
    lotHistory: { status: 'not_applicable', lots: [] },
    sourceTransactions: [
      { eventId: event, archivedSourceHref: null, correctionCount: 3 },
      { eventId: 'older', archivedSourceHref: '/csv' },
      { eventId: 'zero', correctionCount: 0 },
      { eventId: 'wrong', correctionCount: 1.5 },
    ],
  });
  const html = renderToStaticMarkup(
    await SavedFigures({
      params: Promise.resolve({ id }),
      searchParams: Promise.resolve({ path }),
    }),
  );
  expect(html).toContain('Saved corrections (3)');
  expect(html).toContain(
    'section=lots&amp;offset=25&amp;history=all&amp;historySource=canonical%3Avault%3Arx%261#saved-corrections',
  );
  expect(html.match(/historySource=/g)).toHaveLength(1);
  expect(downloadSavedCalculation).not.toHaveBeenCalled();
  expect(savedSource).not.toHaveBeenCalled();
});

it('keeps the selected source and transfer but excludes the opposite leg, including without CSVs', async () => {
  const calc = { ...matchedCalculation(), correctionSourceEventIds: [] };
  downloadSavedCalculation.mockResolvedValueOnce(Response.json(calc));
  const html = await historyPage({ history: 'all', historySource: event });
  expect(html).toContain('All corrections (3)');
  for (const id of ['deposit-fix', 'transfer-fix', 'undo'])
    expect(html).toContain('correction=' + id + '#correction-sources');
  expect(html).not.toContain('withdrawal-fix');
  expect(html).not.toContain('unrelated-fix');
  expect(html).not.toContain('transfer-fix note');
  expect(html).toContain('historySource=canonical%3Avault%3Arx%261&amp;history=excluded');
  expect(html).toContain('Clear transaction filter');
  downloadSavedCalculation.mockResolvedValueOnce(Response.json(calc));
  const detail = await historyPage({
    history: 'all',
    historySource: event,
    correction: 'transfer-fix',
  });
  expect(detail).toContain('transfer-fix note');
  expect(detail).toContain(
    'historySource=canonical%3Avault%3Arx%261&amp;correction=undo#linked-corrections',
  );
  expect(savedSource).not.toHaveBeenCalled();
});

it('filters before paging and rejects ambiguous source parameters before reading a report', async () => {
  for (const query of [
    { historySource: event },
    { history: 'all', historySource: ' ' },
    { history: 'all', historySource: [event, send] },
  ]) {
    expect(await historyPage(query)).toContain('role="alert"');
  }
  expect(downloadSavedCalculation).not.toHaveBeenCalled();
  const calc = matchedCalculation();
  const extra = Array.from({ length: 18 }, (_, index) => ({
    ...calc.correctionHistory[0]!,
    id: 'extra-' + index,
  }));
  downloadSavedCalculation.mockResolvedValueOnce(
    Response.json({ ...calc, correctionHistory: [...calc.correctionHistory, ...extra] }),
  );
  const next = await historyPage({ history: 'all', historyPage: '2', historySource: event });
  expect(next).toContain('All corrections (21)');
  expect(next).toContain(
    'historySource=canonical%3Avault%3Arx%261&amp;history=all&amp;historyPage=1',
  );
  expect(next).toContain('correction=deposit-fix');
  expect(next).not.toContain('correction=extra-');
});

const shortGain = '/summary/shortTerm/gain';
const lastGain = {
  kind: 'us_term_total',
  reportId: id,
  path: shortGain,
  collection: 'disposals',
  bucket: 'shortTerm',
  offset: 100,
  unit: 'USD',
  value: '100',
  lineSum: '101',
  matchesRecordedLines: false,
  totalLines: 101,
  lines: [{ path: '/disposals/105/gain', recordId: 'receipt', description: 'BTC', value: '1' }],
  nextOffset: null,
};
const openFigure = async (query: Record<string, string>) =>
  renderToStaticMarkup(
    await SavedFigures({ params: Promise.resolve({ id }), searchParams: Promise.resolve(query) }),
  );

it('keeps the figure page independent of the contributor page and marks inconsistent totals', async () => {
  explainTotal.mockResolvedValueOnce({
    ...lastGain,
    jurisdiction: 'us',
    taxYear: 2025,
    timeZone: 'America/Chicago',
    lines: [{ ...lastGain.lines[0], date: '2025-11-20' }],
  });
  const html = await openFigure({ path: shortGain, offset: '100', listOffset: '25' });
  expect(explainTotal).toHaveBeenCalledWith('owner', id, shortGain, '100');
  expect(html).toContain('The saved total differs from the sum of its lines.');
  expect(html).toContain('section=disposals&amp;offset=25#figure-' + shortGain);
  expect(html).toContain(
    'fromTotal=%2Fsummary%2FshortTerm%2Fgain&amp;offset=100&amp;listOffset=25',
  );
  expect(html).toContain('Saved report · United States · Tax year 2025 · America/Chicago');
  expect(html).toContain('<time dateTime="2025-11-20">2025-11-20</time>');
  expect(html).toContain('101–101 of 101');
  expect(html).toContain('offset=0&amp;listOffset=25');
  expect(html).toContain('offset=50&amp;listOffset=25');
});

it.each([
  { reportId: 'b'.repeat(64) },
  { path: '/summary/longTerm/gain' },
  { bucket: 'longTerm' },
  { offset: 0 },
  { lines: [] },
  { nextOffset: 150 },
  { totalLines: 102 },
  { lines: [{ ...lastGain.lines[0], path: '/income/105/value' }] },
  { lines: [{ ...lastGain.lines[0], path: '/disposals/105/costBasis' }] },
  { lines: [{ ...lastGain.lines[0], path: '/disposals/05/gain' }] },
  { lines: [...lastGain.lines, ...lastGain.lines], totalLines: 102 },
])('withholds inconsistent subtotal evidence %j', async (overrides) => {
  explainTotal.mockResolvedValueOnce({ ...lastGain, ...overrides });
  const html = await openFigure({ path: shortGain, offset: '100' });
  expect(html).toContain('role="alert"');
  expect(html).not.toContain('Contributing lines');
});

it('rejects a conflicting Form 8949 part and recovers from a bookmark beyond the final page', async () => {
  const path = '/summary/form8949Totals/partI/gain';
  const form = { ...lastGain, kind: 'form8949_total', path, part: 'II', offset: 900, lines: [] };
  explainTotal.mockResolvedValueOnce(form).mockResolvedValueOnce({ ...form, part: 'I' });
  const query = { path, offset: '900', listOffset: '25' };
  expect(await openFigure(query)).not.toContain('Contributing lines');
  const html = await openFigure(query);
  expect(html).toContain('offset=100&amp;listOffset=25');
  expect(html).not.toContain('offset=850');
});

it('preserves only compatible return targets when opening a CSV or a year-end balance', async () => {
  for (const path of ['/disposals/105/gain', '/lots/105/yearEnd/costBasis']) {
    explainFigure.mockResolvedValueOnce({
      reportId: id,
      path,
      row: {},
      value: '1',
      unit: 'USD',
      rules: [],
      lotHistory: { status: 'not_applicable', lots: [] },
      sourceTransactions: [{ eventId: event, archivedSourceHref: '/csv' }],
    });
    const html = await openFigure({ path, offset: '100', listOffset: '25', fromTotal: shortGain });
    expect(html).toContain('offset=100#figure-' + path);
    if (path.startsWith('/lots')) expect(html).not.toContain('#contributor-');
    else {
      expect(html).toContain('offset=100&amp;listOffset=25#contributor-' + path);
      expect(html).toContain('offset=100&amp;listOffset=25#original-rows');
    }
  }
});

it.each(['before', 'after', 'preview', 'replay'])(
  'returns to the pinned %s amount through contributor pages and original rows',
  async (origin) => {
    const other = 'b'.repeat(64);
    const comparison = origin + ':' + other + ':150';
    const path = '/disposals/105/gain';
    const back =
      origin === 'preview' || origin === 'replay'
        ? '/report/saved/' +
          id +
          '/preview?after=' +
          other +
          '&amp;offset=150' +
          (origin === 'replay' ? '&amp;lots=saved' : '')
        : '/report/saved/compare?before=' +
          (origin === 'before' ? id : other) +
          '&amp;after=' +
          (origin === 'before' ? other : id) +
          '&amp;offset=150';
    const href = back + '#changed-' + (origin === 'after' ? 'after' : 'before') + '-' + shortGain;
    explainTotal.mockResolvedValueOnce(lastGain);
    const total = await openFigure({ path: shortGain, offset: '100', comparison });
    expect(total).toContain('href="' + href + '"');
    const token = '&amp;comparison=' + encodeURIComponent(comparison);
    expect(total).toContain('offset=50&amp;listOffset=0' + token);
    expect(total).toContain('offset=100&amp;listOffset=0' + token);
    explainFigure.mockResolvedValueOnce({
      reportId: id,
      path,
      row: {},
      value: '1',
      unit: 'USD',
      rules: [],
      lotHistory: { status: 'not_applicable', lots: [] },
      sourceTransactions: [{ eventId: event, archivedSourceHref: '/csv' }],
    });
    const detail = await openFigure({ path, offset: '100', fromTotal: shortGain, comparison });
    expect(detail).toContain('href="' + href + '"');
    expect(detail).toContain(token + '#original-rows');
    expect(detail).toContain(token + '#contributor-' + path);
  },
);

it('ignores ambiguous or invalid return targets without changing the verified total', async () => {
  const valid = 'before:' + 'b'.repeat(64) + ':50';
  for (const comparison of [
    [valid, valid],
    'https://example.org',
    valid + ':rounded',
    valid + ':',
    valid.replace('50', '05'),
    valid + '123456789',
    'before:no:0',
  ]) {
    explainTotal.mockResolvedValueOnce(lastGain);
    const html = renderToStaticMarkup(
      await SavedFigures({
        params: Promise.resolve({ id }),
        searchParams: Promise.resolve({ path: shortGain, offset: '100', comparison }),
      }),
    );
    expect(html).toContain('Contributing lines');
    expect(html).not.toContain('comparison=');
    expect(html).not.toContain('Back to compared amount');
  }
});

it.each(['before', 'after', 'preview', 'replay'])(
  'returns to the same %s outcome through the source and withdrawal',
  async (origin) => {
    const other = 'b'.repeat(64);
    const outcome = origin + ':' + other + ':50';
    const calc = matchedCalculation();
    downloadSavedCalculation.mockImplementation(async () => Response.json(calc));
    const detail = await historyPage({ correction: 'transfer-fix', outcome });
    const target = detail.match(/href="([^"]+)">Back to compared correction/)?.[1];
    const prefix =
      origin === 'preview' || origin === 'replay'
        ? '/report/saved/' +
          id +
          '/preview?after=' +
          other +
          '&amp;offset=50' +
          (origin === 'replay' ? '&amp;lots=saved' : '')
        : '/report/saved/compare?before=' +
          (origin === 'before' ? id : other) +
          '&amp;after=' +
          (origin === 'before' ? other : id) +
          '&amp;offset=50';
    expect(target).toMatch(
      new RegExp(
        '^' +
          prefix.replace('?', '[?]') +
          '&amp;outcomes=open#outcome-' +
          (origin === 'after' ? 'after' : 'before') +
          '-[0-9a-f]{64}$',
      ),
    );
    const carried = 'outcome=' + encodeURIComponent(outcome) + '&amp;compared=transfer-fix';
    expect(detail).toContain(carried + '&amp;correction=undo#linked-corrections');
    expect(detail).toContain(carried + '&amp;event=canonical%3Avault%3Arx%261#correction-rows');
    const undo = await historyPage({
      correction: 'undo',
      event,
      outcome,
      compared: 'transfer-fix',
    });
    expect(undo).toContain('href="' + target + '"');
    expect(undo).toContain(carried + '&amp;correction=transfer-fix');
    expect(undo).not.toContain('outcome=' + encodeURIComponent(outcome) + '&amp;compared=undo');
  },
);

it('omits correction return navigation for malformed or unrelated histories', async () => {
  const calc = matchedCalculation();
  const outcome = 'after:' + 'b'.repeat(64) + ':50';
  downloadSavedCalculation.mockImplementation(async () => Response.json(calc));
  for (const query of [
    { outcome: [outcome, outcome] },
    { outcome: outcome + ':rounded' },
    { outcome, compared: 'deposit-fix' },
    { outcome, compared: ['undo'] },
    { outcome: 'https://example.org' },
  ]) {
    const html = await historyPage({ correction: 'transfer-fix', ...query });
    expect(html).not.toContain('Back to compared correction');
    expect(html).not.toContain('outcome=');
  }
  const original = calc.overrides.find((x) => x.overrideId === 'transfer-fix')!;
  original.eventId = 'other';
  expect(await historyPage({ outcome, correction: 'transfer-fix' })).not.toContain(
    'Back to compared correction',
  );
});

it('separates applied spam flags using only exact saved outcomes and keeps notes behind detail links', async () => {
  const base = matchedCalculation();
  const correctionHistory = ['live', 'revoked', 'dormant', 'missing', 'mismatch'].map((id) => ({
    ...base.correctionHistory[0],
    id,
    eventId: event,
    note: 'private decision',
    action: {
      type: 'mark_spam',
      accountId: 'vault',
      asset: 'XYZ',
      quantity: '1',
      receivedAt: '2025-01-01T00:00:00Z',
    },
  }));
  const overrides = [
    { overrideId: 'live', eventId: event, status: 'applied' },
    { overrideId: 'revoked', eventId: event, status: 'revoked' },
    { overrideId: 'dormant', eventId: event, status: 'not_applicable', reason: 'spam_return' },
    { overrideId: 'mismatch', eventId: 'another', status: 'applied' },
    { overrideId: 'undo', eventId: event, status: 'applied' },
  ];
  downloadSavedCalculation.mockImplementation(async () =>
    Response.json({
      ...base,
      correctionHistory: [
        ...correctionHistory,
        {
          ...base.correctionHistory[0],
          id: 'undo',
          eventId: event,
          action: { type: 'revoke', overrideId: 'revoked' },
        },
      ],
      overrides,
    }),
  );
  const applied = await historyPage({ history: 'spam' });
  expect(applied).toContain('Spam decisions applied when saved (1)');
  expect(applied).toContain('Other spam decisions (4)');
  expect(applied).toContain('Applied without a recorded currency (0)');
  expect(applied).toContain('history=spam&amp;historyPage=1&amp;correction=live');
  expect(applied).not.toMatch(
    /private decision|correction=(revoked|missing|mismatch|dormant|undo)/,
  );
  const other = await historyPage({ history: 'inactiveSpam', historySource: event });
  expect(other).toContain('historySource=canonical%3Avault%3Arx%261&amp;history=inactiveSpam');
  for (const name of ['revoked', 'missing', 'mismatch', 'dormant'])
    expect(other).toContain('correction=' + name);
  expect(other).not.toMatch(/private decision|correction=(undo|live)/);
  expect(savedSource).not.toHaveBeenCalled();
});

it('keeps worksheet returns through contributor pages and archived sources', async () => {
  const path = '/summary/form8949Totals/partI/gain';
  const line = '/summary/form8949/105/gain';
  const form = {
    ...lastGain,
    kind: 'form8949_total',
    path,
    part: 'I',
    jurisdiction: 'us',
    lines: [{ path: line, disposalId: 'receipt', description: 'BTC', value: '1' }],
  };
  explainTotal.mockResolvedValueOnce(form);
  const total = await openFigure({ path, offset: '100', worksheet: '1' });
  const ledger = '/report/saved/' + id + '/ledger-print#worksheet-';
  expect(total).toContain(ledger + path);
  expect(total).toContain('offset=50&amp;listOffset=0&amp;worksheet=1');
  expect(total).toContain('offset=100&amp;listOffset=0&amp;worksheet=1');
  const detail = {
    reportId: id,
    path: line,
    row: {},
    value: '1',
    unit: 'USD',
    rulePack: { id: 'us' },
    rules: [],
    lotHistory: { status: 'not_applicable', lots: [] },
    sourceTransactions: [{ eventId: event, archivedSourceHref: '/csv' }],
  };
  explainFigure.mockResolvedValue(detail);
  try {
    const source = await openFigure({ path: line, worksheet: '1', fromTotal: path, offset: '100' });
    expect(source).toContain(ledger + path);
    expect(source).toContain('worksheet=1#original-rows');
    expect(source).toContain('worksheet=1#contributor-' + line);
    expect(await openFigure({ path: line, worksheet: '1' })).toContain(ledger + line);
    for (const query of [
      { worksheet: 'https://example.org' },
      { worksheet: '1', fromTotal: '/summary/expenses' },
      {},
    ]) {
      expect(await openFigure({ path: line, ...query })).not.toContain(ledger);
    }
  } finally {
    explainFigure.mockReset();
  }
});

it('returns only to the five linked yen inputs for matching saved Japan totals', async () => {
  for (const [path, collection] of [
    ['/summary/incomeTotal', 'income'],
    ['/summary/expenses', 'expenses'],
    ['/summary/disposals/proceeds', 'disposals'],
    ['/summary/disposals/costBasis', 'disposals'],
    ['/summary/disposals/sellingCosts', 'disposals'],
    ['/summary/disposals/gain', 'disposals'],
  ] as const) {
    explainTotal.mockResolvedValueOnce({
      ...lastGain,
      kind: 'jp_record_total',
      matchesRecordedLines: true,
      value: '0',
      lineSum: '0',
      unit: 'JPY',
      path,
      jurisdiction: 'jp',
      collection,
      offset: 0,
      totalLines: 0,
      lines: [],
    });
    const html = await openFigure({ path, worksheet: '1' });
    expect(html).not.toContain('role="alert"');
    expect(html.includes('/report/saved/' + id + '/yen-print#worksheet-' + path)).toBe(
      !path.endsWith('/gain'),
    );
  }
});

it('preserves a compared yen total across the five inputs, including through a contributor', async () => {
  const token = 'replay:' + 'b'.repeat(64) + ':50';
  const field = 'taxableMiscellaneousIncome';
  const worksheet = 'yen:' + field + ':' + token;
  const target =
    '/report/saved/' +
    id +
    '/yen-print?path=' +
    encodeURIComponent('/summary/reported/' + field) +
    '&amp;comparison=' +
    encodeURIComponent(token) +
    '#worksheet-';
  for (const [path, collection] of [
    ['/summary/incomeTotal', 'income'],
    ['/summary/expenses', 'expenses'],
    ['/summary/disposals/proceeds', 'disposals'],
    ['/summary/disposals/costBasis', 'disposals'],
    ['/summary/disposals/sellingCosts', 'disposals'],
  ] as const) {
    explainTotal.mockResolvedValueOnce({
      ...lastGain,
      kind: 'jp_record_total',
      matchesRecordedLines: true,
      value: '0',
      lineSum: '0',
      unit: 'JPY',
      path,
      jurisdiction: 'jp',
      collection,
      offset: collection === 'expenses' ? 50 : 0,
      totalLines: collection === 'expenses' ? 51 : 0,
      nextOffset: null,
      lines:
        collection === 'expenses'
          ? [{ path: '/expenses/50/value', recordId: 'fee', description: 'ETH', value: '0' }]
          : [],
    });
    const html = await openFigure({
      path,
      worksheet,
      offset: collection === 'expenses' ? '50' : '0',
    });
    if (collection === 'expenses') {
      expect(html).toContain(
        'offset=50&amp;listOffset=0&amp;worksheet=' + encodeURIComponent(worksheet),
      );
      expect(html).toContain(
        'offset=0&amp;listOffset=0&amp;worksheet=' + encodeURIComponent(worksheet),
      );
    }
    expect(html).toContain(target + path);
    expect(html).not.toContain('Back to compared amount');
  }
  const path = '/expenses/50/value';
  const query = { path, fromTotal: '/summary/expenses', offset: '50', worksheet };
  const detail = {
    reportId: id,
    path,
    row: {},
    value: '1',
    unit: 'JPY',
    rulePack: { id: 'jp' },
    rules: [],
    lotHistory: { status: 'not_applicable', lots: [] },
    sourceTransactions: [{ eventId: event, archivedSourceHref: '/csv' }],
  };
  explainFigure.mockResolvedValueOnce(detail);
  const source = await openFigure(query);
  expect(source).toContain(target + query.fromTotal);
  for (const hash of ['original-rows', 'contributor-' + path])
    expect(source).toContain('worksheet=' + encodeURIComponent(worksheet) + '#' + hash);
  for (const bad of [
    { fromTotal: '/summary/incomeTotal' },
    { worksheet: 'yen:constructor:' + token },
    { worksheet: 'yen:' + field + ':https://example.org' },
    { worksheet: worksheet + ':rounded' },
    { worksheet: worksheet + '#fake' },
    { worksheet: 'yen:' + field + ':before:' + id + ':-1' },
  ]) {
    explainFigure.mockResolvedValueOnce(detail);
    expect(await openFigure({ ...query, ...bad })).not.toMatch(/yen-print|worksheet=yen/);
  }
  explainFigure.mockResolvedValueOnce({ ...detail, rulePack: { id: 'us' } });
  expect(await openFigure(query)).not.toContain('/yen-print');
});

it('returns from unrounded US gains only to the corresponding linked worksheet inputs', async () => {
  for (const bucket of ['shortTerm', 'longTerm']) {
    for (const field of ['gain', 'costBasis', 'sellingCosts', 'proceeds']) {
      const path = '/summary/' + bucket + '/' + field;
      explainTotal.mockResolvedValueOnce({
        ...lastGain,
        bucket,
        path,
        jurisdiction: 'us',
        taxYear: 2025,
        timeZone: 'America/Chicago',
        matchesRecordedLines: true,
        value: '0',
        lineSum: '0',
        offset: 0,
        totalLines: 0,
        lines: [],
      });
      const html = await openFigure({ path, worksheet: '1' });
      expect(html).not.toContain('role="alert"');
      expect(html.includes('/report/saved/' + id + '/ledger-print#worksheet-' + path)).toBe(
        field === 'gain',
      );
    }
  }
});

it('returns from US disposal gains and their source rows only to that sale in the saved schedule', async () => {
  for (const [path, pack, worksheet, allowed] of [
    ['/disposals/39/gain', 'us', 'schedule', true],
    ['/disposals/39/gain', 'us', 'excluded', true],
    ['/disposals/39/gain', 'jp', 'excluded', false],
    ['/disposals/39/quantity', 'us', 'excluded', false],
    ['/summary/form8949/39/gain', 'us', 'excluded', false],
    ['/disposals/39/gain', 'jp', 'schedule', false],
    ['/disposals/39/gain', 'us', 'schedule/other', false],
    ['/disposals/39/quantity', 'us', 'schedule', false],
    ['/summary/form8949/39/gain', 'us', 'schedule', false],
  ] as const) {
    explainFigure.mockResolvedValueOnce({
      reportId: id,
      path,
      row: {},
      value: '1',
      unit: 'USD',
      rulePack: { id: pack },
      rules: [],
      lotHistory: { status: 'not_applicable', lots: [] },
      sourceTransactions: [{ eventId: event, archivedSourceHref: '/csv' }],
    });
    const html = await openFigure({ path, worksheet });
    for (const [flag, param] of [
      ['schedule', 'sale'],
      ['excluded', 'excludedSale'],
    ] as const) {
      expect(html.includes('/schedule-d-print?' + param + '=39#schedule-sale-39')).toBe(
        allowed && flag === worksheet,
      );
      expect(html.includes('worksheet=' + flag + '#original-rows')).toBe(
        allowed && flag === worksheet,
      );
    }
  }
});

import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import SavedFigures from './page';

const { downloadSavedCalculation, savedSource } = vi.hoisted(() => ({
  downloadSavedCalculation: vi.fn(),
  savedSource: vi.fn(),
}));
vi.mock('../../../../../lib/backend', () => ({
  getBackend: () => ({ mode: 'api', downloadSavedCalculation, savedSource }),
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
  expect(await page()).toContain('/report/saved/' + id + '/preview?lots=saved');
  downloadSavedCalculation.mockResolvedValueOnce(Response.json(identified));
  const html = await page();
  expect(html).toContain('/report/identify?from=' + id);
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
  const sourceList = pair.split('<ul>')[1]!.split('</ul>')[0]!;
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

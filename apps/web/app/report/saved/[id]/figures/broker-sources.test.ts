import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { BrokerReportSources } from '@svdt/domain';
import { BrokerSources } from './broker-sources';

const id = 'ee3bb21c-383f-4dc5-80bb-1937c97fbcdd';
const previous = 'bcee7bdb-4400-4e03-b276-c79557f01dce';
const sha256 = 'a'.repeat(64);
const reconciliation = { statementId: id, accountName: 'broker', statementSha256: sha256 };
const worksheet = {
  accountName: 'broker',
  statementIds: [id],
  statementEvidence: [
    { id, sha256, replacedBy: null },
    { id: previous, sha256: 'c'.repeat(64), replacedBy: id },
  ],
};
const reportId = '3'.repeat(64);
const bundle = `/report/saved/${reportId}/accountant-package?originals=1`;
const html = (report: BrokerReportSources, lang: 'en' | 'ja' = 'en') =>
  renderToStaticMarkup(BrokerSources({ report, reportId, lang }));

describe('broker originals on the verified saved report', () => {
  it('links each selected original once using the saved checksum', () => {
    const value = html(
      {
        reconciliation: { ...reconciliation, statementSha256: undefined },
        unreportedSalesWorksheet: worksheet,
      },
      'ja',
    );
    expect(value).toContain('ブローカー明細の原本');
    expect(value).toContain(bundle);
    expect(value).toContain('ブローカー明細の原本を含むZIPを照合');
    expect(value).toContain('ブローカー明細のCSV原本を含む');
    expect(value.match(/<a /g)).toHaveLength(2);
    expect(value).toContain('/broker-statements/' + id + '/source?sha256=' + sha256);
    expect(value).not.toContain(previous);
  });
  it('includes an older upload when the separate reconciliation selected it', () => {
    const value = html({
      reconciliation: { ...reconciliation, statementId: previous, statementSha256: undefined },
      unreportedSalesWorksheet: worksheet,
    });
    expect(value.match(/<a /g)).toHaveLength(3);
    expect(value).toContain('/broker-statements/' + previous + '/source?sha256=' + 'c'.repeat(64));
  });
  it('identifies a historical statement whose checksum was never recorded', () => {
    const value = html({
      unreportedSalesWorksheet: { accountName: 'old broker', statementIds: [id] },
    });
    expect(value).toContain(id);
    expect(value).toContain('no saved checksum');
    expect(value).not.toContain('type="file"');
    expect(value).not.toContain('<a ');
  });
  it.each([
    { reconciliation, unreportedSalesWorksheet: { ...worksheet, accountName: 'different' } },
    {
      reconciliation: { ...reconciliation, statementSha256: '0'.repeat(64) },
      unreportedSalesWorksheet: worksheet,
    },
    { reconciliation: { ...reconciliation, statementSha256: 'bad' } },
    { reconciliation: { ...reconciliation, statementId: '../other' } },
    { reconciliation, unreportedSalesWorksheet: { accountName: 'broker', statementIds: [id, id] } },
    { unreportedSalesWorksheet: { ...worksheet, statementEvidence: [] } },
  ])('withholds downloads for inconsistent evidence', (report) => {
    const value = html(report);
    expect(value).toContain('inconsistent');
    expect(value).not.toContain('type="file"');
    expect(value).not.toContain('<a ');
  });
  it('withholds a contradictory superseded upload while retaining the unrelated current download', () => {
    const value = html({
      reconciliation: { ...reconciliation, statementId: previous },
      unreportedSalesWorksheet: worksheet,
    });
    expect(value).toContain('inconsistent');
    expect(value).not.toContain(bundle);
    expect(value).not.toContain('/broker-statements/' + previous + '/source');
    expect(value).toContain('/broker-statements/' + id + '/source?sha256=' + sha256);
  });
  it('omits the control when the report selected no broker statements', () => {
    expect(html({})).toBe('');
    expect(html({ unreportedSalesWorksheet: { accountName: 'empty', statementIds: [] } })).toBe('');
  });
});

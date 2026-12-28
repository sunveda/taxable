'use client';

import type { ImportWarningPage } from '../../lib/api-types';
import { downloadJson } from '../../lib/download-json';

export function DownloadWarningPage({
  importId,
  page,
  pageSize,
  result,
  label,
}: {
  importId: string;
  page: number;
  pageSize: number;
  result: ImportWarningPage;
  label: string;
}) {
  function download() {
    downloadJson(`svdt-import-${importId}-warnings-${page}.json`, {
      format: 'svdt.import-warning-page.v1',
      importId,
      accountName: result.accountName,
      filename: result.filename,
      code: result.code ?? null,
      ...(result.line !== undefined && { line: result.line }),
      page,
      pageSize,
      totalMatchingWarnings: result.total,
      warnings: result.data,
    });
  }
  return (
    <button className="secondary receipt-download" type="button" onClick={download}>
      {label}
    </button>
  );
}

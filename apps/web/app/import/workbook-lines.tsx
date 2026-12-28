'use client';

import { useState } from 'react';
import { downloadFile } from '../../lib/download-json';
import { t, type Lang } from '../../lib/i18n';
import {
  worksheetRow,
  workbookLineFile,
  type WorkbookLocations,
} from '../../lib/workbook-locations';

export function WorkbookLines({
  lang,
  locations,
  earlier = false,
}: {
  lang: Lang;
  locations: WorkbookLocations;
  earlier?: boolean;
}) {
  const tr = t(lang).importPage;
  const [query, setQuery] = useState('');
  const row = worksheetRow(locations, query);
  return (
    <details className="explain import-guide">
      <summary>{earlier ? tr.earlierSheetRows : tr.currentSheetRows}</summary>
      <p className="small">{tr.sheetRowsHint}</p>
      <label>
        {earlier ? tr.earlierCsvLine : tr.currentCsvLine}
        <input
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={query}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.preventDefault();
          }}
          onChange={(event) => {
            // Looking up a number must not reset a completed comparison.
            event.stopPropagation();
            setQuery(event.currentTarget.value);
          }}
        />
      </label>
      <p role="status">{query.trim() && (row === undefined ? tr.noSheetRow : tr.sheetRow(row))}</p>
      <button
        type="button"
        className="secondary receipt-download"
        onClick={() =>
          downloadFile(
            earlier ? 'gemini-earlier-lines.csv' : 'gemini-current-lines.csv',
            workbookLineFile(locations),
          )
        }
      >
        {earlier ? tr.earlierSheetDownload : tr.currentSheetDownload}
      </button>
    </details>
  );
}

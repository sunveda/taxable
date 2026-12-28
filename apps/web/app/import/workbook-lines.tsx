'use client';

import { useRef, useState } from 'react';
import { downloadFile } from '../../lib/download-json';
import { t, type Lang } from '../../lib/i18n';
import {
  csvStartLine,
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
  const input = useRef<HTMLInputElement>(null);
  const [fromSheet, setFromSheet] = useState(false);
  const match = fromSheet ? csvStartLine(locations, query) : worksheetRow(locations, query);
  const label = fromSheet
    ? earlier
      ? tr.earlierWorksheetRow
      : tr.currentWorksheetRow
    : earlier
      ? tr.earlierCsvLine
      : tr.currentCsvLine;
  const message = fromSheet
    ? match === undefined
      ? tr.noCsvStart
      : tr.csvStart(match)
    : match === undefined
      ? tr.noSheetRow
      : tr.sheetRow(match);
  return (
    <details className="explain import-guide">
      <summary>{earlier ? tr.earlierSheetRows : tr.currentSheetRows}</summary>
      <p className="small">{tr.sheetRowsHint}</p>
      <label>
        {label}
        <input
          ref={input}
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
      <p role="status">{query.trim() && message}</p>
      <div className="row">
        <button
          type="button"
          className="secondary receipt-download"
          onClick={() => {
            setFromSheet(!fromSheet);
            setQuery(match === undefined ? '' : String(match));
            input.current?.focus();
          }}
        >
          {fromSheet ? tr.searchFromCsv : tr.searchFromWorksheet}
        </button>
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
      </div>
    </details>
  );
}

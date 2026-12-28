// Only numeric positions leave the conversion worker alongside the prepared CSV.
export type WorkbookLocations = { csvLines: number[]; sheetRows: number[] };

function matchPosition(query: string, from: number[], to: number[]) {
  const digits = query.trim();
  if (!/^[0-9]{1,10}$/.test(digits)) return undefined;
  const index = from.indexOf(Number(digits));
  return index < 0 ? undefined : to[index];
}

export function worksheetRow({ csvLines, sheetRows }: WorkbookLocations, query: string) {
  return matchPosition(query, csvLines, sheetRows);
}

export function csvStartLine({ csvLines, sheetRows }: WorkbookLocations, query: string) {
  return matchPosition(query, sheetRows, csvLines);
}

export function workbookLineFile({ csvLines, sheetRows }: WorkbookLocations) {
  const records = csvLines.map((line, i) => line + ',' + sheetRows[i]);
  return new Blob(['csv_line,worksheet_row\r\n', records.join('\r\n'), '\r\n'], {
    type: 'text/csv;charset=utf-8',
  });
}

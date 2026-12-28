// Only numeric positions leave the conversion worker alongside the prepared CSV.
export type WorkbookLocations = { csvLines: number[]; sheetRows: number[] };

export function worksheetRow(locations: WorkbookLocations, query: string) {
  const digits = query.trim();
  if (!/^[0-9]{1,10}$/.test(digits)) return undefined;
  const index = locations.csvLines.indexOf(Number(digits));
  return locations.sheetRows[index];
}

export function workbookLineFile({ csvLines, sheetRows }: WorkbookLocations) {
  const records = csvLines.map((line, i) => line + ',' + sheetRows[i]);
  return new Blob(['csv_line,worksheet_row\r\n', records.join('\r\n'), '\r\n'], {
    type: 'text/csv;charset=utf-8',
  });
}

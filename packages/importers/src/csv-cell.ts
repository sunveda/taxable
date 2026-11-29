/** Keep text literal when opened in a spreadsheet, including text already starting with a quote. */
export function csvCell(value: string): string {
  const text =
    /^[\s\uFEFF]*[=+@'＝＋－＠-]/u.test(value) || /^[\t\r\n]/u.test(value) ? "'" + value : value;
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}

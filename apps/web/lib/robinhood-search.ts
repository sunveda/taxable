// The CSV execution ID is rh-<order UUID>-<one-based fill sequence>.
// A complete fill ID must distinguish fill 1 from fills 10, 11, etc.
export function findExecutions<T extends { id: string; canceled: boolean }>(
  rows: readonly T[],
  text: string,
  canceledOnly: boolean,
) {
  const query = text.trim().toLowerCase();
  const exact = /^rh-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}-[0-9]+$/.test(query);
  return rows.filter(
    (row) => (!canceledOnly || row.canceled) && (exact ? row.id === query : row.id.includes(query)),
  );
}

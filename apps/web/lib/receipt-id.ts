// Persisted receipts use UUIDs. The local demo also has a seed and prefixed UUIDs.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function validReceiptId(id: string, demo: boolean) {
  return (
    uuid.test(id) ||
    (demo && (id === 'demo-import' || (id.startsWith('imp-') && uuid.test(id.slice(4)))))
  );
}

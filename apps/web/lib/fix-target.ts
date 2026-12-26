// Native GET forms normalize line breaks. Never silently switch to a different ID.
export function canFilterFixes(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    id.length > 0 &&
    !id.includes('\0') &&
    !id.includes('\r') &&
    !id.includes('\n')
  );
}

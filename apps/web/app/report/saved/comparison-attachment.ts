export function comparisonAttachment(result: Response, attachment: string, unsupported: string) {
  const headers = { 'Cache-Control': 'private, no-store' };
  // Older APIs ignore download=1 and return only the first page.
  if (
    result.status !== 200 ||
    !result.body ||
    result.headers.has('Content-Range') ||
    result.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase() !==
      'application/json' ||
    result.headers.get('Content-Disposition') !== attachment
  ) {
    // A cloned fetch body can keep cancellation pending on the runtime's other reader.
    void result.body?.cancel().catch(() => {});
    return new Response(unsupported, { status: 502, headers });
  }
  return new Response(result.body, {
    headers: {
      ...headers,
      'Content-Type': 'application/json',
      'Content-Disposition': attachment,
    },
  });
}

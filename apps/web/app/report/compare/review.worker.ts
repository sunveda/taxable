import {
  compareVerifiedReports,
  fileError,
  pageSize,
  verifyLocalFile,
  type WorkerRequest,
  type WorkerReply,
  type Filter,
} from './review';

let comparison: ReturnType<typeof compareVerifiedReports> | undefined;
let summary: NonNullable<typeof comparison>['changes'] = [];
function send(reply: WorkerReply) {
  self.postMessage(reply);
}
function sendPage(filter: Filter, page: number) {
  const rows = filter === 'summary' ? summary : (comparison?.changes ?? []);
  const start = page * pageSize;
  const preview = (value: unknown) => {
    const text = JSON.stringify(value);
    return text.length > 512 ? text.slice(0, 512).replace(/[\uD800-\uDBFF]$/u, '') + '…' : text;
  };
  send({
    type: 'page',
    filter,
    page,
    rows: rows.slice(start, start + pageSize).map((row) => ({
      path: row.path,
      change: row.change,
      ...('before' in row ? { before: preview(row.before) } : {}),
      ...('after' in row ? { after: preview(row.after) } : {}),
    })),
  });
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  let file: 'first' | 'second' | null = null;
  try {
    if (request.type === 'page') {
      sendPage(request.filter, request.page);
      return;
    }
    if (request.type === 'export') {
      if (comparison)
        send({
          type: 'export',
          blob: new Blob([JSON.stringify(comparison, null, 2) + '\n'], {
            type: 'application/json',
          }),
        });
      return;
    }
    if (!globalThis.crypto?.subtle) {
      send({ type: 'error', file: null, code: 'crypto' });
      return;
    }
    file = 'first';
    const before = await verifyLocalFile(request.first, request.firstId);
    if (!request.second) {
      send({ type: 'verified', before: before.provenance.reportId });
      return;
    }
    file = 'second';
    const after = await verifyLocalFile(request.second, request.secondId);
    file = null;
    comparison = compareVerifiedReports(before, after);
    summary = comparison.changes.filter(
      (c) => c.path === '/summary' || c.path.startsWith('/summary/'),
    );
    send({
      type: 'compared',
      before: comparison.before,
      after: comparison.after,
      changedInputs: comparison.changedInputs,
      count: comparison.changes.length,
      summaryCount: summary.length,
    });
    sendPage('all', 0);
  } catch (error) {
    send({ type: 'error', file, code: fileError(error) });
  }
};

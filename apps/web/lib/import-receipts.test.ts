import { expect, it, vi } from 'vitest';

it('keeps earlier demo receipts distinct when modules reload during the same clock tick', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1700000000000);
  const input = {
    account: 'wallet',
    filename: 'history.csv',
    content: Buffer.from(
      'timestamp,type,id,received_asset,received_quantity\n2025-01-01T00:00:00Z,deposit,one,BTC,1',
    ),
  };
  const user = 'demo-receipt-reload';
  try {
    vi.resetModules();
    const first = await (await import('./demo-backend')).demoBackend.importCsv(user, input);
    vi.resetModules();
    const backend = (await import('./demo-backend')).demoBackend;
    const second = await backend.importCsv(user, input);
    expect(first.importId).not.toBe(second.importId);
    const { hash } = await import('node:crypto');
    const digest = hash('sha256', input.content);
    const history = await backend.listImports(user, true);
    expect(history.slice(0, 2).map((row) => row.sha256)).toEqual([digest, digest]);
    expect(JSON.stringify(await backend.listImports(user))).not.toContain(digest);
    expect(await (await backend.exportLedger(user, 'json')).text()).not.toContain(digest);
    const rows = (importId: string) =>
      backend.listEvents(user, { importId, limit: 1, includeTotal: true });
    expect(await rows(first.importId)).toMatchObject({ total: 0, data: [] });
    expect(await rows(second.importId)).toMatchObject({
      total: 1,
      data: [{ importId: second.importId }],
    });
    const file = await backend.exportLedger(user, 'json', { importId: first.importId });
    expect(await file.json()).toMatchObject({ filters: { importId: first.importId }, events: [] });
    expect((await backend.listImports(user)).slice(0, 2).map((row) => row.id)).toEqual([
      second.importId,
      first.importId,
    ]);
  } finally {
    clock.mockRestore();
  }
});

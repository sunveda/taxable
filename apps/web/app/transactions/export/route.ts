import { validLedgerPeriod, ledgerEventKinds } from '@svdt/domain';
import { ApiError } from '../../../lib/api-types';
import { getBackend } from '../../../lib/backend';
import { validReceiptId } from '../../../lib/receipt-id';
import { getSession } from '../../../lib/session';

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const format = params.get('format') ?? 'json';
  const eventId = params.get('eventId');
  const importId = params.get('importId')?.toLowerCase();
  const account = params.get('account');
  const wallet = params.get('wallet');
  const asset = params.get('asset')?.trim();
  const fromYear = params.get('fromYear') ?? undefined;
  const throughYear = params.get('throughYear') ?? undefined;
  const timeZone = params.get('timeZone') ?? undefined;
  const selectedKind = params.get('kind');
  const kind = ledgerEventKinds.find((value) => value === selectedKind);
  const filters =
    params.has('eventId') ||
    params.has('importId') ||
    params.has('kind') ||
    params.has('account') ||
    params.has('wallet') ||
    params.has('asset') ||
    params.has('throughYear')
      ? {
          ...(eventId && { eventId }),
          ...(importId && { importId }),
          ...(account && { account }),
          ...(wallet && { wallet }),
          ...(asset && { asset }),
          ...(kind && { kind }),
          ...(fromYear && { fromYear }),
          ...(throughYear && timeZone && { throughYear, timeZone }),
        }
      : undefined;
  const headers = { 'Cache-Control': 'private, no-store' };
  if (format !== 'json' && format !== 'csv') return new Response(null, { status: 400, headers });
  if (
    params.getAll('eventId').length > 1 ||
    (eventId !== null && (!eventId.trim() || eventId.includes('\0'))) ||
    params.getAll('importId').length > 1 ||
    (params.has('kind') && !kind) ||
    (params.has('account') && !account) ||
    (params.has('wallet') && !wallet) ||
    (params.has('asset') && (!asset || asset.includes('\0'))) ||
    !validLedgerPeriod({ fromYear, throughYear, timeZone }) ||
    params.getAll('fromYear').length > 1 ||
    params.getAll('throughYear').length > 1 ||
    params.getAll('timeZone').length > 1 ||
    params.getAll('asset').length > 1 ||
    params.getAll('wallet').length > 1 ||
    params.getAll('kind').length > 1 ||
    params.getAll('account').length > 1
  )
    return new Response(null, { status: 400, headers });
  const session = await getSession();
  try {
    const backend = getBackend();
    if (importId !== undefined && !validReceiptId(importId, backend.mode === 'demo'))
      return new Response(null, { status: 400, headers });
    const file = await backend.exportLedger(session.userId, format, filters);
    return new Response(file.body, {
      headers: {
        ...headers,
        'Content-Type': format === 'json' ? 'application/json' : 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="svdt-${backend.mode === 'demo' ? 'demo-' : ''}${filters ? 'transactions-selection' : 'ledger'}.${format}"`,
      },
    });
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    return new Response(
      session.lang === 'ja' ? '取引履歴を取得できませんでした。' : 'Unable to download the ledger.',
      { status: error.status, headers },
    );
  }
}

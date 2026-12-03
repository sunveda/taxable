'use server';
import { getBackend } from '../../lib/backend';
import { getSession } from '../../lib/session';
import { saleSettings } from './settings';
import { saleCopy } from './copy';
import type { DisposalPreview } from '@svdt/tax-engine';
import { isFiat } from '@svdt/domain';

type SaleField = 'account' | 'asset' | 'quantity' | 'proceeds' | 'fee' | 'at';

export async function estimateSale(
  form: FormData,
): Promise<{ preview: DisposalPreview } | { error: string; field?: SaleField }> {
  const session = await getSession();
  const tr = saleCopy(session.lang);
  const field = (key: string) => form.get(key)?.toString().trim() ?? '';
  const accountId = field('account'),
    asset = field('asset'),
    quantity = field('quantity'),
    proceeds = field('proceeds'),
    sellingFee = field('fee'),
    at = field('at');
  const label = /^[^\p{Cc}\p{Cs}]{1,256}$/u;
  const decimal = (s: string) => s.length <= 128 && /^\d+(\.\d+)?$/.test(s);
  if (!label.test(accountId)) return { field: 'account', error: tr.invalidAccount };
  if (!label.test(asset) || isFiat(asset)) return { field: 'asset', error: tr.invalidAsset };
  if (!decimal(quantity) || !/[1-9]/.test(quantity))
    return { field: 'quantity', error: tr.invalidQuantity };
  if (!decimal(proceeds) || !/[1-9]/.test(proceeds))
    return { field: 'proceeds', error: tr.invalidProceeds };
  if (sellingFee && !decimal(sellingFee)) return { field: 'fee', error: tr.invalidFee };
  const asOf = at.length === 16 ? at + ':00Z' : at + 'Z';
  if (
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,3})?)?$/.test(at) ||
    !Number.isFinite(Date.parse(asOf)) ||
    new Date(asOf).toISOString().slice(0, at.length) !== at
  )
    return { field: 'at', error: tr.invalidTime };
  try {
    const backend = getBackend();
    const { inputs, revision } = saleSettings(session, backend.mode);
    if (field('settings') !== revision) return { error: tr.changed };
    return {
      preview: await backend.previewSale(session.userId, {
        ...inputs,
        accountId,
        asset,
        quantity,
        proceeds,
        asOf,
        ...(sellingFee && { sellingFee }),
      }),
    };
  } catch {
    return { error: tr.unavailable };
  }
}

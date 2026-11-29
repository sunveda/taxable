import type { AssetAmount, LedgerEvent } from './api-types';
import { asset, qty } from './format';
import { t, type Lang } from './i18n';

export function kindLabel(e: LedgerEvent, lang: Lang): string {
  const k = t(lang).tx.kinds;
  if (e.kind === 'trade') {
    if (e.sent.asset.startsWith('fiat:')) return k.buy;
    if (e.received.asset.startsWith('fiat:')) return k.sell;
    return k.swap;
  }
  return k[e.kind];
}

const amt = (a: AssetAmount) => `${qty(a.quantity)} ${asset(a.asset)}`;

export function describeEvent(e: LedgerEvent, lang: Lang): string {
  const tr = t(lang).tx;
  const fee = 'fee' in e && e.fee && e.kind !== 'fee' ? ` (${tr.fee} ${amt(e.fee)})` : '';
  switch (e.kind) {
    case 'trade':
      return `${amt(e.sent)} → ${amt(e.received)}${fee}`;
    case 'transfer':
      return `${qty(e.quantity)} ${asset(e.asset)}: ${e.fromAccountId} → ${e.toAccountId}${fee}`;
    case 'income':
      return `+${amt(e.received)}`;
    case 'fee':
      return `−${amt(e.fee)}`;
    case 'external_deposit':
      return `+${amt(e.received)}`;
    case 'external_withdrawal':
      return `−${amt(e.sent)}`;
  }
}

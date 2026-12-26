'use server';
import { normalizeOpeningBalances } from '@svdt/domain';
import { previewSnapshot, type SnapshotChange } from '../../lib/snapshot-preview';
import { openingDigest, openingLotContext } from '../../lib/opening-lot';
import { maxImportBytes } from '../../lib/upload-limits';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { ApiError, snapshotIdPattern } from '../../lib/api-types';
import { getBackend } from '../../lib/backend';
import { openingCopy, type OpeningDeclaration } from '../../lib/opening-balances';
import { getSession, openingCookie } from '../../lib/session';

type FormResult = { href: string } | { error: string };

export async function saveDeclaration(form: FormData): Promise<FormResult> {
  const session = await getSession();
  const tr = openingCopy(session.lang);
  try {
    const backend = getBackend();
    if (backend.mode === 'demo') return { error: tr.demo };
    let content: Uint8Array;
    if (form.has('file')) {
      const file = form.get('file');
      if (!(file instanceof File) || !file.size || file.size > maxImportBytes)
        return { error: tr.badFile };
      content = new Uint8Array(await file.arrayBuffer());
    } else {
      const currency = form.get('currency');
      if (currency !== 'USD' && currency !== 'JPY') return { error: tr.invalid };
      const positions = new Map<string, OpeningDeclaration['positions'][number]>();
      for (const row of form.getAll('row')) {
        const field = (name: string) => String(form.get(name + ':' + row) ?? '').trim();
        const accountId = field('account');
        const asset = field('asset');
        const asOf = field('asOf');
        const key = JSON.stringify([accountId, asset]);
        const position = positions.get(key) ?? { accountId, asset, asOf, lots: [] };
        if (position.asOf !== asOf) return { error: tr.invalid };
        position.lots.push({
          acquiredAt: field('acquired'),
          quantity: field('quantity'),
          costBasis: field('basis'),
        });
        positions.set(key, position);
      }
      content = new TextEncoder().encode(
        JSON.stringify({ currency, positions: [...positions.values()] }),
      );
      if (content.length > maxImportBytes) return { error: tr.badFile };
    }
    const saved = await backend.saveOpening(session.userId, content);
    if (!snapshotIdPattern.test(saved.id)) return { error: tr.unavailable };
    revalidatePath('/opening-balances');
    return { href: '/opening-balances/' + saved.id };
  } catch (err) {
    return {
      error:
        err instanceof ApiError && err.status === 422
          ? err.message
          : err instanceof ApiError && err.status === 400
            ? tr.invalid
            : tr.unavailable,
    };
  }
}

export async function selectDeclaration(form: FormData): Promise<FormResult> {
  const session = await getSession();
  const tr = openingCopy(session.lang);
  const currency = form.get('currency');
  if (currency !== 'USD' && currency !== 'JPY') return { error: tr.invalid };
  const id = form.get('id');
  const backend = getBackend();
  if (backend.mode === 'demo') return { error: tr.demo };
  if (id !== null) {
    if (typeof id !== 'string' || !snapshotIdPattern.test(id)) return { error: tr.invalid };
    try {
      const declaration = await backend.getOpening(session.userId, id);
      if (declaration.currency !== currency || declaration.id !== id) return { error: tr.invalid };
    } catch {
      return { error: tr.unavailable };
    }
  }
  return updateOpening(session.userId, currency, id);
}

export async function confirmOpeningChange(
  id: string,
  mode: SnapshotChange,
  before: string,
  after: string,
): Promise<FormResult> {
  const tr = openingCopy((await getSession()).lang);
  try {
    const review = await previewSnapshot('opening', id, mode);
    if (!review || review.beforeId !== before || review.afterId !== after)
      return { error: tr.previewStale };
    return updateOpening(review.session.userId, review.currency, review.proposed);
  } catch {
    return { error: tr.previewError };
  }
}

async function updateOpening(
  userId: string,
  currency: 'USD' | 'JPY',
  id: string | null,
): Promise<FormResult> {
  const jar = await cookies();
  if (id === null) jar.delete(openingCookie(userId, currency));
  else {
    jar.set(openingCookie(userId, currency), id, {
      path: '/',
      maxAge: 365 * 86400,
      httpOnly: true,
      sameSite: 'lax',
    });
  }
  revalidatePath('/', 'layout');
  return { href: '/opening-balances' };
}

export async function saveOpeningLot(form: FormData): Promise<FormResult> {
  const tr = openingCopy((await getSession()).lang);
  const field = (key: string) => {
    const values = form.getAll(key);
    return values.length === 1 && typeof values[0] === 'string' ? values[0].trim() : '';
  };
  try {
    const context = await openingLotContext(field('report'), field('rank'));
    if (!context) return { error: tr.stale };
    const { backend, userId, target, existing, currency } = context;
    const asOf = existing?.asOf ?? field('asOf');
    const lot = {
      acquiredAt: field('acquired'),
      quantity: field('quantity'),
      costBasis: field('basis'),
    };
    if (!asOf || !lot.acquiredAt || !lot.quantity || !lot.costBasis) return { error: tr.invalid };
    const positions = existing
      ? context.positions.map((p) => (p === existing ? { ...p, lots: [...p.lots, lot] } : p))
      : [...context.positions, { ...target, asOf, lots: [lot] }];
    const content = new TextEncoder().encode(JSON.stringify({ currency, positions }));
    if (content.length > maxImportBytes) return { error: tr.badFile };
    const saved = await backend.saveOpening(userId, content);
    // The API validates fields before normalization. Recompute the identity of
    // the complete declaration, including order within each position.
    const normalized = normalizeOpeningBalances(positions);
    if (
      'error' in normalized ||
      saved.currency !== currency ||
      saved.positionCount !== positions.length ||
      saved.id !== openingDigest({ currency, positions: normalized.positions })
    )
      return { error: tr.mismatch };
    let row = 0;
    for (const position of normalized.positions) {
      row += position.lots.length;
      if (position.accountId === target.accountId && position.asset === target.asset) break;
    }
    revalidatePath('/opening-balances');
    return {
      href: '/opening-balances/' + saved.id + '?lot=' + row + '#lot-' + row,
    };
  } catch (err) {
    if (err instanceof ApiError && [400, 422].includes(err.status)) return { error: tr.invalid };
    return { error: tr.unavailable };
  }
}

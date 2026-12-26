'use server';
import { maxImportBytes } from '../../lib/upload-limits';
import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { ApiError, snapshotIdPattern } from '../../lib/api-types';
import { getBackend } from '../../lib/backend';
import { previewSnapshot, type SnapshotChange } from '../../lib/snapshot-preview';
import { priceCopy } from '../../lib/price-snapshots';
import { getSession, priceCookie } from '../../lib/session';

type Result = { href: string } | { error: string };
export async function savePrices(form: FormData): Promise<Result> {
  const session = await getSession();
  const tr = priceCopy(session.lang);
  try {
    const backend = getBackend();
    if (backend.mode === 'demo' || backend.readOnly) return { error: tr.demo };
    let bytes: Uint8Array;
    if (form.has('file')) {
      const file = form.get('file');
      if (!(file instanceof File) || !file.size || file.size > maxImportBytes)
        return { error: tr.badFile };
      bytes = new Uint8Array(await file.arrayBuffer());
    } else {
      const quotes = form.getAll('row').map((row) => {
        const field = (name: string) => String(form.get(name + ':' + row) ?? '').trim();
        return {
          asset: field('asset'),
          currency: field('currency'),
          timestamp: field('timestamp'),
          unitPrice: field('unitPrice'),
          source: field('source'),
        };
      });
      bytes = new TextEncoder().encode(JSON.stringify({ quotes }));
      if (bytes.length > maxImportBytes) return { error: tr.badFile };
    }
    const snapshot = await backend.savePrices(session.userId, bytes);
    if (!snapshotIdPattern.test(snapshot.id)) return { error: tr.unavailable };
    revalidatePath('/price-snapshots');
    return { href: '/price-snapshots/' + snapshot.id };
  } catch (err) {
    if (err instanceof ApiError) {
      if (err.status === 422) return { error: err.message };
      if (err.status === 400) return { error: tr.invalid };
      if (err.status === 413) return { error: tr.badFile };
    }
    return { error: tr.unavailable };
  }
}

export async function selectPrices(form: FormData): Promise<Result> {
  const session = await getSession();
  const tr = priceCopy(session.lang);
  const backend = getBackend();
  if (backend.mode === 'demo' || backend.readOnly) return { error: tr.demo };
  const id = form.get('id');
  if (id !== null) {
    if (typeof id !== 'string' || !snapshotIdPattern.test(id)) return { error: tr.invalid };
    try {
      const snapshot = await backend.getPrices(session.userId, id);
      if (snapshot.id !== id) return { error: tr.unavailable };
    } catch {
      return { error: tr.unavailable };
    }
  }
  return updatePrices(session.userId, id);
}

async function updatePrices(userId: string, id: string | null): Promise<Result> {
  const jar = await cookies();
  if (id === null) jar.delete(priceCookie(userId));
  else {
    jar.set(priceCookie(userId), id, {
      path: '/',
      maxAge: 365 * 86400,
      httpOnly: true,
      sameSite: 'lax',
    });
  }
  revalidatePath('/', 'layout');
  return { href: '/price-snapshots' };
}

export async function confirmPriceChange(
  id: string,
  mode: SnapshotChange,
  before: string,
  after: string,
): Promise<Result> {
  const tr = priceCopy((await getSession()).lang);
  try {
    const review = await previewSnapshot('prices', id, mode);
    if (!review || review.beforeId !== before || review.afterId !== after)
      return { error: tr.previewStale };
    return updatePrices(review.session.userId, review.proposed);
  } catch {
    return { error: tr.previewError };
  }
}

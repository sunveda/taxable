'use server';
import { maxImportBytes } from '../../lib/upload-limits';
import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { ApiError, snapshotIdPattern } from '../../lib/api-types';
import { getBackend } from '../../lib/backend';
import { priceCopy } from '../../lib/price-snapshots';
import { getSession, priceCookie } from '../../lib/session';

type Result = { href: string } | { error: string };
export async function savePrices(form: FormData): Promise<Result> {
  const session = await getSession();
  const tr = priceCopy(session.lang);
  try {
    const backend = getBackend();
    if (backend.mode === 'demo') return { error: tr.demo };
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
  if (backend.mode === 'demo') return { error: tr.demo };
  const jar = await cookies();
  const id = form.get('id');
  if (id === null) jar.delete(priceCookie(session.userId));
  else {
    if (typeof id !== 'string' || !snapshotIdPattern.test(id)) return { error: tr.invalid };
    try {
      const snapshot = await backend.getPrices(session.userId, id);
      if (snapshot.id !== id) return { error: tr.unavailable };
    } catch {
      return { error: tr.unavailable };
    }
    jar.set(priceCookie(session.userId), id, {
      path: '/',
      maxAge: 365 * 86400,
      httpOnly: true,
      sameSite: 'lax',
    });
  }
  revalidatePath('/', 'layout');
  return { href: '/price-snapshots' };
}

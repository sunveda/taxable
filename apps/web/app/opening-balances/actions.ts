'use server';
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
  const jar = await cookies();
  if (id === null) jar.delete(openingCookie(session.userId, currency));
  else {
    if (typeof id !== 'string' || !snapshotIdPattern.test(id)) return { error: tr.invalid };
    try {
      const declaration = await backend.getOpening(session.userId, id);
      if (declaration.currency !== currency || declaration.id !== id) return { error: tr.invalid };
    } catch {
      return { error: tr.unavailable };
    }
    jar.set(openingCookie(session.userId, currency), id, {
      path: '/',
      maxAge: 365 * 86400,
      httpOnly: true,
      sameSite: 'lax',
    });
  }
  revalidatePath('/', 'layout');
  return { href: '/opening-balances' };
}

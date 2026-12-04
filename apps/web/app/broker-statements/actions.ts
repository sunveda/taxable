'use server';
import { maxStatementBytes } from '../../lib/upload-limits';
import { redirect } from 'next/navigation';
import { ApiError } from '../../lib/api-types';
import { getBackend } from '../../lib/backend';
import { statementAccount, validStatementYear } from '../../lib/broker-statements';
import { getSession } from '../../lib/session';
import { brokerCopy } from './copy';

export async function uploadStatement(_previous: string, form: FormData): Promise<string> {
  const session = await getSession();
  const tr = brokerCopy(session.lang);
  const file = form.get('file');
  const account = String(form.get('account') ?? '').trim();
  const year = Number(form.get('year'));
  if (!statementAccount.test(account) || !validStatementYear(year)) return tr.invalid;
  if (!(file instanceof File) || !file.size || file.size > maxStatementBytes) return tr.badFile;
  let id: string;
  try {
    const backend = getBackend();
    if (backend.mode === 'demo') return tr.demo;
    id = (
      await backend.importStatement(
        session.userId,
        account,
        year,
        new Uint8Array(await file.arrayBuffer()),
      )
    ).id;
  } catch (error) {
    if (error instanceof ApiError)
      return error.line ? `${tr.line} ${error.line} · ${error.message}` : error.message;
    return tr.unavailable;
  }
  redirect('/broker-statements/' + encodeURIComponent(id));
}

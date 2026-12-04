'use server';
import { maxStatementBytes } from '../../lib/upload-limits';
import { redirect } from 'next/navigation';
import { ApiError } from '../../lib/api-types';
import { getBackend } from '../../lib/backend';
import { statementAccount, validStatementYear } from '../../lib/broker-statements';
import { getSession } from '../../lib/session';
import { brokerCopy } from './copy';

type UploadError = { account: string; year: number | ''; error: string };

export async function uploadStatement(
  _previous: UploadError | null,
  form: FormData,
): Promise<UploadError> {
  const session = await getSession();
  const tr = brokerCopy(session.lang);
  const file = form.get('file');
  const account = String(form.get('account') ?? '').trim();
  const year = Number(form.get('year'));
  const destination = {
    account: statementAccount.test(account) ? account : '',
    year: validStatementYear(year) ? year : ('' as const),
  };
  if (!destination.account || destination.year === '') return { ...destination, error: tr.invalid };
  if (!(file instanceof File) || !file.size || file.size > maxStatementBytes)
    return { ...destination, error: tr.badFile };
  let id: string;
  try {
    const backend = getBackend();
    if (backend.mode === 'demo') return { ...destination, error: tr.demo };
    id = (
      await backend.importStatement(
        session.userId,
        account,
        year,
        new Uint8Array(await file.arrayBuffer()),
      )
    ).id;
  } catch (error) {
    const message =
      error instanceof ApiError
        ? error.line
          ? `${tr.line} ${error.line} · ${error.message}`
          : error.message
        : tr.unavailable;
    return { ...destination, error: message };
  }
  redirect('/broker-statements/' + encodeURIComponent(id));
}

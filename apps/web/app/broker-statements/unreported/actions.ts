'use server';
import { getSession } from '../../../lib/session';
import { calculateWorksheet, type WorksheetResult } from './calculate';
import { worksheetCopy } from './copy';

export async function reviewSales(accountName: string, form: FormData): Promise<WorksheetResult> {
  const session = await getSession();
  const corrections = Array.from(form.entries()).flatMap(([name, value]) => {
    const currentId = String(value).trim();
    return name.startsWith('replacement:') && currentId
      ? [{ previousId: name.slice('replacement:'.length), currentId }]
      : [];
  });
  const confirmed = form.getAll('confirm').map((value) => {
    const reviewKey = String(value);
    const saleTransactionId = String(form.get('sale:' + reviewKey) ?? '').trim();
    return saleTransactionId ? { reviewKey, saleTransactionId } : { reviewKey };
  });
  if (form.get('operation') === 'confirm' && !confirmed.length)
    return { error: worksheetCopy(session.lang).select };
  return calculateWorksheet(session, {
    accountName,
    replacements: corrections,
    confirmed: form.get('operation') === 'confirm' ? confirmed : [],
  });
}

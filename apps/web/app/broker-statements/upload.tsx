'use client';
import { UploadFileInput } from '../upload-file-input';
import { maxStatementBytes } from '../../lib/upload-limits';
import { useActionState } from 'react';
import type { Lang } from '../../lib/i18n';
import { SubmitButton } from '../submit-button';
import { uploadStatement } from './actions';
import { brokerCopy } from './copy';

export function StatementUpload({
  lang,
  year,
  account,
}: {
  lang: Lang;
  year: number;
  account: string;
}) {
  const [retry, action] = useActionState(uploadStatement, null);
  const tr = brokerCopy(lang);
  return (
    <form action={action} className="stack">
      <label>
        {tr.account}
        <input name="account" defaultValue={retry?.account ?? account} required maxLength={64} />
      </label>
      <label>
        {tr.year}
        <input
          name="year"
          type="number"
          min="2025"
          max="9999"
          defaultValue={retry?.year ?? year}
          required
        />
      </label>
      <label>
        {tr.file}
        <UploadFileInput
          accept=".csv,text/csv"
          tooLarge={tr.badFile}
          maxBytes={maxStatementBytes}
        />
      </label>
      <div>
        <SubmitButton>{tr.save}</SubmitButton>
      </div>
      {retry && (
        <p role="alert" className="notice error">
          {retry.error} {tr.chooseFileAgain}
        </p>
      )}
    </form>
  );
}

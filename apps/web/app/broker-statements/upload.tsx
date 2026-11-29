'use client';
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
  const [error, action] = useActionState(uploadStatement, '');
  const tr = brokerCopy(lang);
  return (
    <form action={action} className="stack">
      <label>
        {tr.account}
        <input name="account" defaultValue={account} required maxLength={64} />
      </label>
      <label>
        {tr.year}
        <input name="year" type="number" min="2025" max="9999" defaultValue={year} required />
      </label>
      <label>
        {tr.file}
        <input
          name="file"
          type="file"
          accept=".csv,text/csv"
          required
          onChange={(e) => {
            const input = e.currentTarget;
            input.setCustomValidity((input.files?.[0]?.size ?? 0) > 1024 * 1024 ? tr.badFile : '');
          }}
        />
      </label>
      <div>
        <SubmitButton>{tr.save}</SubmitButton>
      </div>
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
    </form>
  );
}

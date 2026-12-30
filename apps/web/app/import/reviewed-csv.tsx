'use client';
import { createContext, useContext, useMemo, useState } from 'react';
import type { Lang } from '../../lib/i18n';
import { maxImportBytes } from '../../lib/upload-limits';

type Selection = {
  lang: Lang;
  pending: boolean;
  choose: (file: File, importerId?: string) => void;
};
export const ReviewedFiles = createContext<Selection | null>(null);

export function ReviewedCsv({
  name,
  csv,
  importerId,
  disabled,
}: {
  name: string;
  csv: string | Blob;
  importerId?: string;
  disabled: boolean;
}) {
  const form = useContext(ReviewedFiles);
  const [failed, setFailed] = useState(false);
  const size = useMemo(() => (typeof csv === 'string' ? new Blob([csv]).size : csv.size), [csv]);
  if (!form || !size) return null;
  const ja = form.lang === 'ja';
  // Preserve the checked bytes, including the encoding of original statements.
  if (size > maxImportBytes)
    return (
      <p className="small">
        {ja
          ? '取込上限の4 MiBを超えています。ファイルを分けて確認してください。'
          : 'Over the 4 MiB import limit. Check smaller batches.'}
      </p>
    );
  return (
    <>
      <button
        type="button"
        className="secondary"
        disabled={disabled || form.pending}
        onClick={() => {
          setFailed(false);
          try {
            form.choose(new File([csv], name, { type: 'text/csv' }), importerId);
          } catch {
            setFailed(true);
          }
        }}
      >
        {ja ? 'このCSVを取込フォームで使う' : 'Use this CSV in the import form'}
      </button>
      <p className="small">
        {ja
          ? '現在のCSVを置き換えます。口座名と比較用CSVは保持されます。送信はされません。閉じた後も取込フォームにCSVが残ります。'
          : 'Replaces the current CSV and keeps the account and comparison file. Nothing is uploaded. Closing this panel leaves the CSV in the form.'}
      </p>
      {failed && (
        <p role="alert">
          {ja
            ? 'CSVを設定できませんでした。保存してから上のフォームで選択してください。'
            : 'Could not select this CSV. Download it and select it in the form above.'}
        </p>
      )}
    </>
  );
}

'use client';

import { useEffect, useState } from 'react';
import type { ImportWarningPage, ImportWarning } from '../../lib/api-types';
import { t, type Lang } from '../../lib/i18n';
import type { SourceRequest, SourceResult } from './source-rows.worker';
import { WarningRows } from './warning-rows';

export function SavedWarningRows({
  result,
  page,
  lang,
}: {
  result: ImportWarningPage;
  page: number;
  lang: Lang;
}) {
  const tr = t(lang).importPage;
  const [selection, setSelection] = useState<{ file: File | null; version: number }>({
    file: null,
    version: 0,
  });
  const { sha256, importerId } = result;
  if (!sha256 || !importerId || !result.data.some((w) => w.line !== null)) {
    return <WarningRows warnings={result.data} lang={lang} />;
  }
  return (
    <>
      <label>
        {tr.originalFile}
        <span className="hint">{tr.localReview}</span>
        <input
          type="file"
          accept=".csv,text/csv"
          onChange={(event) => {
            const file = event.target.files?.[0] ?? null;
            setSelection((previous) => ({ file, version: previous.version + 1 }));
          }}
        />
      </label>
      {selection.file ? (
        <CheckedRows
          key={`${page}-${selection.version}`}
          file={selection.file}
          sha256={sha256}
          importerId={importerId}
          warnings={result.data}
          lang={lang}
        />
      ) : (
        <WarningRows warnings={result.data} lang={lang} />
      )}
    </>
  );
}

function CheckedRows({
  file,
  sha256,
  importerId,
  warnings,
  lang,
}: {
  file: File;
  sha256: string;
  importerId: string;
  warnings: ImportWarning[];
  lang: Lang;
}) {
  const [result, setResult] = useState<SourceResult>();
  useEffect(() => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./source-rows.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }: MessageEvent<SourceResult>) => {
        worker.terminate();
        setResult(data);
      };
      worker.onerror = () => {
        worker.terminate();
        setResult({ status: 'sourceReadError' });
      };
      const lines = warnings.flatMap((w) => (w.line === null ? [] : [w.line]));
      worker.postMessage({ file, sha256, importerId, lines } satisfies SourceRequest);
    } catch {
      setResult({ status: 'sourceReadError' });
    }
    return () => worker?.terminate();
  }, [file, sha256, importerId, warnings]);
  const tr = t(lang).importPage;
  return (
    <>
      <p role="status">
        {result?.status === 'tooLarge' ? tr.errors.tooLarge : tr[result?.status ?? 'checkingFile']}
      </p>
      <WarningRows
        warnings={warnings}
        lang={lang}
        sourceDetails={(line) => {
          if (result?.status !== 'verifiedFile') return null;
          const fields = result.rows.get(line);
          return fields ? (
            <SourceFields header={result.header} fields={fields} lang={lang} />
          ) : (
            <span> · {tr.missingRecord}</span>
          );
        }}
      />
    </>
  );
}

function SourceFields({
  header,
  fields,
  lang,
}: {
  header: string[];
  fields: string[];
  lang: Lang;
}) {
  const [open, setOpen] = useState(false);
  const tr = t(lang).importPage;
  return (
    <details className="explain" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{tr.sourceFields}</summary>
      {open && (
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {fields
            .map((value, column) => {
              const label = header[column] || `${tr.sourceColumn} ${column + 1}`;
              return `${label}: ${JSON.stringify(value)}`;
            })
            .join('\n')}
        </pre>
      )}
    </details>
  );
}

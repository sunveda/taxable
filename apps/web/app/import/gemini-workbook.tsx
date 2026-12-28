'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { t, type Lang } from '../../lib/i18n';
import { maxImportBytes } from '../../lib/upload-limits';
import type { WorkbookResult } from '../../lib/gemini-workbook';
import { WorkbookLines } from './workbook-lines';
import type { WorkbookLocations } from '../../lib/workbook-locations';

type State =
  | { rows: number; locations: WorkbookLocations }
  | Exclude<WorkbookResult, { ok: true }>['error']
  | 'reading';

export function GeminiWorkbook({ lang, onReady }: { lang: Lang; onReady: () => void }) {
  const tr = t(lang).importPage;
  const [state, setState] = useState<State>();
  const job = useRef<Worker | null>(null);
  const { pending } = useFormStatus();
  function stop() {
    job.current?.terminate();
    job.current = null;
  }
  useLayoutEffect(() => stop, []);
  function prepare(input: HTMLInputElement) {
    stop();
    const source = input.files?.[0];
    const target = input.form?.elements.namedItem('file');
    const selector = input.form?.elements.namedItem('importerId');
    if (!(target instanceof HTMLInputElement) || !(selector instanceof HTMLSelectElement)) return;
    // Only the CSV input participates in submission. Invalidate an earlier file immediately.
    target.value = '';
    target.setCustomValidity('');
    if (!source) {
      setState(undefined);
      return;
    }
    if (source.size > maxImportBytes) {
      setState('workbookSize');
      return;
    }
    selector.value = 'gemini.exchange.csv.v1';
    setState('reading');
    try {
      const worker = new Worker(new URL('./gemini.worker.ts', import.meta.url), { type: 'module' });
      job.current = worker;
      const finish = (result: WorkbookResult) => {
        if (job.current !== worker) return;
        stop();
        if (!result.ok) {
          setState(result.error);
          return;
        }
        try {
          const csv = new File([result.csv], 'gemini-exchange.csv', { type: 'text/csv' });
          const transfer = new DataTransfer();
          transfer.items.add(csv);
          target.files = transfer.files;
          if (target.files.length !== 1) throw new Error();
          onReady();
          setState({ rows: result.rows, locations: result.locations });
        } catch {
          target.value = '';
          setState('workbookInvalid');
        }
      };
      worker.onerror = worker.onmessageerror = () =>
        finish({ ok: false, error: 'workbookInvalid' });
      worker.onmessage = ({ data }: MessageEvent<WorkbookResult>) => finish(data);
      worker.postMessage(source);
    } catch {
      stop();
      setState('workbookInvalid');
    }
  }
  return (
    <details className="explain import-guide">
      <summary>{tr.geminiGuide}</summary>
      <p className="small">{tr.workbookHint}</p>
      <label>
        {tr.workbookFile}
        <input
          type="file"
          accept=".xlsx"
          disabled={pending}
          onChange={(e) => prepare(e.currentTarget)}
        />
      </label>
      {state === 'reading' ? (
        <p role="status">{tr.workbookReading}</p>
      ) : typeof state === 'object' ? (
        <>
          <p role="status">{tr.workbookReady(state.rows)}</p>
          <WorkbookLines locations={state.locations} lang={lang} />
        </>
      ) : state ? (
        <p role="alert">{tr[state]}</p>
      ) : null}
      <p className="small">{tr.geminiInstructions}</p>
    </details>
  );
}

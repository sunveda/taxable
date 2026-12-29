'use client';
import { useEffect, useRef, useState } from 'react';
import type { Lang } from '../../lib/i18n';
import type { SbiCheck } from '../../lib/sbi-files';

const copy = {
  en: {
    title: 'Check SBI VC Trade files',
    intro:
      'Experimental file check only. Extract TRADE_RECORD_LIST and CASHFLOW from the same report. Choose both CSVs together, up to 4 MiB each.',
    privacy:
      'Files stay in this browser. This checks the CSV structure only. It cannot verify the account, dates, amounts or completeness. Nothing is imported.',
    choose: 'Trade and cash flow CSVs',
    check: 'Check files locally',
    busy: 'Checking files…',
    close: 'Clear and close',
    trades: 'Trades',
    cash: 'Cash flows',
    counts: (rows: number, columns: number) => rows + ' data rows · ' + columns + ' columns',
    noData: 'Headings only. Check the period in the original report.',
    pair: 'Choose exactly one TRADE_RECORD_LIST CSV and one CASHFLOW CSV with their original names.',
    archive: 'Unzip the report on your device and choose both CSVs.',
    size: 'Choose two nonempty files up to 4 MiB each.',
    duplicate: 'Both files have identical contents. Check the extracted files.',
    encoding: 'Save the original as UTF-8 or Shift_JIS CSV.',
    quotes: 'Check the quotation marks.',
    width: 'The number of fields differs from the heading row.',
    header: 'Expected 2–64 distinct, nonempty column headings.',
    empty: 'The heading row is missing.',
    failed: 'Could not check the files. Choose them again.',
    line: (n: number) => 'Line ' + n,
  },
  ja: {
    title: 'SBI VCトレードのファイルを確認',
    intro:
      '試験版です。同じ損益計算用データを解凍し、TRADE_RECORD_LIST と CASHFLOW のCSVを一緒に選択してください。各ファイルの上限は4 MiBです。',
    privacy:
      '端末内でCSVの構造のみを確認します。口座、対象期間、金額、履歴の網羅性は確認できません。取引は取り込まれません。',
    choose: '約定履歴とキャッシュフロー履歴のCSV',
    check: '端末内で確認',
    busy: '確認中…',
    close: '消去して閉じる',
    trades: '約定履歴',
    cash: 'キャッシュフロー履歴',
    counts: (rows: number, columns: number) => 'データ' + rows + '行・' + columns + '列',
    noData: '見出しのみです。元の報告書で対象期間を確認してください。',
    pair: '元のファイル名のまま、TRADE_RECORD_LIST と CASHFLOW のCSVを1つずつ選択してください。',
    archive: '端末でZIPファイルを解凍し、2つのCSVを選択してください。',
    size: '空でない4 MiB以下のファイルを2つ選択してください。',
    duplicate: '両方のファイルの内容が同じです。解凍したファイルを確認してください。',
    encoding: '元のCSVをUTF-8またはShift_JISで保存してください。',
    quotes: '引用符を確認してください。',
    width: '見出しと列数が一致しません。',
    header: '重複や空欄のない2〜64列の見出しが必要です。',
    empty: '見出し行がありません。',
    failed: '確認できませんでした。ファイルを選択し直してください。',
    line: (n: number) => n + '行目',
  },
};

export function SbiFiles({ lang }: { lang: Lang }) {
  const tr = copy[lang];
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SbiCheck>();
  const input = useRef<HTMLInputElement>(null);
  const current = useRef<Worker | null>(null);
  useEffect(
    () => () => {
      current.current?.terminate();
      current.current = null;
    },
    [],
  );
  function reset() {
    current.current?.terminate();
    current.current = null;
    setResult(undefined);
    setBusy(false);
  }
  function check() {
    reset();
    const files = Array.from(input.current?.files ?? []);
    if (files.length > 2) {
      setResult({ issue: 'pair' });
      return;
    }
    try {
      const task = new Worker(new URL('./sbi.worker.ts', import.meta.url), { type: 'module' });
      current.current = task;
      setBusy(true);
      const finish = (value: SbiCheck) => {
        if (current.current !== task) return;
        reset();
        setResult(value);
      };
      task.onmessage = ({ data }: MessageEvent<SbiCheck>) => finish(data);
      task.onerror = task.onmessageerror = () => finish({ issue: 'failed' });
      task.postMessage(files);
    } catch {
      reset();
      setResult({ issue: 'failed' });
    }
  }
  if (!open)
    return (
      <div className="import-guide">
        <button className="secondary" type="button" onClick={() => setOpen(true)}>
          {tr.title}
        </button>
      </div>
    );
  return (
    <section className="card column-mapper" aria-label={tr.title}>
      <h3>{tr.title}</h3>
      <p>{tr.intro}</p>
      <p className="small">{tr.privacy}</p>
      <label>
        {tr.choose}
        <input type="file" multiple accept=".csv,text/csv" ref={input} onChange={reset} />
      </label>
      <button type="button" disabled={busy} onClick={check}>
        {busy ? tr.busy : tr.check}
      </button>
      <button
        type="button"
        className="secondary"
        onClick={() => {
          reset();
          setOpen(false);
        }}
      >
        {tr.close}
      </button>
      {result &&
        (result.issue === null ? (
          <div role="status">
            {(['trades', 'cash'] as const).map((part) => {
              const shape = result[part];
              return (
                <p key={part}>
                  <strong>{tr[part]}</strong>
                  <br />
                  {tr.counts(shape.rows, shape.columns)} ·{' '}
                  {shape.encoding === 'utf-8' ? 'UTF-8' : 'Shift_JIS'}
                  {!shape.rows && (
                    <>
                      <br />
                      {tr.noData}
                    </>
                  )}
                </p>
              );
            })}
          </div>
        ) : (
          <p role="alert">
            {'part' in result && <strong>{tr[result.part]} · </strong>}
            {'line' in result && result.line && <strong>{tr.line(result.line)} · </strong>}
            {tr[result.issue]}
          </p>
        ))}
    </section>
  );
}

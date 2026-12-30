'use client';
import { useEffect, useRef, useState } from 'react';
import { IssueDownload } from './preview-check';
import { ReviewedCsv } from './reviewed-csv';
import type { Lang } from '../../lib/i18n';
import type { SbiCheck, SbiColumns } from '../../lib/sbi-files';

const copy = {
  en: {
    title: 'Check SBI VC Trade files',
    intro:
      'Experimental file check only. Extract TRADE_RECORD_LIST and CASHFLOW from the same report. Choose both CSVs together, up to 4 MiB each.',
    privacy:
      'Files stay in this browser. You can check CSV structure and compare two columns. It cannot verify the account, dates, amounts or completeness. Nothing is imported.',
    transfer:
      'The execution headings match an experimental SBI layout. Use TRADE_RECORD_LIST alone to preview spot trades priced in yen. Check fees, amounts and any skipped rows before import. CASHFLOW stays here and may repeat the same trades.',
    compareTitle: 'Compare reference columns (optional)',
    explain:
      'If both files use the same reference, choose its column number in each original CSV, counting from 1. Matches are exact, including spaces and case. Blank cells are skipped. A match does not prove a duplicate.',
    column: 'Choose a valid column in each file.',
    pick: 'Select a column',
    columnName: (n: number) => 'Column ' + n,
    compare: 'Compare locally',
    download: 'Download all shared references by line (CSV)',
    report:
      'One row per shared value, in trade file order. Each side lists the column, first line and total rows. Reference values stay out of the download.',
    distinct: 'Distinct values',
    repeated: 'Repeated values',
    blank: 'Blank cells',
    shared: (n: number) => (n === 1 ? '1 shared value' : n + ' shared values'),
    samples:
      'First matching line and row count in each file for up to five shared values, in trade file order.',
    example: (line: number, count: number) =>
      'line ' + line + ' (' + count + (count === 1 ? ' row)' : ' rows)'),
    choose: 'Trade and cash flow CSVs',
    check: 'Check files locally',
    busy: 'Checking files…',
    close: 'Clear and close',
    trades: 'Trades',
    cash: 'Cash flows',
    counts: (rows: number, columns: number) =>
      rows + (rows === 1 ? ' data row · ' : ' data rows · ') + columns + ' columns',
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
    download: '一致したすべての参照値の行番号をダウンロード（CSV）',
    report:
      '一致した値ごとに、約定履歴の順に1行ずつ出力します。各ファイルの列番号、最初の行番号、該当する行数だけが含まれます。参照値は含まれません。',
    transfer:
      '約定履歴の列名が試験版の形式に一致しました。TRADE_RECORD_LISTだけを使い、円建ての現物取引をプレビューできます。取込前に手数料、金額、読み取れない行を確認してください。CASHFLOWは同じ取引を含む場合があるため、フォームに渡しません。',
    intro:
      '試験版です。同じ損益計算用データを解凍し、TRADE_RECORD_LIST と CASHFLOW のCSVを一緒に選択してください。各ファイルの上限は4 MiBです。',
    privacy:
      '端末内でCSVの構造を確認し、2列の値を比較できます。口座、対象期間、金額、履歴の網羅性は確認できません。取引は取り込まれません。',
    compareTitle: '参照番号の列を比較（任意）',
    explain:
      '両ファイルに共通の参照番号がある場合、元のCSVで左から何列目にあるかをそれぞれ選びます。空白や英字の大小を含めて完全に一致する値を比較し、空欄は除きます。一致しても取引の重複とは限りません。',
    column: '各ファイルの有効な列を選択してください。',
    pick: '列を選択',
    columnName: (n: number) => n + '列目',
    compare: '端末内で比較',
    distinct: '値の種類',
    repeated: '複数行にある値の種類',
    blank: '空欄の数',
    shared: (n: number) => '両方にある値は' + n + '種類',
    samples: '約定履歴の順に最大5件、各ファイルで最初に一致した行と該当行数を表示します。',
    example: (line: number, count: number) => line + '行目（計' + count + '行）',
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
  const [execution, setExecution] = useState<{ file: File; importerId: string }>();
  const [result, setResult] = useState<SbiCheck>();
  const [columns, setColumns] = useState<SbiColumns>({ trades: 0, cash: 0 });
  const input = useRef<HTMLInputElement>(null);
  const current = useRef<Worker | null>(null);
  useEffect(
    () => () => {
      current.current?.terminate();
      current.current = null;
    },
    [],
  );
  function stop() {
    current.current?.terminate();
    current.current = null;
    setBusy(false);
  }
  function reset() {
    stop();
    setResult(undefined);
    setExecution(undefined);
    setColumns({ trades: 0, cash: 0 });
  }
  function check(selection?: SbiColumns) {
    if (selection) stop();
    else reset();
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
        stop();
        const match = value.issue === null ? value.execution : undefined;
        const file = match && files[match.index];
        setExecution(match && file ? { file, importerId: match.importerId } : undefined);
        setResult(value);
      };
      task.onmessage = ({ data }: MessageEvent<SbiCheck>) => finish(data);
      task.onerror = task.onmessageerror = () => finish({ issue: 'failed' });
      task.postMessage({ files, columns: selection });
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
      <button type="button" disabled={busy} onClick={() => check()}>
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
          <>
            <div className="mapping-grid sbi-summary" role="status">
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
            {execution && !busy && (
              <div>
                <p className="small">{tr.transfer}</p>
                <ReviewedCsv
                  name="TRADE_RECORD_LIST.csv"
                  csv={execution.file}
                  importerId={execution.importerId}
                  disabled={false}
                />
              </div>
            )}
            {result.trades.rows > 0 && result.cash.rows > 0 && (
              <>
                <h4>{tr.compareTitle}</h4>
                <p className="small">{tr.explain}</p>
                <div className="mapping-grid">
                  {(['trades', 'cash'] as const).map((part) => (
                    <label key={part}>
                      {tr[part]}
                      <select
                        disabled={busy}
                        value={columns[part]}
                        onChange={(e) => {
                          setColumns({ ...columns, [part]: Number(e.target.value) });
                          setResult({ issue: null, trades: result.trades, cash: result.cash });
                        }}
                      >
                        <option value={0}>{tr.pick}</option>
                        {Array.from({ length: result[part].columns }, (_, i) => (
                          <option key={i} value={i + 1}>
                            {tr.columnName(i + 1)}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={busy || !columns.trades || !columns.cash}
                  onClick={() => check(columns)}
                >
                  {tr.compare}
                </button>
                <div className="sbi-summary" aria-live="polite">
                  {result.overlap && !busy && (
                    <>
                      <p>
                        <strong>{tr.shared(result.overlap.shared)}</strong>
                      </p>
                      <div className="mapping-grid">
                        {(['trades', 'cash'] as const).map((part) => (
                          <div key={part}>
                            <strong>{tr[part]}</strong>
                            <dl className="small">
                              {(['distinct', 'repeated', 'blank'] as const).map((key) => (
                                <div key={key}>
                                  <dt>{tr[key]}</dt>
                                  <dd className="num">{result.overlap?.[part][key]}</dd>
                                </div>
                              ))}
                            </dl>
                          </div>
                        ))}
                      </div>
                      {result.overlap.shared > 0 && (
                        <>
                          <p className="small">{tr.samples}</p>
                          <ol className="small">
                            {result.overlap.examples.map(({ trades, cash }) => (
                              <li key={trades.line}>
                                {tr.trades} · {tr.example(trades.line, trades.count)}
                                <br />
                                {tr.cash} · {tr.example(cash.line, cash.count)}
                              </li>
                            ))}
                          </ol>
                          {result.overlap.csv && (
                            <>
                              <p className="small">{tr.report}</p>
                              <IssueDownload
                                file={result.overlap.csv}
                                lang={lang}
                                filename="svdt-sbi-shared-lines.csv"
                                label={tr.download}
                              />
                            </>
                          )}
                        </>
                      )}
                    </>
                  )}
                </div>
              </>
            )}
          </>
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

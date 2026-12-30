'use client';
import { useEffect, useRef, useState } from 'react';
import type { KrakenProblem, KrakenReview } from '@svdt/importers/kraken-ledger';
import type { Lang } from '../../lib/i18n';
import { downloadFile } from '../../lib/download-json';
import type { ExchangeManifest } from '../../lib/exchange-manifest';
import { ExchangeChecksums } from './exchange-checksums';
import { ReviewedCsv } from './reviewed-csv';

const copy = {
  en: {
    title: 'Preview Kraken ledger pages (experimental)',
    help: 'Choose consecutive Get Ledgers Info JSON replies, starting with the newest page. Use one account, one date range and the same filters. Include the final page.',
    private:
      'Use original replies only. Never include keys or request headers. Files are checked in this browser. The CSV contains transaction and reference IDs. It omits balances and cursors.',
    files: 'Ledger JSON files (1–100, up to 4 MiB total)',
    check: 'Check Kraken pages locally',
    busy: 'Checking pages…',
    clear: 'Clear and close',
    page: 'Page',
    row: 'entry',
    line: 'CSV line',
    first: 'First occurrence',
    errors: {
      files: 'Choose 1–100 files within 4 MiB.',
      page: 'Check that each file is a successful, original UTF-8 Get Ledgers Info reply without repeated fields.',
      record:
        'Check the ledger ID, reference, time, type, currency asset and decimal amounts. Extra fields and non-currency records are unsupported.',
      duplicate: 'A ledger ID occurs more than once. Check overlapping or repeated pages.',
      paging:
        'Check page order, pagination method and missing pages. For offset downloads include a final page with fewer than 50 entries, even if empty.',
      empty: 'No ledger entries found.',
      failed: 'Could not check the selected pages. Try again.',
    },
    entries: 'Ledger entries',
    events: 'Events in preview',
    skipped: 'Skipped entries',
    warnings: 'Warnings',
    mapping: 'Files in selection order and corresponding CSV lines',
    none: 'No rows',
    warn: 'Check these entries in the original replies. Some rows may not become events. Run the CSV preview to read the reasons.',
    caveat:
      'These replies cannot prove that all pages belong together or that no entries are missing. Keep the originals. The ledger uses milliseconds and the CSV preserves finer timestamps.',
    confirm:
      'I checked the page sequence, account and date range, including skipped rows and warnings.',
    download: 'Download Kraken ledger CSV',
  },
  ja: {
    title: 'Krakenの台帳ページを確認（試験版）',
    help: '同じ口座・期間・条件の Get Ledgers Info のJSON応答を、新しいページから順に最後のページまで選択してください。',
    private:
      '元の応答のみを使用し、キーやリクエストヘッダーは含めないでください。確認はブラウザ内で行います。CSVには取引IDと参照IDを含み、残高とカーソルは含みません。',
    files: '台帳JSONファイル（1～100件、合計4 MiB以内）',
    check: 'Krakenのページを端末内で確認',
    busy: '確認中…',
    clear: '消去して閉じる',
    page: 'ページ',
    row: '明細',
    line: 'CSV行',
    first: '最初の出現位置',
    errors: {
      files: '1～100ファイル、合計4 MiB以内で選択してください。',
      page: '重複項目のない、正常な Get Ledgers Info の元の応答（UTF-8）を選択してください。',
      record:
        '台帳ID、参照ID、日時、種類、通貨と金額を確認してください。追加の項目や通貨以外の資産には対応していません。',
      duplicate: '台帳IDが重複しています。重なったページや同じファイルがないか確認してください。',
      paging:
        '順序、取得方法、ページの抜けを確認してください。オフセット方式では、空でも50件未満の最終ページが必要です。',
      empty: '台帳の明細がありません。',
      failed: 'ページを確認できませんでした。もう一度お試しください。',
    },
    entries: '台帳明細',
    events: 'プレビューのイベント',
    skipped: '対象外の明細',
    warnings: '警告',
    mapping: '選択順のファイルと対応するCSV行',
    none: '明細なし',
    warn: '元の応答で該当する明細を確認してください。イベントにならない行があります。理由はCSVのプレビューで確認できます。',
    caveat:
      '応答だけでは同じ口座や全件の取得を確認できません。元のファイルは保管してください。台帳はミリ秒単位で扱い、CSVにはさらに細かい時刻も保持します。',
    confirm: 'ページの順序、口座、期間、対象外の明細と警告を確認しました。',
    download: 'Kraken台帳CSVを保存',
  },
};

type Outcome = (KrakenReview & { manifest: ExchangeManifest | null }) | KrakenProblem;
const name = 'kraken-ledgers.csv';

export function KrakenPreview({ lang }: { lang: Lang }) {
  const tr = copy[lang];
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Outcome>();
  const [checked, setChecked] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  const worker = useRef<Worker | null>(null);
  function reset() {
    worker.current?.terminate();
    worker.current = null;
    setResult(undefined);
    setChecked(false);
    setBusy(false);
  }
  function close() {
    reset();
    setReady(false);
    setOpen(false);
  }
  useEffect(() => {
    window.addEventListener('pagehide', close);
    return () => {
      window.removeEventListener('pagehide', close);
      worker.current?.terminate();
      worker.current = null;
    };
  }, []);
  function check() {
    reset();
    try {
      const task = new Worker(new URL('./kraken.worker.ts', import.meta.url), { type: 'module' });
      worker.current = task;
      setBusy(true);
      const finish = (value: Outcome) => {
        if (worker.current !== task) return;
        reset();
        setResult(value);
      };
      task.onerror = task.onmessageerror = () => finish({ error: 'failed' });
      task.onmessage = ({ data }: MessageEvent<Outcome>) => finish(data);
      task.postMessage(Array.from(files.current?.files ?? []));
    } catch {
      reset();
      setResult({ error: 'failed' });
    }
  }
  return (
    <div className="import-guide">
      {!open ? (
        <button className="secondary" type="button" onClick={() => setOpen(true)}>
          {tr.title}
        </button>
      ) : (
        <section className="card column-mapper" aria-label={tr.title}>
          <h3>{tr.title}</h3>
          <p>{tr.help}</p>
          <p className="small">{tr.private}</p>
          <label>
            {tr.files}
            <input
              ref={files}
              type="file"
              accept=".json,application/json"
              multiple
              onChange={(e) => {
                reset();
                setReady(!!e.currentTarget.files?.length);
              }}
            />
          </label>
          <button type="button" disabled={!ready || busy} onClick={check}>
            {busy ? tr.busy : tr.check}
          </button>
          <button type="button" className="secondary" onClick={close}>
            {tr.clear}
          </button>
          {result &&
            ('error' in result ? (
              <p role="alert" className="notice error">
                {tr.errors[result.error]}
                {result.page && (
                  <>
                    {' '}
                    {tr.page} {result.page}
                  </>
                )}
                {result.row && (
                  <>
                    {' '}
                    · {tr.row} {result.row}
                  </>
                )}
                {result.first && (
                  <>
                    {' '}
                    · {tr.first} · {tr.page} {result.first.page} · {tr.row} {result.first.row}
                  </>
                )}
              </p>
            ) : (
              <>
                <p role="status">
                  {tr.entries} {result.rows} · {tr.events} {result.events} · {tr.skipped}{' '}
                  {result.skipped} · {tr.warnings} {result.warnings.length}
                </p>
                <details>
                  <summary>{tr.mapping}</summary>
                  <ol>
                    {result.pages.map(({ rows, firstLine, lastLine }, i) => (
                      <li key={i}>{rows ? tr.line + ' ' + firstLine + '–' + lastLine : tr.none}</li>
                    ))}
                  </ol>
                </details>
                {!!result.warnings.length && (
                  <details>
                    <summary>
                      {tr.warnings} ({result.warnings.length})
                    </summary>
                    <p>{tr.warn}</p>
                    <ul>
                      {result.warnings.map(({ page, row, line }, i) => (
                        <li key={i}>
                          {tr.page} {page} · {tr.row} {row} · {tr.line} {line}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                <p>{tr.caveat}</p>
                <label>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => setChecked(e.currentTarget.checked)}
                  />
                  {tr.confirm}
                </label>
                <button
                  type="button"
                  className="secondary"
                  disabled={!checked}
                  onClick={() => downloadFile(name, new Blob([result.csv], { type: 'text/csv' }))}
                >
                  {tr.download}
                </button>
                <ExchangeChecksums lang={lang} manifest={result.manifest} disabled={!checked} />
                <ReviewedCsv
                  name={name}
                  csv={result.csv}
                  importerId={result.importerId}
                  disabled={!checked}
                />
              </>
            ))}
        </section>
      )}
    </div>
  );
}

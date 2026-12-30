'use client';
import { useEffect, useRef, useState } from 'react';
import type { FillError, FillReview } from '@svdt/importers/coinbase-fills';
import type { Lang } from '../../lib/i18n';
import { downloadFile } from '../../lib/download-json';
import { ReviewedCsv } from './reviewed-csv';

const copy = {
  en: {
    title: 'Preview Coinbase Advanced fills (experimental)',
    intro:
      'Select saved List Fills JSON pages from one Coinbase portfolio. Only USD spot trades with size in the base asset are supported.',
    privacy:
      'Use original responses only. Never include credentials. These files stay in this browser. The CSV includes fill IDs. Keep your originals for review.',
    pages: 'JSON files (1–100, up to 4 MiB total)',
    check: 'Check fills locally',
    busy: 'Checking fills…',
    clear: 'Clear and close',
    errors: {
      size: 'Choose up to 100 files. Both the selected files and the resulting CSV must fit within 4 MiB.',
      page: 'Check the UTF-8 List Fills response for missing or repeated fields.',
      proof:
        'This page requires additional verification at Coinbase. Obtain the complete response there.',
      mixed: 'Use one user and one portfolio per batch.',
      fill: 'Check the fill IDs, UTC time, buy or sell side, spot pair and size units. Other layouts need separate review.',
      amount: 'Check price and base size. Both must be positive decimal strings.',
      fees: 'Check the commission against gross USD. Missing, negative, conflicting or additional charges need separate review.',
      conflict: 'Two fills disagree. Compare both source positions before trying again.',
      empty: 'No fills found in the selected pages.',
      failed: 'Could not check these files. Choose them again.',
    },
    at: (page: number, row?: number) => 'File ' + page + (row ? ' · fill ' + row : ''),
    first: 'First occurrence',
    summary: 'Unique fills',
    duplicates: 'Repeated fills',
    fileList: 'File coverage',
    added: 'New fills in this file',
    cursor: 'Continuation cursor present',
    warning:
      'The selected pages may be incomplete. This preview never follows cursors. The same trades may also appear in Coinbase transaction history CSVs.',
    totals: 'Totals by asset and side',
    gross: 'Gross USD',
    fee: 'Commission',
    buy: 'Buy',
    sell: 'Sell',
    math: 'Gross USD is base size × price before commission. Check all amounts against your records. The ledger records time to milliseconds.',
    review: 'Review fills',
    price: 'Unit price (USD)',
    copies: 'Also in',
    back: 'Previous fills',
    next: 'Next fills',
    acknowledge: 'I checked coverage, amounts and possible overlap with earlier imports.',
    fees: 'I verified every nonzero commission was charged separately in USD. Do not continue if the currency is uncertain.',
    download: 'Download fills as CSV',
    downloadFailed: 'Could not download this CSV. Try again.',
    account: 'Use the same account label for this portfolio each time you import.',
  },
  ja: {
    title: 'Coinbase Advancedの約定を確認（試験版）',
    intro:
      '同一のポートフォリオから保存したList FillsのJSONを選択してください。暗号資産の数量で表された米ドル建て現物取引のみが対象です。',
    privacy:
      '元の応答だけを使用し、認証情報を含めないでください。確認はブラウザ内で行います。CSVには約定IDが含まれます。元のファイルは照合用に保管してください。',
    pages: 'JSONファイル（1〜100件、合計4 MiBまで）',
    check: '端末内で約定を確認',
    busy: '約定を確認中…',
    clear: '消去して閉じる',
    errors: {
      size: 'ファイルは100件までです。選択したファイルの合計と出力するCSVはそれぞれ4 MiB以内にしてください。',
      page: 'UTF-8のList Fillsの応答と項目の不足・重複を確認してください。',
      proof: 'Coinbaseで追加の認証が必要です。認証後に完全な応答を取得してください。',
      mixed: '利用者とポートフォリオをそれぞれ1つに絞ってください。',
      fill: '約定ID、UTCの日時、売買区分、現物の通貨ペアと数量の単位を確認してください。ほかの形式は別途確認が必要です。',
      amount: '単価と暗号資産の数量は正の数を表す文字列で指定してください。',
      fees: '取引手数料と約定金額を確認してください。手数料の欠落、負の値、内訳の不一致や追加費用は別途確認が必要です。',
      conflict: '約定の内容が一致しません。両方の元データを照合してください。',
      empty: '選択したファイルに約定はありません。',
      failed: 'ファイルを確認できませんでした。もう一度選択してください。',
    },
    at: (page: number, row?: number) => 'ファイル' + page + (row ? '・約定' + row + '件目' : ''),
    first: '最初の出現箇所',
    summary: '重複を除く約定数',
    duplicates: '重複した約定数',
    fileList: 'ファイル別の件数',
    added: 'このファイルで初めて確認した約定数',
    cursor: '続きのカーソルあり',
    warning:
      '選択したファイルに全履歴が含まれていない場合があります。続きのページは自動取得しません。Coinbaseの取引履歴CSVとの重複にもご注意ください。',
    totals: '銘柄・売買別の合計',
    gross: '手数料を除く金額（USD）',
    fee: '取引手数料',
    buy: '買い',
    sell: '売り',
    math: '約定金額は暗号資産の数量と単価の積です。手数料は別に記録します。明細と照合してください。台帳の時刻はミリ秒単位です。',
    review: '約定の明細',
    price: '単価（USD）',
    copies: '重複箇所',
    back: '前の約定',
    next: '次の約定',
    acknowledge: '履歴の範囲、金額、取込済みの取引との重複を確認しました。',
    fees: '0以外のすべての手数料が別途米ドルで請求されたことを確認しました。通貨が不明な場合は進めないでください。',
    download: '約定のCSVをダウンロード',
    downloadFailed: 'CSVを保存できませんでした。もう一度お試しください。',
    account: '同じポートフォリオには毎回同じ口座名を使用してください。',
  },
};

const filename = 'svdt-coinbase-advanced.csv';
const pageSize = 10;

function Review({ result, lang }: { result: FillReview; lang: Lang }) {
  const tr = copy[lang];
  const [start, setStart] = useState(0);
  const [confirmed, setConfirmed] = useState(false);
  const [dollars, setDollars] = useState(false);
  const [failed, setFailed] = useState(false);
  const disabled = !confirmed || (result.hasCommission && !dollars);
  const end = Math.min(start + pageSize, result.rows.length);
  const side = (s: 'BUY' | 'SELL') => (s === 'BUY' ? tr.buy : tr.sell);
  return (
    <>
      <p role="status">
        <strong>
          {tr.summary} · {result.rows.length}
        </strong>
        <br />
        {tr.duplicates} · {result.repeats}
      </p>
      <details>
        <summary>
          {tr.fileList} · {result.pages.length}
        </summary>
        <ol>
          {result.pages.map((file, i) => (
            <li key={i}>
              {tr.added} · {file.rows - file.repeats}
              <br />
              {tr.duplicates} · {file.repeats}
              {file.cursor && (
                <>
                  <br />
                  {tr.cursor}
                </>
              )}
            </li>
          ))}
        </ol>
      </details>
      <p className="notice warn">{tr.warning}</p>
      <h4>{tr.totals}</h4>
      <p className="small">{tr.math}</p>
      <ul className="fill-totals">
        {result.totals.map((g) => (
          <li key={g.asset + g.side}>
            <strong>
              {side(g.side)} · {g.asset} ({g.count})
            </strong>
            <dl>
              <div>
                <dt>{g.asset}</dt>
                <dd>{g.quantity}</dd>
              </div>
              <div>
                <dt>{tr.gross}</dt>
                <dd>{g.gross}</dd>
              </div>
              <div>
                <dt>{tr.fee}</dt>
                <dd>{g.commission}</dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
      <details>
        <summary>{tr.review}</summary>
        <p role="status">
          {start + 1}–{end} / {result.rows.length}
        </p>
        <ol key={start} start={start + 1}>
          {result.rows.slice(start, end).map((row) => (
            <li key={row.position.page + ':' + row.position.row}>
              <strong>{tr.at(row.position.page, row.position.row)}</strong>
              <br />
              <time dateTime={row.time}>{row.time}</time>
              <br />
              {side(row.side)} · {row.quantity} {row.asset}
              <br />
              {tr.price} · {row.price}
              <br />
              {tr.gross} · {row.gross}
              <br />
              {tr.fee} · {row.commission}
              {!!row.repeats.length && (
                <details>
                  <summary>
                    {tr.copies} ({row.repeats.length})
                  </summary>
                  <ul>
                    {row.repeats.map((p) => (
                      <li key={p.page + ':' + p.row}>{tr.at(p.page, p.row)}</li>
                    ))}
                  </ul>
                </details>
              )}
            </li>
          ))}
        </ol>
        {result.rows.length > pageSize && (
          <>
            <button
              type="button"
              className="secondary"
              disabled={!start}
              onClick={() => setStart(start - pageSize)}
            >
              {tr.back}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={end === result.rows.length}
              onClick={() => setStart(end)}
            >
              {tr.next}
            </button>
          </>
        )}
      </details>
      <label className="confirm">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(e) => setConfirmed(e.target.checked)}
        />{' '}
        {tr.acknowledge}
      </label>
      {result.hasCommission && (
        <label className="confirm">
          <input type="checkbox" checked={dollars} onChange={(e) => setDollars(e.target.checked)} />{' '}
          {tr.fees}
        </label>
      )}
      <p className="small">{tr.account}</p>
      <button
        type="button"
        disabled={disabled}
        className="secondary receipt-download"
        onClick={() => {
          try {
            downloadFile(filename, new Blob([result.csv], { type: 'text/csv;charset=utf-8' }));
            setFailed(false);
          } catch {
            setFailed(true);
          }
        }}
      >
        {tr.download}
      </button>
      {failed && <p role="alert">{tr.downloadFailed}</p>}
      <ReviewedCsv name={filename} csv={result.csv} disabled={disabled} />
    </>
  );
}

export function CoinbasePreview({ lang }: { lang: Lang }) {
  const tr = copy[lang];
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<FillReview | FillError>();
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  const worker = useRef<Worker | null>(null);
  function reset() {
    worker.current?.terminate();
    worker.current = null;
    setBusy(false);
    setResult(undefined);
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
  function preview() {
    reset();
    const selected = Array.from(files.current?.files ?? []);
    if (!selected.length || selected.length > 100) {
      setResult({ error: 'size' });
      return;
    }
    try {
      const task = new Worker(new URL('./coinbase.worker.ts', import.meta.url), { type: 'module' });
      worker.current = task;
      setBusy(true);
      function finish(value: FillReview | FillError) {
        if (worker.current !== task) return;
        reset();
        setResult(value);
      }
      task.onmessage = ({ data }: MessageEvent<FillReview | FillError>) => finish(data);
      task.onerror = task.onmessageerror = () => finish({ error: 'failed' });
      task.postMessage(selected);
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
        <section aria-label={tr.title} className="card column-mapper coinbase-preview">
          <h3>{tr.title}</h3>
          <p>{tr.intro}</p>
          <p className="small">{tr.privacy}</p>
          <label>
            {tr.pages}
            <input
              type="file"
              accept=".json,application/json"
              multiple
              ref={files}
              onChange={(e) => {
                reset();
                setReady(Boolean(e.currentTarget.files?.length));
              }}
            />
          </label>
          <button type="button" disabled={busy || !ready} onClick={preview}>
            {busy ? tr.busy : tr.check}
          </button>
          <button type="button" className="secondary" onClick={close}>
            {tr.clear}
          </button>
          {result &&
            ('error' in result ? (
              <p role="alert" className="notice error">
                {result.page && (
                  <>
                    <strong>{tr.at(result.page, result.row)}</strong>
                    <br />
                  </>
                )}
                {tr.errors[result.error]}
                {result.first && (
                  <>
                    <br />
                    {tr.first} · {tr.at(result.first.page, result.first.row)}
                  </>
                )}
              </p>
            ) : (
              <Review result={result} lang={lang} />
            ))}
        </section>
      )}
    </div>
  );
}

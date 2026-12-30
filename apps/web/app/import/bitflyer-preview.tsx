'use client';
import { useEffect, useRef, useState } from 'react';
import {
  spotAssets,
  type ExecutionProblem,
  type ExecutionReview,
} from '@svdt/importers/bitflyer-executions';
import type { Lang } from '../../lib/i18n';
import { downloadFile } from '../../lib/download-json';
import type { ExchangeManifest } from '../../lib/exchange-manifest';
import { ExchangeChecksums } from './exchange-checksums';
import { ReviewedCsv } from './reviewed-csv';

const copy = {
  en: {
    title: 'Preview bitFlyer spot executions (experimental)',
    help: 'Choose saved private GET /v1/me/getexecutions replies for one account and one JPY spot pair. Use the original request and statement to check the pair and time zone. The replies may omit both.',
    private:
      'Select 1–100 UTF-8 JSON files up to 4 MiB combined. These pages stay on this device. Never include API keys, headers or signatures. No CFDs, margin trades or rebates.',
    files: 'Saved execution pages',
    asset: 'Spot pair in the original request',
    zone: 'Execution time zone',
    pick: 'Select',
    check: 'Check executions locally',
    busy: 'Checking…',
    clear: 'Clear bitFlyer preview',
    errors: {
      files: 'Select 1–100 files within the limit.',
      page: 'Check the JSON and number precision. Signed amounts and duplicate keys are unsupported.',
      record:
        'Expected one private spot execution with both order references. Check the original reply.',
      amount:
        'Check price, size and commission. Only nonnegative fees in the base asset are supported.',
      date: 'Check the execution date and selected time zone.',
      duplicate: 'Execution ID repeated. Check for overlapping pages.',
      empty: 'No executions found.',
      failed: 'Could not check these pages.',
      selection: 'Select a supported pair and time zone.',
    },
    page: 'Page',
    row: 'Row',
    first: 'First seen',
    line: 'CSV line',
    BUY: 'Buy',
    SELL: 'Sell',
    fee: 'Fee',
    gross: 'Gross JPY',
    quantity: 'Quantity',
    entries: 'Executions',
    details: 'Check each execution and its source',
    previous: 'Previous',
    next: 'Next',
    fractional: 'Executions with fractional yen',
    caveat:
      'Gross JPY is price × size with no rounding. Compare every amount with the statement. If settlement, fees or times differ, use a corrected source. This preview cannot verify completeness. Avoid importing the same trades from a trade-history CSV.',
    confirm:
      'I verified the account, spot pair, time zone and settlement amounts. All nonzero commissions are charges in the base asset.',
    download: 'Download bitFlyer CSV',
  },
  ja: {
    title: 'bitFlyerの現物約定を確認（試験版）',
    help: '同じ口座・同じ円建て現物ペアの GET /v1/me/getexecutions の応答を選択してください。応答に通貨ペアや時間帯が記載されていない場合があります。元のリクエストと明細で確認してください。',
    private:
      'UTF-8のJSONファイルを1～100件、合計4 MiBまで選べます。元のページは端末内で処理します。APIキー、ヘッダー、署名は含めないでください。CFD、信用取引、手数料の還元には対応していません。',
    files: '保存した約定ページ',
    asset: '元のリクエストの現物ペア',
    zone: '約定日時の時間帯',
    pick: '選択してください',
    check: '約定を端末内で確認',
    busy: '確認中…',
    clear: 'bitFlyerの確認を終了',
    errors: {
      files: '上限内で1～100件のファイルを選んでください。',
      page: 'JSONと数値の精度を確認してください。負の数やキーの重複には対応していません。',
      record: '注文IDと受付IDを含む現物約定の応答を確認してください。',
      amount:
        '価格、数量、手数料を確認してください。手数料は基軸通貨建ての0以上の値のみ対応しています。',
      date: '約定日時と時間帯を確認してください。',
      duplicate: '約定IDが重複しています。ページの重なりを確認してください。',
      empty: '約定が見つかりません。',
      failed: '確認できませんでした。',
      selection: '現物ペアと時間帯を選んでください。',
    },
    page: 'ページ',
    row: '行',
    first: '初出',
    line: 'CSV行',
    BUY: '買い',
    SELL: '売り',
    fee: '手数料',
    gross: '取引額（円）',
    quantity: '数量',
    entries: '約定件数',
    details: '約定と元の位置を確認',
    previous: '前へ',
    next: '次へ',
    fractional: '1円未満の端数がある約定件数',
    caveat:
      '取引額は価格と数量の積で、端数処理はしていません。各約定を明細と照合し、決済額、手数料、日時が異なる場合は正しい資料を使ってください。履歴の完全性は保証されません。取引履歴CSVと重複して取り込まないでください。',
    confirm:
      '口座、現物ペア、時間帯、決済額を確認しました。手数料がある場合はすべて基軸通貨で支払っています。',
    download: 'bitFlyerのCSVを保存',
  },
};
type Outcome = (ExecutionReview & { manifest: ExchangeManifest | null }) | ExecutionProblem;
const name = 'bitflyer-executions.csv';

export function BitflyerPreview({ lang }: { lang: Lang }) {
  const tr = copy[lang];
  const [asset, setAsset] = useState('');
  const [zone, setZone] = useState('');
  const [start, setStart] = useState(0);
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
    setStart(0);
    setChecked(false);
    setBusy(false);
  }
  function close() {
    reset();
    setReady(false);
    setAsset('');
    setZone('');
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
      const task = new Worker(new URL('./bitflyer.worker.ts', import.meta.url), { type: 'module' });
      worker.current = task;
      setBusy(true);
      const finish = (value: Outcome) => {
        if (worker.current !== task) return;
        reset();
        setResult(value);
      };
      task.onerror = task.onmessageerror = () => finish({ error: 'failed' });
      task.onmessage = ({ data }: MessageEvent<Outcome>) => finish(data);
      task.postMessage({ files: Array.from(files.current?.files ?? []), asset, zone });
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
            {tr.asset}
            <select
              value={asset}
              onChange={(e) => {
                reset();
                setAsset(e.currentTarget.value);
              }}
            >
              <option value="">{tr.pick}</option>
              {spotAssets.map((code) => (
                <option key={code} value={code}>
                  {code}/JPY
                </option>
              ))}
            </select>
          </label>
          <label>
            {tr.zone}
            <select
              value={zone}
              onChange={(e) => {
                reset();
                setZone(e.currentTarget.value);
              }}
            >
              <option value="">{tr.pick}</option>
              <option value="Z">UTC</option>
              <option value="+09:00">JST (UTC+09:00)</option>
            </select>
          </label>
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
          <button type="button" disabled={!ready || busy || !asset || !zone} onClick={check}>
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
                  {tr.entries} {result.rows.length} · {asset}/JPY · {zone === 'Z' ? 'UTC' : 'JST'}
                </p>
                {result.totals.map((total) => (
                  <p key={total.side}>
                    <strong>
                      {tr[total.side]} ({total.count})
                    </strong>
                    <br />
                    {tr.quantity} {total.size} {asset} · {tr.gross} {total.gross} · {tr.fee}{' '}
                    {total.commission} {asset}
                  </p>
                ))}
                {result.fractions > 0 && (
                  <p className="notice">
                    {tr.fractional} {result.fractions}
                  </p>
                )}
                <details>
                  <summary>{tr.details}</summary>
                  <ol start={start + 1}>
                    {result.rows.slice(start, start + 10).map((item, i) => (
                      <li key={start + i}>
                        {tr.line} {start + i + 2} · {tr.page} {item.page} · {tr.row} {item.row}
                        <br />
                        {item.time} · {tr[item.side]} {item.size} {asset} · {tr.gross} {item.gross}{' '}
                        · {tr.fee} {item.commission} {asset}
                      </li>
                    ))}
                  </ol>
                  {result.rows.length > 10 && (
                    <div className="row">
                      <button type="button" disabled={!start} onClick={() => setStart(start - 10)}>
                        {tr.previous}
                      </button>
                      <span role="status">
                        {start + 1}–{Math.min(start + 10, result.rows.length)} /{' '}
                        {result.rows.length}
                      </span>
                      <button
                        type="button"
                        disabled={start + 10 >= result.rows.length}
                        onClick={() => setStart(start + 10)}
                      >
                        {tr.next}
                      </button>
                    </div>
                  )}
                </details>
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
                <ReviewedCsv name={name} csv={result.csv} disabled={!checked} />
              </>
            ))}
        </section>
      )}
    </div>
  );
}

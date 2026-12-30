'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  spotAssets,
  type ExecutionProblem,
  type ExecutionReview,
} from '@svdt/importers/bitflyer-executions';
import { allExecutions, matchingExecutionLines } from '../../lib/bitflyer-review';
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
    all: 'All',
    source: 'Source page',
    side: 'Trade side',
    withFraction: 'Fractional yen',
    whole: 'Whole yen',
    charged: 'Nonzero fee',
    zero: 'No fee',
    matches: 'Matching executions',
    none: 'No matching executions.',
    reset: 'Reset execution filters',
    scope:
      'Filters only change this list. Totals, checksums and the CSV always cover all executions.',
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
    all: 'すべて',
    source: '元のページ',
    side: '売買区分',
    withFraction: '1円未満の端数あり',
    whole: '端数なし',
    charged: '手数料あり',
    zero: '手数料なし',
    matches: '該当する約定',
    none: '該当する約定はありません。',
    reset: '約定の絞り込みをリセット',
    scope:
      '絞り込みはこの一覧にのみ適用されます。合計、チェックサム、CSVは常にすべての約定が対象です。',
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
                <ExecutionDetails lang={lang} rows={result.rows} asset={asset} />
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

function ExecutionDetails({
  lang,
  rows,
  asset,
}: {
  lang: Lang;
  rows: ExecutionReview['rows'];
  asset: string;
}) {
  const tr = copy[lang];
  const [filters, setFilters] = useState(allExecutions);
  const [start, setStart] = useState(0);
  const pages = useMemo(
    () => Array.from(new Set(rows.map((row) => row.page))).sort((a, b) => a - b),
    [rows],
  );
  const lines = useMemo(() => matchingExecutionLines(rows, filters), [rows, filters]);
  const update = (next: typeof allExecutions) => {
    setFilters(next);
    setStart(0);
  };
  const choices = [
    ['page', tr.source, pages.map((n) => [String(n), tr.page + ' ' + n])],
    [
      'side',
      tr.side,
      [
        ['BUY', tr.BUY],
        ['SELL', tr.SELL],
      ],
    ],
    [
      'yen',
      tr.gross,
      [
        ['fraction', tr.withFraction],
        ['whole', tr.whole],
      ],
    ],
    [
      'fee',
      tr.fee,
      [
        ['charged', tr.charged],
        ['zero', tr.zero],
      ],
    ],
  ] as const;
  return (
    <details>
      <summary>{tr.details}</summary>
      <p className="small">{tr.scope}</p>
      {choices.map(([key, label, options]) => (
        <label key={key}>
          {label}
          <select
            value={filters[key]}
            onChange={(e) => update({ ...filters, [key]: e.currentTarget.value })}
          >
            <option value="">{tr.all}</option>
            {options.map(([value, title]) => (
              <option key={value} value={value}>
                {title}
              </option>
            ))}
          </select>
        </label>
      ))}
      <button type="button" className="secondary" onClick={() => update(allExecutions)}>
        {tr.reset}
      </button>
      <p role="status">
        {lines.length
          ? `${tr.matches} ${start + 1}–${Math.min(start + 10, lines.length)} / ${lines.length}`
          : tr.none}
      </p>
      <ol start={start + 1}>
        {lines.slice(start, start + 10).map((line) => {
          const item = rows[line - 2]!;
          return (
            <li key={line}>
              {tr.line} {line} · {tr.page} {item.page} · {tr.row} {item.row}
              <br />
              {item.time} · {tr[item.side]} {item.size} {asset} · {tr.gross} {item.gross} · {tr.fee}{' '}
              {item.commission} {asset}
            </li>
          );
        })}
      </ol>
      {lines.length > 10 && (
        <div className="row">
          <button type="button" disabled={!start} onClick={() => setStart(start - 10)}>
            {tr.previous}
          </button>
          <button
            type="button"
            disabled={start + 10 >= lines.length}
            onClick={() => setStart(start + 10)}
          >
            {tr.next}
          </button>
        </div>
      )}
    </details>
  );
}

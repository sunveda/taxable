'use client';
import { findExecutions } from '../../lib/robinhood-search';
import { ReviewedCsv } from './reviewed-csv';

import { useEffect, useRef, useState } from 'react';
import type { RobinhoodReport, RobinhoodError } from '@svdt/importers/robinhood';
import { downloadFile } from '../../lib/download-json';
import type { Lang } from '../../lib/i18n';
import { ExchangeChecksums } from './exchange-checksums';
import type { ExchangeManifest } from '../../lib/exchange-manifest';

const copy = {
  en: {
    title: 'Preview Robinhood Crypto orders (experimental)',
    help: 'Choose saved Get Crypto Orders JSON pages for one account. USD pairs only. This checks executed trades, including fills from canceled orders. Transfers and rewards are outside this preview.',
    private:
      'Files stay on this device. Never select credentials. Tested with synthetic orders only.',
    files: 'Saved order pages (up to 100 files, 4 MiB total)',
    clear: 'Clear and close',
    busy: 'Checking saved orders…',
    preview: 'Check orders locally',
    orders: 'Distinct orders',
    trades: 'Executions',
    duplicates: 'Repeated orders removed',
    empty: 'Unfilled orders excluded',
    partial: 'Canceled orders with fills included',
    pages: 'Review selected files',
    pageHelp:
      'Files and orders are numbered from 1 in selection and export order. Only the first copy contributes executions or unfilled orders. These counts cannot verify that every page is present.',
    file: (n: number) => 'File ' + n,
    received: 'Orders in file',
    added: 'Executions added',
    none: 'No orders on this page',
    onlyRepeats: 'All orders repeated',
    overlap: (row: number, page: number, first: number) =>
      'Order ' + row + ' repeats file ' + page + ', order ' + first + '.',
    changes: {
      asset: 'asset',
      side: 'buy or sell',
      state: 'order status',
      count: 'execution count',
      time: 'time',
      price: 'effective price',
      quantity: 'quantity',
    },
    changed: 'Order differences',
    firstMismatch: (n: number) => 'First different execution in sorted order · ' + n,
    original: 'First copy',
    other: 'Conflicting copy',
    absent: 'No execution at this position',
    conflictAt: (page: number, row: number) => 'Compare with file ' + page + ', order ' + row + '.',
    nextRepeats: 'Next repeats',
    previousRepeats: 'Previous repeats',
    linked:
      'A page refers to other pages. This tool never follows those links. Check that you included all pages you need.',
    totals: 'Totals by asset and side',
    all: 'All executions',
    find: 'Find an order ID or CSV execution ID',
    canceledOnly: 'Only executions from canceled orders',
    lookupHint:
      'Search across all selected files. Totals, downloads and imports include every execution.',
    noMatch: 'No matching executions. Check the ID and canceled order filter.',
    matches: (found: number, total: number) => found + ' of ' + total + ' executions match',
    fillId: 'CSV execution ID',
    canceledFill: 'Filled before cancellation',
    nextGroup: 'Next groups',
    previousGroup: 'Previous groups',
    sourceFill: (file: number, order: number, execution: number) =>
      'File ' + file + ' · order ' + order + ' · execution ' + execution,
    repeatedFills: 'Other copies of this execution',
    detail: 'Execution detail in UTC',
    unit: 'Unit price',
    total: 'Total',
    next: 'Next executions',
    previous: 'Previous executions',
    buy: 'Buy',
    sell: 'Sell',
    cost: 'USD amount equals executed quantity × effective price. Check the totals against your records. The CSV includes order IDs and omits account numbers. The ledger uses millisecond precision.',
    confirmed: 'I checked the selected pages, quantities and USD amounts against my records.',
    download: 'Download trades as CSV',
    guide: 'To import, select this CSV above and use the same account label for future imports.',
    mismatch: ({ count, sum }: NonNullable<RobinhoodError['mismatch']>) =>
      'Executions checked · ' +
      count +
      '. The sum of their quantities is ' +
      (sum === 'below' ? 'below' : 'above') +
      ' the reported filled quantity. Check the original order.',
    at: (page: number, row?: number) => 'File ' + page + (row ? ' · order ' + row : '') + ' — ',
    errors: {
      size: 'Select 1–100 files totaling up to 4 MiB. Split large batches if the resulting CSV exceeds 4 MiB.',
      page: 'Select UTF-8 JSON pages from Get Crypto Orders.',
      order: 'Check the order ID, account, USD pair, side, execution timestamps and fields.',
      state: 'Use final orders. Open, pending or inconsistent orders cannot be converted.',
      charges: 'Fees or withholding are present. Review this order separately before importing.',
      mixed: 'These orders belong to different accounts. Use one account per batch.',
      amount:
        'Check the price and quantities. Positive decimal fills must sum to the reported filled quantity.',
      precision:
        'This browser cannot read numeric amounts exactly. Try a browser that preserves JSON number text.',
      conflict: 'Two copies of an order disagree. Check which export is current.',
      empty: 'No executions were found. No CSV was created.',
      failed: 'The local check failed. Select the files again.',
    },
  },
  ja: {
    title: 'Robinhood Cryptoの注文を確認（試験版）',
    help: '1つの口座の「Get Crypto Orders」の応答を保存したJSONファイルを選択してください。米ドル建ての約定が対象です。取消前の一部約定も含めます。送受金や報酬は対象外です。',
    private:
      'ファイルはこの端末内で処理します。認証情報を選択しないでください。サンプルデータのみで動作確認しています。',
    files: '保存した注文ページ（100ファイル、合計4 MiBまで）',
    clear: '消去して閉じる',
    busy: '注文を確認中…',
    preview: 'この端末で注文を確認',
    orders: '重複を除いた注文数',
    trades: '約定数',
    duplicates: '除外した重複注文',
    empty: '除外した未約定の注文',
    partial: '一部約定を含む取消注文',
    pages: '選択したファイルを確認',
    pageHelp:
      'ファイルは選択順、注文はファイル内の順に1から数えます。約定数と未約定の注文数は初出のファイルにのみ計上します。すべてのページが揃っているかは確認できません。',
    file: (n: number) => 'ファイル' + n,
    received: 'ファイル内の注文数',
    added: '追加した約定数',
    none: '注文のないページ',
    onlyRepeats: 'すべての注文が重複',
    overlap: (row: number, page: number, first: number) =>
      '注文' + row + 'はファイル' + page + 'の注文' + first + 'と重複しています。',
    changes: {
      asset: '銘柄',
      side: '売買区分',
      state: '注文状況',
      count: '約定件数',
      time: '約定日時',
      price: '約定単価',
      quantity: '数量',
    },
    changed: '注文の相違点',
    firstMismatch: (n: number) => '並べ替え後に最初に異なる約定 ・ ' + n + '件目',
    original: '最初の注文',
    other: '内容が異なる注文',
    absent: 'この位置に約定なし',
    conflictAt: (page: number, row: number) =>
      'ファイル' + page + 'の注文' + row + 'と照合してください。',
    nextRepeats: '次の重複',
    previousRepeats: '前の重複',
    linked:
      '別のページへのリンクがあります。自動取得は行いません。必要なページがすべて含まれているか確認してください。',
    totals: '銘柄別・売買別の合計',
    all: 'すべての約定',
    find: '注文IDまたはCSVの約定IDで検索',
    canceledOnly: '取り消した注文の約定のみ表示',
    lookupHint:
      '選択したすべてのファイルを検索します。集計・ダウンロード・取り込みにはすべての約定が含まれます。',
    noMatch: '該当する約定がありません。IDと注文取消の絞り込み条件を確認してください。',
    matches: (found: number, total: number) => total + '件中' + found + '件の約定が一致',
    fillId: 'CSVの約定ID',
    canceledFill: '注文取消前の約定',
    nextGroup: '次の集計',
    previousGroup: '前の集計',
    sourceFill: (file: number, order: number, execution: number) =>
      'ファイル' + file + ' ・ 注文' + order + ' ・ 約定' + execution,
    repeatedFills: '同じ約定の重複箇所',
    detail: '約定明細（UTC）',
    unit: '約定単価',
    total: '合計',
    next: '次の約定',
    previous: '前の約定',
    buy: '買い',
    sell: '売り',
    cost: '米ドル金額は約定数量と約定単価の積です。取引記録と照合してください。CSVには注文IDを含め、口座番号を除外します。台帳では時刻をミリ秒単位で記録します。',
    confirmed: '選択したページ、数量、米ドル金額を取引記録と照合しました。',
    download: '約定をCSVで保存',
    guide: '取り込むには、上でこのCSVを選択してください。次回も同じ口座名を使ってください。',
    mismatch: ({ count, sum }: NonNullable<RobinhoodError['mismatch']>) =>
      '確認した約定は' +
      count +
      '件です。約定数量の合計が注文の約定済み数量を' +
      (sum === 'below' ? '下回っています。' : '上回っています。') +
      '元の注文を確認してください。',
    at: (page: number, row?: number) => 'ファイル' + page + (row ? ' ・ 注文' + row : '') + ' — ',
    errors: {
      size: '1～100ファイル、合計4 MiB以内で選択してください。変換後のCSVが4 MiBを超える場合は分割してください。',
      page: '「Get Crypto Orders」の応答を保存したUTF-8のJSONを選択してください。',
      order: '注文ID、口座、米ドル建ての通貨ペア、売買区分、約定日時と各項目を確認してください。',
      state: '処理が完了した注文を使ってください。処理中や状態に矛盾のある注文は変換できません。',
      charges: '手数料または源泉徴収があります。取り込み前にこの注文を別途確認してください。',
      mixed: '複数の口座の注文が含まれています。口座ごとに確認してください。',
      amount:
        '約定単価と数量を確認してください。各約定数量は正の数とし、合計が注文の約定済み数量と一致する必要があります。',
      precision:
        'このブラウザでは数値を正確に読み取れません。JSONの数値表記を保持できるブラウザをお試しください。',
      conflict: '同じ注文IDの内容が異なります。最新の取引記録を確認してください。',
      empty: '約定が見つからないため、CSVを作成できませんでした。',
      failed: '端末内での確認に失敗しました。ファイルを選び直してください。',
    },
  },
};
type Outcome =
  | (RobinhoodReport & { manifest: ExchangeManifest | null })
  | RobinhoodError
  | { error: 'failed'; page?: never; row?: never };

export function RobinhoodPreview({ lang }: { lang: Lang }) {
  const tr = copy[lang];
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [result, setResult] = useState<Outcome>();
  const [busy, setBusy] = useState(false);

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
  function preview() {
    const selected = Array.from(files.current?.files ?? []);
    reset();
    setBusy(true);
    let task: Worker;
    try {
      task = new Worker(new URL('./robinhood.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      setBusy(false);
      setResult({ error: 'failed' });
      return;
    }
    worker.current = task;
    const finish = (value: Outcome) => {
      if (worker.current !== task) return;
      reset();
      setResult(value);
    };
    task.onerror = task.onmessageerror = () => finish({ error: 'failed' });
    task.onmessage = ({ data }: MessageEvent<Outcome>) => finish(data);
    try {
      task.postMessage(selected);
    } catch {
      finish({ error: 'failed' });
    }
  }
  return (
    <div className="import-guide">
      {!open ? (
        <button className="secondary" type="button" onClick={() => setOpen(true)}>
          {tr.title}
        </button>
      ) : (
        <section className="card column-mapper robinhood-preview" aria-label={tr.title}>
          <h3>{tr.title}</h3>
          <p>{tr.help}</p>
          <p className="small">{tr.private}</p>
          <label>
            {tr.files}
            <input
              type="file"
              ref={files}
              accept=".json,application/json"
              multiple
              onChange={(e) => {
                reset();
                setReady(Boolean(e.currentTarget.files?.length));
              }}
            />
          </label>
          <button type="button" onClick={preview} disabled={!ready || busy}>
            {busy ? tr.busy : tr.preview}
          </button>
          <button type="button" className="secondary" onClick={close}>
            {tr.clear}
          </button>
          {result &&
            ('error' in result ? (
              <p role="alert" className="notice error">
                {result.page && tr.at(result.page, result.row)}
                {result.error === 'amount' && result.mismatch
                  ? tr.mismatch(result.mismatch)
                  : tr.errors[result.error]}
                {result.error === 'conflict' && result.first && (
                  <>
                    <span> {tr.conflictAt(result.first.page, result.first.row)}</span>
                    {result.difference && result.page && result.row && (
                      <ConflictDetail
                        lang={lang}
                        difference={result.difference}
                        first={result.first}
                        other={{ page: result.page, row: result.row }}
                      />
                    )}
                  </>
                )}
              </p>
            ) : (
              <>
                <p role="status">
                  <strong>
                    {tr.orders} · {result.orders} / {tr.trades} · {result.rows.length}
                  </strong>
                </p>
                <ul>
                  <li>
                    {tr.duplicates} · {result.duplicates}
                  </li>
                  <li>
                    {tr.empty} · {result.unfilled}
                  </li>
                  <li>
                    {tr.partial} · {result.canceledWithFills}
                  </li>
                </ul>
                {result.paginated && <p className="notice warn">{tr.linked}</p>}
                <details className="order-pages">
                  <summary>
                    {tr.pages} · {result.pages.length}
                  </summary>
                  <p className="small">{tr.pageHelp}</p>
                  {result.pages.map((page) => (
                    <OrderPage key={page.page} page={page} lang={lang} />
                  ))}
                </details>
                <p>{tr.cost}</p>
                <ExecutionTotals report={result} lang={lang} />
                <label className="confirm">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => setChecked(e.currentTarget.checked)}
                  />{' '}
                  {tr.confirmed}
                </label>
                <button
                  type="button"
                  disabled={!checked}
                  onClick={() =>
                    downloadFile(
                      'robinhood-crypto-trades.csv',
                      new Blob([result.csv], { type: 'text/csv;charset=utf-8' }),
                    )
                  }
                >
                  {tr.download}
                </button>
                <ExchangeChecksums lang={lang} manifest={result.manifest} disabled={!checked} />
                <ReviewedCsv
                  name="robinhood-crypto-trades.csv"
                  csv={result.csv}
                  disabled={!checked}
                />
                <p className="small">{tr.guide}</p>
              </>
            ))}
        </section>
      )}
    </div>
  );
}

function ConflictDetail({
  lang,
  difference,
  first,
  other,
}: {
  lang: Lang;
  difference: NonNullable<RobinhoodError['difference']>;
  first: NonNullable<RobinhoodError['first']>;
  other: NonNullable<RobinhoodError['first']>;
}) {
  const tr = copy[lang];
  const { fields, fill } = difference;
  const separator = lang === 'ja' ? '、' : ', ';
  return (
    <>
      {fields.length > 0 && (
        <>
          <br />
          {tr.changed} · {fields.map((key) => tr.changes[key]).join(separator)}
        </>
      )}
      {fill && (
        <>
          <br />
          {tr.firstMismatch(fill.sequence)}
          {fill.fields.length > 0 &&
            ' · ' + fill.fields.map((key) => tr.changes[key]).join(separator)}
          <br />
          {tr.original} ·{' '}
          {fill.first === null ? tr.absent : tr.sourceFill(first.page, first.row, fill.first)}
          <br />
          {tr.other} ·{' '}
          {fill.other === null ? tr.absent : tr.sourceFill(other.page, other.row, fill.other)}
        </>
      )}
    </>
  );
}

function ExecutionTotals({ report, lang }: { report: RobinhoodReport; lang: Lang }) {
  const tr = copy[lang];
  const [start, setStart] = useState(0);
  const limit = 10;
  const groups = report.groups;
  return (
    <section className="execution-groups" aria-label={tr.totals}>
      <ExecutionLookup origins={report.origins} lang={lang} rows={report.rows} />
      <h4>{tr.totals}</h4>
      {groups.length > limit && (
        <div>
          <p role="status">
            {start + 1}–{Math.min(start + limit, groups.length)} / {groups.length}
          </p>
          <button
            type="button"
            className="secondary"
            disabled={!start}
            onClick={() => setStart(start - limit)}
          >
            {tr.previousGroup}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={start + limit >= groups.length}
            onClick={() => setStart(start + limit)}
          >
            {tr.nextGroup}
          </button>
        </div>
      )}
      {groups.slice(start, start + limit).map((g) => (
        <section key={g.asset + g.side} aria-label={g.asset + ' · ' + tr[g.side]}>
          <strong>
            {g.asset} · {tr[g.side]}
          </strong>
          <div>
            {g.quantity} {g.asset} · {g.usd} USD
          </div>
          <div className="small">
            {tr.orders} · {g.orders}
            {g.canceledWithFills > 0 && (
              <>
                {' '}
                / {tr.partial} · {g.canceledWithFills}
              </>
            )}
          </div>
          <Executions origins={report.origins} lang={lang} rows={g.rows} />
        </section>
      ))}
      {groups.length > 1 && (
        <section>
          <strong>{tr.all}</strong>
          <Executions origins={report.origins} lang={lang} rows={report.rows} />
        </section>
      )}
    </section>
  );
}

type ExecutionProps = {
  origins: RobinhoodReport['origins'];
  lang: Lang;
  rows: RobinhoodReport['rows'];
};
function ExecutionLookup({ lang, rows, origins }: ExecutionProps) {
  const tr = copy[lang];
  const [query, setQuery] = useState('');
  const [canceled, setCanceled] = useState(false);
  const active = canceled || !!query.trim();
  const matches = active ? findExecutions(rows, query, canceled) : [];
  return (
    <section aria-label={tr.find}>
      <label>
        {tr.find}
        <input
          type="search"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <label className="confirm">
        <input type="checkbox" checked={canceled} onChange={(e) => setCanceled(e.target.checked)} />{' '}
        {tr.canceledOnly}
      </label>
      <p className="small">{tr.lookupHint}</p>
      <div role="status">
        {active && (matches.length ? tr.matches(matches.length, rows.length) : tr.noMatch)}
      </div>
      {matches.length > 0 && (
        <ExecutionList
          origins={origins}
          key={JSON.stringify([query, canceled])}
          lang={lang}
          rows={matches}
        />
      )}
    </section>
  );
}
function Executions({ lang, rows, origins }: ExecutionProps) {
  const tr = copy[lang];
  return (
    <details>
      <summary>
        {tr.detail} · {rows.length}
      </summary>
      <ExecutionList origins={origins} lang={lang} rows={rows} />
    </details>
  );
}
function ExecutionList({ lang, rows, origins }: ExecutionProps) {
  const tr = copy[lang];
  const [offset, setOffset] = useState(0);
  const limit = 25;
  return (
    <>
      {rows.length > limit && (
        <>
          <p role="status">
            {offset + 1}–{Math.min(offset + limit, rows.length)} / {rows.length}
          </p>
          <button
            type="button"
            className="secondary"
            disabled={!offset}
            onClick={() => setOffset(offset - limit)}
          >
            {tr.previous}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={offset + limit >= rows.length}
            onClick={() => setOffset(offset + limit)}
          >
            {tr.next}
          </button>
        </>
      )}
      <ol start={offset + 1} key={offset}>
        {rows.slice(offset, offset + limit).map((r) => (
          <li key={r.id}>
            <strong>
              {tr[r.side]} · {r.asset}
            </strong>
            <div className="small">
              {tr.fillId} · <code>{r.id}</code>
            </div>
            <ExecutionSource lang={lang} row={origins[r.id]!} />
            {r.canceled && <div className="small">{tr.canceledFill}</div>}
            <time dateTime={r.time} className="small">
              {r.time.slice(0, 10)} {r.time.slice(11, -1).replace(/\.?0+$/, '')} UTC
            </time>
            <div>
              {r.quantity} {r.asset}
            </div>
            <div>
              {tr.unit} · {r.price} USD
            </div>
            <strong>
              {tr.total} · {r.usd} USD
            </strong>
          </li>
        ))}
      </ol>
    </>
  );
}

function ExecutionSource({ lang, row }: { lang: Lang; row: RobinhoodReport['origins'][string] }) {
  const tr = copy[lang];
  const [start, setStart] = useState(0);
  const { source, repeats } = row;
  const limit = 5;
  return (
    <div className="small">
      {tr.sourceFill(source.page, source.row, source.execution)}
      {repeats.length > 0 && (
        <details>
          <summary>
            {tr.repeatedFills} · {repeats.length}
          </summary>
          {repeats.length > limit && (
            <>
              <p role="status">
                {start + 1}–{Math.min(start + limit, repeats.length)} / {repeats.length}
              </p>
              <button
                type="button"
                className="secondary"
                disabled={!start}
                onClick={() => setStart(start - limit)}
              >
                {tr.previousRepeats}
              </button>
              <button
                type="button"
                className="secondary"
                disabled={start + limit >= repeats.length}
                onClick={() => setStart(start + limit)}
              >
                {tr.nextRepeats}
              </button>
            </>
          )}
          {repeats.slice(start, start + limit).map(({ page, row, execution }) => (
            <div key={page + ':' + row}>{tr.sourceFill(page, row, execution)}</div>
          ))}
        </details>
      )}
    </div>
  );
}
function OrderPage({ page, lang }: { page: RobinhoodReport['pages'][number]; lang: Lang }) {
  const tr = copy[lang];
  const [start, setStart] = useState(0);
  const limit = 10;
  const count = page.repeats.length;
  return (
    <section aria-label={tr.file(page.page)}>
      <strong>{tr.file(page.page)}</strong>
      {page.orders === 0 ? (
        <div>{tr.none}</div>
      ) : (
        <>
          <div>
            {tr.received} · {page.orders} / {tr.added} · {page.executions}
          </div>
          {page.unfilled > 0 && (
            <div>
              {tr.empty} · {page.unfilled}
            </div>
          )}
          {count === page.orders && <div>{tr.onlyRepeats}</div>}
          {count > 0 && (
            <details>
              <summary>
                {tr.duplicates} · {count}
              </summary>
              {count > limit && (
                <>
                  <p role="status">
                    {start + 1}–{Math.min(start + limit, count)} / {count}
                  </p>
                  <button
                    type="button"
                    className="secondary"
                    disabled={start === 0}
                    onClick={() => setStart(start - limit)}
                  >
                    {tr.previousRepeats}
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={start + limit >= count}
                    onClick={() => setStart(start + limit)}
                  >
                    {tr.nextRepeats}
                  </button>
                </>
              )}
              <ul>
                {page.repeats.slice(start, start + limit).map(({ row, first }) => (
                  <li key={row}>{tr.overlap(row, first.page, first.row)}</li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}

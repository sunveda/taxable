'use client';

import { useEffect, useRef, useState } from 'react';
import { t, type Lang } from '../../lib/i18n';
import type { TransferInput, TransferPreview } from '../../lib/preview-transfers';
import { IssueDownload, PreviewResult } from './preview-check';

const en = {
  title: 'Check transfers between two CSVs',
  help: 'Choose one export per account. This check runs in your browser. It never uploads these files or changes your ledger.',
  rules:
    'We compare withdrawals and deposits of the same asset in both directions. A deposit can be 30 minutes early or up to 72 hours later, with up to 2% less received. Other transactions, saved records and corrections are left out. Final matches may differ.',
  file: 'File',
  check: 'Check transfers',
  checking: 'Checking both files…',
  reset: 'Clear both files',
  cancel: 'Cancel check',
  sameAccount: 'Enter a different account for each file.',
  sameExport: 'These exports have the same contents. Pick two different files.',
  wrongAccount: 'Use a single account per export and enter the account shown in the CSV.',
  conflict: 'One ID has conflicting details. Check this file separately before comparing.',
  sharedId: 'The exports share a transaction ID. Check for overlapping records.',
  competition: 'Which pair used the other transaction?',
  traceHelp:
    'Each unmatched line below had at least one eligible counterpart. The example shows the pair that used the earliest one, breaking time ties by ID. The original matches stay unchanged.',
  eligible: 'Eligible counterparts',
  paired: 'Example pair',
  traceDownload: 'Download competing lines (CSV)',
  matched: 'Possible transfers',
  withdrawal: 'Unmatched withdrawals',
  deposit: 'Unmatched deposits',
  excluded: 'Deposits kept separate because they have a cost basis or acquisition date',
  no_counterpart: 'No opposite movement of this asset in the other file. Check the export range.',
  protected_only:
    'All deposits of this asset in the other file have a cost basis or acquisition date.',
  outside_window: 'No eligible time overlap. Check the dates and time zones in both exports.',
  received_more: 'In every comparison within the time window, more was received than sent.',
  received_less: 'In every comparison within the time window, less than 98% was received.',
  quantity_range: 'Amounts fall on both sides of the allowed range. Check the units and fees.',
  paired_elsewhere: 'All eligible counterparts were used in other possible transfers.',
  gap: 'Less received',
  early: 'Deposit dated earlier',
  missing: 'Line unavailable',
  warnings: 'Warnings',
  repeats: 'Repeated events counted once',
  partial:
    'Results may be incomplete. Check the warnings on each file separately before importing.',
  more: 'Showing the first five. Download the CSV for every line.',
  none: 'No external withdrawals or deposits found.',
  download: 'Download all transfer checks (CSV)',
  privacy:
    'The CSV includes only file letters, first source lines, match status, flags and reason codes.',
};
const ja: typeof en = {
  title: '2つのCSV間の振替を確認',
  help: '口座ごとにCSVを1つ選択してください。ブラウザ内で確認します。ファイルのアップロードや台帳の変更は行いません。',
  rules:
    '同じ資産の出金と入金を双方向で照合します。対象は出金の30分前から72時間後までで、入金額が出金額の98〜100%のものです。他の取引、保存済みの記録、修正は含まないため、最終結果と異なる場合があります。',
  file: 'ファイル',
  check: '振替を確認',
  checking: '両方のファイルを確認中…',
  reset: '両方のファイルをクリア',
  cancel: '確認を中止',
  sameAccount: 'ファイルごとに異なる口座を入力してください。',
  sameExport: '内容が同じです。異なるファイルを選択してください。',
  wrongAccount: '1つの口座だけを含むCSVを選び、CSVに記載された口座を入力してください。',
  conflict: '同じIDの取引内容が異なります。比較する前に、このファイルを個別に確認してください。',
  sharedId: '両方のファイルに同じ取引IDがあります。重複を確認してください。',
  competition: '相手の取引はどの振替候補で使われましたか？',
  traceHelp:
    '以下の各行には条件を満たす相手がいます。そのうち日時が最も早い相手を使った振替候補を表示します。同時刻の場合はID順です。照合結果は変わりません。',
  eligible: '条件を満たす相手の件数',
  paired: '振替候補の例',
  traceDownload: '競合する行をダウンロード（CSV）',
  matched: '振替候補',
  withdrawal: '一致しない出金',
  deposit: '一致しない入金',
  excluded: '取得原価または取得日があるため照合から除外した入金',
  no_counterpart:
    'もう一方のCSVに同じ資産の対応する入出金がありません。出力期間を確認してください。',
  protected_only: 'もう一方のCSVにある同じ資産の入金にはすべて取得原価または取得日があります。',
  outside_window: '照合の対象時間外です。両方のCSVの日付とタイムゾーンを確認してください。',
  received_more: '対象時間内の照合では、いずれも入金数量が出金数量を上回ります。',
  received_less: '対象時間内の照合では、いずれも入金数量が出金数量の98%未満です。',
  quantity_range:
    '数量が許容範囲を上回る候補と下回る候補があります。単位と手数料を確認してください。',
  paired_elsewhere: '条件を満たす相手はすべて別の振替候補で使われています。',
  gap: '入金数量が少ない',
  early: '入金が出金より早い',
  missing: '行番号不明',
  warnings: '警告',
  repeats: '1回のみ集計した重複取引',
  partial:
    '一部の取引が含まれていない可能性があります。取り込み前に各ファイルの警告を個別に確認してください。',
  more: '最初の5件を表示しています。全件はCSVで確認できます。',
  none: '外部への出金または外部からの入金が見つかりません。',
  download: '照合結果をすべてダウンロード（CSV）',
  privacy: 'CSVにはファイルの記号、先頭行番号、照合結果、フラグ、理由コードのみが含まれます。',
};
const sides = ['A', 'B'] as const;
type Props = { lang: Lang; formats: { id: string; name: string; verified: boolean }[] };
export function TransferCheck(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="explain import-guide transfer-check"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>{(props.lang === 'ja' ? ja : en).title}</summary>
      {open && <CheckFields {...props} />}
    </details>
  );
}

function CheckFields({ lang, formats }: Props) {
  const copy = lang === 'ja' ? ja : en;
  const tr = t(lang).importPage;
  const [revision, setRevision] = useState(0);
  const input = useRef<TransferInput>({
    A: { account: '', file: null, importerId: '' },
    B: { account: '', file: null, importerId: '' },
  });
  const active = useRef<Worker | null>(null);
  const [result, setResult] = useState<TransferPreview | 'checking' | null>(null);
  function stop() {
    active.current?.terminate();
    active.current = null;
  }
  useEffect(() => () => stop(), []);
  function change(side: keyof TransferInput, patch: Partial<TransferInput['A']>) {
    stop();
    setResult(null);
    Object.assign(input.current[side], patch);
  }
  function check() {
    stop();
    const failed: TransferPreview = { ok: false, problem: { ok: false, error: 'checkFailed' } };
    try {
      const worker = new Worker(new URL('./transfer.worker.ts', import.meta.url), {
        type: 'module',
      });
      active.current = worker;
      setResult('checking');
      function finish(value: TransferPreview) {
        if (active.current !== worker) return;
        stop();
        setResult(value);
      }
      worker.onmessage = ({ data }: MessageEvent<TransferPreview>) => finish(data);
      worker.onerror = worker.onmessageerror = () => finish(failed);
      worker.postMessage(input.current);
    } catch {
      stop();
      setResult(failed);
    }
  }
  return (
    <>
      <p>{copy.help}</p>
      <p className="small">{copy.rules}</p>
      <div key={revision} className="transfer-files">
        {sides.map((side) => (
          <fieldset key={side}>
            <legend>
              {copy.file} {side}
            </legend>
            <label>
              {tr.file}
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => change(side, { file: e.target.files?.[0] ?? null })}
              />
            </label>
            <label>
              {tr.account}
              <span className="hint">{tr.accountHint}</span>
              <input
                list="accounts"
                autoComplete="off"
                onChange={(e) => change(side, { account: e.target.value })}
              />
            </label>
            <label>
              {tr.format}
              <select onChange={(e) => change(side, { importerId: e.target.value })}>
                <option value="">{tr.auto}</option>
                {formats.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                    {f.verified ? '' : ' (' + tr.unverified + ')'}
                  </option>
                ))}
              </select>
            </label>
          </fieldset>
        ))}
      </div>
      <div className="row">
        <button
          type="button"
          onClick={() => {
            if (result === 'checking') {
              stop();
              setResult(null);
            } else check();
          }}
        >
          {result === 'checking' ? copy.cancel : copy.check}
        </button>
        <button
          type="button"
          className="secondary"
          onClick={() => {
            for (const side of sides) change(side, { file: null, account: '', importerId: '' });
            setRevision((v) => v + 1);
          }}
        >
          {copy.reset}
        </button>
      </div>
      <div role="status">
        {result === 'checking'
          ? copy.checking
          : result && <TransferResult lang={lang} result={result} />}
      </div>
    </>
  );
}

export function TransferResult({ lang, result }: { lang: Lang; result: TransferPreview }) {
  const copy = lang === 'ja' ? ja : en;
  const tr = t(lang).importPage;
  if (!result.ok)
    return (
      <div role="alert">
        {result.side && (
          <strong>
            {copy.file} {result.side}
          </strong>
        )}
        {typeof result.problem === 'string' ? (
          <p className="notice error">{copy[result.problem]}</p>
        ) : (
          <PreviewResult result={result.problem} lang={lang} />
        )}
      </div>
    );
  const location = ({ side, line }: { side: string; line: number | null }) =>
    copy.file + ' ' + side + ' · ' + (line === null ? copy.missing : tr.line(line));
  return (
    <section className="card">
      {sides.map((side) => {
        const stats = result.files[side];
        return (
          <p key={side}>
            <strong>
              {copy.file} {side} · {stats.name}
            </strong>{' '}
            {!stats.verified && <span className="badge">{tr.unverified}</span>}
            <br />
            {copy.warnings} {stats.warnings} · {tr.skipped(stats.skipped)} · {copy.repeats}{' '}
            {stats.repeats}
          </p>
        );
      })}
      {sides.some((side) => result.files[side].warnings || result.files[side].skipped) && (
        <p className="notice warn">{copy.partial}</p>
      )}
      {(['matched', 'withdrawal', 'deposit', 'excluded'] as const).map((kind) => {
        const { examples, count } = result.groups[kind];
        return (
          <div key={kind}>
            <strong>
              {copy[kind]} · {count}
            </strong>
            {count > 0 && (
              <ul>
                {examples.map(({ withdrawal, deposit, gap, early, reason }, i) => (
                  <li key={i}>
                    {withdrawal && location(withdrawal)}
                    {withdrawal && deposit && ' → '}
                    {deposit && location(deposit)}
                    {gap && ' · ' + copy.gap}
                    {early && ' · ' + copy.early}
                    {reason && <div className="small">{copy[reason]}</div>}
                  </li>
                ))}
              </ul>
            )}
            {count > examples.length && <p className="small">{copy.more}</p>}
          </div>
        );
      })}
      {result.competition && (
        <details className="explain">
          <summary>
            {copy.competition} ({result.competition.count})
          </summary>
          <p>{copy.traceHelp}</p>
          <ol>
            {result.competition.examples.map(
              ({ kind, unmatched, eligible, withdrawal, deposit }, i) => (
                <li key={i}>
                  <strong>
                    {copy[kind]} · {location(unmatched)}
                  </strong>
                  <div>
                    {copy.eligible} · {eligible}
                  </div>
                  <div>
                    {copy.paired} · {location(withdrawal)} → {location(deposit)}
                  </div>
                </li>
              ),
            )}
          </ol>
          {result.competition.count > result.competition.examples.length && (
            <p className="small">{copy.more}</p>
          )}
          <IssueDownload
            lang={lang}
            file={result.competition.report}
            filename="svdt-competing-lines.csv"
            label={copy.traceDownload}
          />
        </details>
      )}
      {result.report ? (
        <>
          <p className="small">{copy.privacy}</p>
          <IssueDownload
            lang={lang}
            file={result.report}
            filename="svdt-transfer-check.csv"
            label={copy.download}
          />
        </>
      ) : (
        <p>{copy.none}</p>
      )}
    </section>
  );
}

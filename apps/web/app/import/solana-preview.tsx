'use client';
import { useRef, useState } from 'react';
import type { SolanaHistory, SolanaError } from '@svdt/importers/solana';
import type { Lang } from '../../lib/i18n';
import { downloadFile, downloadJson } from '../../lib/download-json';
import { WalletPreview } from './wallet-preview';

const copy = {
  en: {
    title: 'Preview Solana history (experimental)',
    help: 'Select saved mainnet getTransaction replies in raw JSON encoding, one per file or in batches. Only simple legacy SOL transfers are converted. Tested with synthetic data only.',
    optional:
      'Optionally add saved finalized getSignaturesForAddress pages for this address. The list cannot prove which address was requested. Check its origin before sharing any signatures.',
    coverage: (found: number, total: number, duplicates: number) =>
      'Saved replies for ' +
      found +
      ' of ' +
      total +
      ' listed signatures · repeated listings ' +
      duplicates,
    pending:
      'Import is paused until every listed transaction has a reply. This check covers only the pages you selected.',
    prepare: 'Prepare missing transaction requests',
    notice:
      'These JSON files contain public signatures. A provider receiving them can link the transactions. Nothing is sent here. Save the replies and preview them with the same signature pages and earlier replies.',
    batch: (n: number, count: number) =>
      'Save batch ' + n + ' (' + count + (count === 1 ? ' request)' : ' requests)'),
    privacy:
      'Your files and address stay in this browser. Never enter a private key or recovery phrase.',
    wallet: 'Public Solana wallet address',
    files: 'Saved transaction replies and optional signature pages (up to 100 files, 4 MiB total)',
    preview: 'Preview locally',
    busy: 'Reading…',
    close: 'Clear and close',
    position: (p: number, r?: number) => 'File ' + p + (r ? ' · reply ' + r : ''),
    errors: {
      files: 'Select 1–100 files totaling at most 4 MiB.',
      page: 'Choose a readable UTF-8 file.',
      json: 'Choose a valid JSON file.',
      index: 'Choose a nonempty, finalized signature page in newest-first order.',
      outside:
        'A transaction is absent from the selected signature pages. Check the address and include all relevant pages.',
      failed: 'Could not read this selection. Try again.',
      changed: 'The address or files changed. Preview again.',
      precision: 'This browser cannot read exact JSON numbers. Try a newer browser.',
      record:
        'Incomplete or invalid transaction. Use raw JSON replies with block time and metadata.',
      network: 'Use only finalized Solana mainnet replies.',
      conflict: 'Conflicting signatures or slot data. Check the original files.',
      balances: 'The reported SOL balances do not match the transaction. Check the original files.',
      address: 'Enter a public Solana wallet address.',
      unrelated: 'The selected wallet is absent from this transaction.',
    },
    summary: (n: number, u: number, d: number) =>
      n + ' ready · ' + u + ' for review · duplicates removed ' + d,
    deposit: 'Received',
    withdrawal: 'Sent',
    fee: 'Fee paid',
    delta: 'Wallet change including fees',
    version: 'Versioned or unknown transaction format',
    activity: 'Complex or unsupported activity',
    failed: 'Failed transaction',
    guidance:
      'Check network, finality, same-slot order and completeness separately. The preview cannot verify signatures. The CSV includes public transaction signatures. Import it under a dedicated account for this address.',
    reviewOnly: 'Show only entries for review',
    review: 'Save review list (.csv)',
    confirm: 'I checked the address, mainnet origin, finality, amounts and fees.',
    partial: 'I understand that the import excludes all review entries and their fees.',
    csv: 'Download SOL import CSV',
    saveFailed: 'Download failed. Try again.',
    previous: 'Previous',
    next: 'Next',
  },
  ja: {
    title: 'Solana履歴を確認（試験版）',
    help: 'メインネットのgetTransaction応答を未解析のJSON形式で選択してください。単独・一括どちらも使用できます。変換対象は単純な従来形式のSOL送金のみです。テスト用データのみで検証しています。',
    optional:
      'このアドレスの確定済みgetSignaturesForAddress応答も追加できます。一覧だけでは照会先のアドレスは確認できません。署名を共有する前に出所を確認してください。',
    coverage: (found: number, total: number, duplicates: number) =>
      '署名一覧の' + total + '件中' + found + '件の取引応答あり・一覧内の重複 ' + duplicates + '件',
    pending:
      '一覧の全取引に応答が揃うまで取込用CSVは保存できません。照合範囲は選択したページのみです。',
    prepare: '不足している取引の取得リクエストを作成',
    notice:
      'JSONには公開取引署名が含まれます。提供先は取引を関連付けることができます。ここからは送信しません。応答を保存し、同じ署名一覧と取得済みの応答と一緒に選び直してください。',
    batch: (n: number, count: number) => '一括リクエスト' + n + 'を保存（' + count + '件）',
    privacy:
      'ファイルとアドレスはブラウザ内で処理します。秘密鍵や復元フレーズは入力しないでください。',
    wallet: 'Solanaウォレットの公開アドレス',
    files: '保存した取引応答と任意の署名一覧（100ファイル、合計4 MiBまで）',
    preview: 'ブラウザで確認',
    busy: '読込中…',
    close: '消去して閉じる',
    position: (p: number, r?: number) => 'ファイル' + p + (r ? '・応答' + r : ''),
    errors: {
      files: '合計4 MiB以内のファイルを1〜100個選択してください。',
      page: '読み取れるUTF-8ファイルを選択してください。',
      json: '正しいJSONファイルを選択してください。',
      index: '新しい順に並んだ空でない確定済み署名一覧を選択してください。',
      outside:
        '選択した署名一覧に含まれていない取引があります。アドレスを確認し、必要なページをすべて追加してください。',
      failed: '処理できませんでした。再試行してください。',
      changed: 'アドレスまたはファイルが変更されました。再度確認してください。',
      precision: 'このブラウザはJSONの数値を正確に読み取れません。新しいブラウザをお試しください。',
      record:
        '取引に誤りや不足があります。ブロック時刻とメタデータを含む未解析のJSON応答を使用してください。',
      network: 'Solanaメインネットで確定済みの応答のみを使用してください。',
      conflict: '署名またはスロットの情報が一致しません。元ファイルを確認してください。',
      balances: 'SOL残高と取引内容が一致しません。元ファイルを確認してください。',
      address: 'Solanaウォレットの公開アドレスを入力してください。',
      unrelated: 'この取引に指定されたウォレットが含まれていません。',
    },
    summary: (n: number, u: number, d: number) =>
      '取込対象 ' + n + '件・要確認 ' + u + '件・重複 ' + d + '件を除外',
    deposit: '受取',
    withdrawal: '送金',
    fee: '支払手数料',
    delta: '手数料を含む残高変化',
    version: 'バージョン付きまたは不明な取引形式',
    activity: '複雑または未対応の取引',
    failed: '失敗した取引',
    guidance:
      'ネットワーク、確定状況、同一スロット内の順序と履歴の網羅性は別途確認してください。署名の検証は行いません。CSVには公開取引署名が含まれます。このアドレス専用の口座に取り込んでください。',
    reviewOnly: '要確認の取引のみ表示',
    review: '確認用一覧を保存（.csv）',
    confirm: 'アドレス、メインネット、確定状況、金額、手数料を確認しました。',
    partial: '要確認の取引とその手数料が取込対象外であることを確認しました。',
    csv: 'SOL取込用CSVをダウンロード',
    saveFailed: '保存できませんでした。再試行してください。',
    previous: '前へ',
    next: '次へ',
  },
};
export function SolanaPreview({ lang }: { lang: Lang }) {
  return (
    <WalletPreview<SolanaHistory, SolanaError['error']>
      tr={copy[lang]}
      className="solana-preview"
      createWorker={() =>
        new Worker(new URL('./solana.worker.ts', import.meta.url), { type: 'module' })
      }
    >
      {(history, address, validate) => (
        <Results lang={lang} history={history} address={address} validate={validate} />
      )}
    </WalletPreview>
  );
}
function Results({
  lang,
  history,
  address,
  validate,
}: {
  lang: Lang;
  history: SolanaHistory;
  address: string;
  validate: () => boolean;
}) {
  const tr = copy[lang];
  const [checked, setChecked] = useState(false),
    [partial, setPartial] = useState(false),
    [only, setOnly] = useState(false),
    [failed, setFailed] = useState(false);
  const [start, setStart] = useState(0);
  const list = useRef<HTMLOListElement>(null);
  function move(i: number) {
    setStart(i);
    if (list.current) list.current.scrollTop = 0;
  }
  const rows = only ? history.entries.filter((e) => e.reason) : history.entries;
  const end = Math.min(start + 10, rows.length);
  const coverage = history.coverage;
  const missing = coverage?.missing ?? [];
  const batchSize = 50;
  function saveBatch(index: number) {
    if (!validate()) return;
    try {
      const requests = missing
        .slice(index * batchSize, (index + 1) * batchSize)
        .map(({ signature, id }) => ({
          id,
          jsonrpc: '2.0',
          method: 'getTransaction',
          params: [
            signature,
            {
              encoding: 'json',
              commitment: 'finalized',
              maxSupportedTransactionVersion: 0,
            },
          ],
        }));
      downloadJson('solana-transactions-' + (index + 1) + '.json', requests);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }
  function save(review: boolean) {
    if (!validate()) return;
    try {
      downloadFile(
        review ? 'solana-review.csv' : 'solana-mainnet.csv',
        new Blob([review ? history.review : history.csv], { type: 'text/csv;charset=utf-8' }),
      );
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }
  return (
    <>
      <p>
        <code>{address}</code>
      </p>
      <p role="status">
        {coverage &&
          tr.coverage(coverage.total - missing.length, coverage.total, coverage.duplicates)}
        {coverage && !missing.length && <br />}
        {!missing.length &&
          tr.summary(
            history.entries.length - history.excluded,
            history.excluded,
            history.duplicates,
          )}
      </p>
      <p className="small">{tr.guidance}</p>
      {!!missing.length && (
        <>
          <p className="notice">{tr.pending}</p>
          <details>
            <summary>{tr.prepare}</summary>
            <p>{tr.notice}</p>
            {Array.from({ length: Math.ceil(missing.length / batchSize) }, (_, i) => (
              <button key={i} type="button" className="secondary" onClick={() => saveBatch(i)}>
                {tr.batch(i + 1, Math.min(batchSize, missing.length - i * batchSize))}
              </button>
            ))}
          </details>
        </>
      )}
      {history.review && (
        <>
          {history.csv && (
            <label className="confirm">
              <input
                type="checkbox"
                checked={only}
                onChange={(e) => {
                  move(0);
                  setOnly(e.target.checked);
                }}
              />{' '}
              {tr.reviewOnly}
            </label>
          )}
          <button type="button" className="secondary" onClick={() => save(true)}>
            {tr.review}
          </button>
        </>
      )}
      {!!rows.length && (
        <>
          <p aria-live="polite">
            {start + 1}–{end} / {rows.length}
          </p>
          <ol ref={list} tabIndex={0} start={start + 1} aria-label={tr.title}>
            {rows.slice(start, end).map((e) => (
              <li key={e.signature}>
                <div className="small">
                  {tr.position(e.page, e.row)} · {e.timestamp} · Slot {e.slot}
                </div>
                <strong>
                  {e.type === 'unknown' ? tr[e.reason!] : tr[e.type] + ' ' + e.amount + ' SOL'}
                </strong>
                {e.fee && (
                  <div>
                    {tr.fee} {e.fee} SOL
                  </div>
                )}
                <div>
                  {tr.delta} {e.delta} SOL
                </div>
                <code>{e.signature}</code>
              </li>
            ))}
          </ol>
        </>
      )}
      {rows.length > 10 && (
        <>
          <button
            type="button"
            className="secondary"
            disabled={!start}
            onClick={() => move(start - 10)}
          >
            {tr.previous}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={end === rows.length}
            onClick={() => move(end)}
          >
            {tr.next}
          </button>
        </>
      )}
      {history.csv && (
        <>
          <label className="confirm">
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
            />{' '}
            {tr.confirm}
          </label>
          {history.review && (
            <label className="confirm">
              <input
                type="checkbox"
                checked={partial}
                onChange={(e) => setPartial(e.target.checked)}
              />{' '}
              {tr.partial}
            </label>
          )}
          <button
            type="button"
            disabled={!checked || (!!history.excluded && !partial)}
            onClick={() => save(false)}
          >
            {tr.csv}
          </button>
        </>
      )}
      {failed && <p role="alert">{tr.saveFailed}</p>}
    </>
  );
}

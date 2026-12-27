'use client';
import { useEffect, useRef, useState } from 'react';
import type { EtherError, EtherHistory } from '@svdt/importers/ether';
import type { Lang } from '../../lib/i18n';
import { readWalletPages } from '../../lib/wallet-pages';
import { downloadFile } from '../../lib/download-json';

type Result =
  | EtherHistory
  | EtherError
  | { error: 'files' | 'page' | 'failed' | 'changed'; page?: number; row?: number };

type Preview =
  Exclude<Result, EtherHistory> | { history: EtherHistory; address: string; files: File[] };

const copy = {
  en: {
    title: 'Preview Ethereum history (experimental)',
    help: 'Use saved Etherscan V2 txlist JSON responses for one Ethereum mainnet address. Only simple ETH payments are converted. Token transfers, internal transfers and other networks need separate records. Tested with synthetic data only.',
    privacy:
      'Your files and address stay in this browser. Never enter an API key, seed phrase or private key.',
    wallet: 'Public address (0x and 40 hex digits)',
    source: 'Wallet address (checksum not verified)',
    party: 'Transaction address',
    hash: 'Transaction hash',
    files: 'Saved pages (up to 100 files, 4 MiB total)',
    preview: 'Preview locally',
    busy: 'Reading…',
    close: 'Clear and close',
    summary: (n: number, u: number, d: number) =>
      n + ' ready · ' + u + ' for review · ' + d + ' duplicate entries removed',
    reviewOnly: 'Show only entries for review',
    fee: 'Gas fee',
    deposit: 'Received',
    withdrawal: 'Sent',
    unknown: 'Review separately',
    self: 'Self-transfer · fee only',
    failed: 'Failed transaction, including any fee',
    zero: 'Zero value or missing fee',
    interaction: 'Contract or nonstandard activity',
    burn: 'Zero-address transfer',
    guidance:
      'Gas fees use reported gas used × gas price. Check the amounts against receipts. The CSV includes transaction hashes and omits addresses. Import it under a separate, consistent account for this address.',
    reviewNote:
      'The import CSV omits flagged transactions and their fees. Check each one separately. The review file includes source positions, public hashes and reason codes.',
    confirm:
      'I checked the address, mainnet origin, payments and fees. Network and page completeness cannot be verified from these files alone.',
    acceptPartial: 'I understand the CSV excludes the flagged entries and their fees.',
    csv: 'Download ETH import CSV',
    review: 'Save review list (.csv)',
    failedSave: 'Could not download. Try again.',
    position: (p: number, r?: number) => 'File ' + p + (r ? ' · transaction ' + r : ''),
    range: (first: number, last: number, total: number) => first + '–' + last + ' of ' + total,
    previous: 'Previous',
    next: 'Next',
    errors: {
      address:
        'Enter one Ethereum public address. Check the spelling. Address checksums are not verified.',
      files: 'Select 1–100 JSON files totaling at most 4 MiB.',
      page: 'Select readable UTF-8 files.',
      json: 'Choose a valid JSON response.',
      provider: 'Expected a successful Etherscan txlist response. Check for API errors.',
      chain: 'Another network was detected. Use only Ethereum mainnet files.',
      record: 'Invalid or incomplete transaction fields. Check the source.',
      unrelated: 'This transaction does not involve the entered address.',
      conflict: 'Conflicting transactions or block data. Check every page and retry.',
      empty: 'No transactions found.',
      unconfirmed: 'Only confirmed transactions are accepted.',
      changed: 'The address or files changed. Preview again before saving.',
      failed: 'The local preview failed. Please retry.',
    },
  },
  ja: {
    title: 'イーサリアム履歴を確認（試験版）',
    help: 'イーサリアムのメインネットの1アドレス分のEtherscan V2 txlistのJSON応答を使用します。通常のETH送金のみを変換します。トークン送金、内部取引、他のネットワークは別途記録が必要です。テスト用データのみで検証しています。',
    privacy:
      'アドレスとファイルはブラウザ内で処理します。APIキー、シードフレーズ、秘密鍵は入力しないでください。',
    wallet: '公開アドレス（0xと16進数40桁）',
    source: 'ウォレットアドレス（チェックサム未検証）',
    party: '取引先アドレス',
    hash: '取引ハッシュ',
    files: '保存済みのJSON（最大100ファイル、合計4 MiBまで）',
    preview: 'ブラウザ内で確認',
    busy: '読み込み中…',
    close: '消去して閉じる',
    summary: (n: number, u: number, d: number) =>
      '取込対象 ' + n + '件・要確認 ' + u + '件・重複 ' + d + '件を除外',
    reviewOnly: '要確認の取引のみ表示',
    fee: 'ガス代',
    deposit: '入金',
    withdrawal: '出金',
    unknown: '個別に確認',
    self: '同一アドレスへの送金（ガス代のみ）',
    failed: '失敗した取引（手数料も要確認）',
    zero: '金額がゼロまたは手数料なし',
    interaction: 'コントラクト操作または通常送金以外の取引',
    burn: 'ゼロアドレスへの送金',
    guidance:
      'ガス使用量とガス価格の積を手数料としています。取引レシートで確認してください。CSVには取引ハッシュが含まれ、アドレスは含まれません。毎回このアドレス専用の同じ口座名で取り込んでください。',
    reviewNote:
      '要確認の取引とその手数料は取込用CSVに含まれません。個別に確認してください。確認用一覧にはファイル内の位置、公開取引ハッシュ、理由コードが含まれます。',
    confirm:
      'アドレス、メインネットのデータであること、送金額、手数料を確認しました。ファイルだけではネットワークや履歴の欠落は確認できません。',
    acceptPartial: '要確認の取引とその手数料が除外されることを理解しました。',
    csv: 'ETH取込用CSVを保存',
    review: '確認用一覧を保存（.csv）',
    failedSave: '保存できませんでした。再試行してください。',
    position: (p: number, r?: number) => 'ファイル' + p + (r ? '・取引' + r : ''),
    range: (first: number, last: number, total: number) =>
      total + '件中 ' + first + '～' + last + '件',
    previous: '前へ',
    next: '次へ',
    errors: {
      address:
        '公開アドレスを1件入力してください。チェックサムは検証しないため、表記を確認してください。',
      files: '合計4 MiB以内のJSONファイルを1～100個選択してください。',
      page: '読み取り可能なUTF-8ファイルを選択してください。',
      json: '正しいJSON応答を選択してください。',
      provider: 'Etherscan txlistの正常な応答が必要です。APIエラーを確認してください。',
      chain: '別のネットワークを検出しました。イーサリアムのメインネットのみ使用できます。',
      record: '取引情報に誤りや不足があります。元データを確認してください。',
      unrelated: '入力したアドレスに関係のない取引です。',
      conflict: '取引またはブロックの情報が一致しません。全ページを確認して再試行してください。',
      empty: '取引が見つかりません。',
      unconfirmed: '確定済みの取引のみ使用できます。',
      changed: 'アドレスまたはファイルが変更されました。保存前に再度確認してください。',
      failed: '処理できませんでした。再試行してください。',
    },
  },
};
export function EtherPreview({ lang }: { lang: Lang }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const clear = () => setOpen(false);
    window.addEventListener('pagehide', clear);
    return () => window.removeEventListener('pagehide', clear);
  }, []);
  return (
    <div className="import-guide">
      {open ? (
        <Panel lang={lang} close={() => setOpen(false)} />
      ) : (
        <button type="button" className="secondary" onClick={() => setOpen(true)}>
          {copy[lang].title}
        </button>
      )}
    </div>
  );
}
function Panel({ lang, close }: { lang: Lang; close: () => void }) {
  const tr = copy[lang];
  const owner = useRef<HTMLInputElement>(null),
    files = useRef<HTMLInputElement>(null);
  const task = useRef<Worker | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Preview>();
  useEffect(
    () => () => {
      task.current?.terminate();
      task.current = null;
    },
    [],
  );
  function reset() {
    task.current?.terminate();
    task.current = null;
    setBusy(false);
    setResult(undefined);
  }
  function matches(address: string, selected: File[]) {
    const current = files.current?.files;
    return (
      owner.current?.value === address &&
      current?.length === selected.length &&
      selected.every((file, index) => current[index] === file)
    );
  }
  async function preview() {
    reset();
    const address = owner.current?.value ?? '';
    const selected = Array.from(files.current?.files ?? []);
    try {
      const worker = new Worker(new URL('./ether.worker.ts', import.meta.url), { type: 'module' });
      task.current = worker;
      setBusy(true);
      function finish(value: Result) {
        if (worker !== task.current) return;
        reset();
        if (!matches(address, selected)) return setResult({ error: 'changed' });
        setResult('error' in value ? value : { history: value, address, files: selected });
      }
      worker.onmessage = ({ data }: MessageEvent<Result>) => finish(data);
      worker.onerror = worker.onmessageerror = () => finish({ error: 'failed' });
      const source = await readWalletPages(selected);
      if (worker !== task.current) return;
      if ('error' in source) return finish(source);
      worker.postMessage({ owner: address, pages: source.pages });
    } catch {
      reset();
      setResult({ error: 'failed' });
    }
  }
  return (
    <section className="card column-mapper ether-preview" aria-label={tr.title}>
      <h3>{tr.title}</h3>
      <p>{tr.help}</p>
      <p className="small">{tr.privacy}</p>
      <label>
        {tr.wallet}
        <input
          ref={owner}
          type="text"
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          onChange={reset}
        />
      </label>
      <label>
        {tr.files}
        <input type="file" accept=".json,application/json" multiple ref={files} onChange={reset} />
      </label>
      <button type="button" onClick={preview} disabled={busy}>
        {busy ? tr.busy : tr.preview}
      </button>
      <button type="button" onClick={close} className="secondary">
        {tr.close}
      </button>
      {result &&
        ('error' in result ? (
          <p role="alert" className="notice error">
            {result.page && tr.position(result.page, result.row) + ' — '}
            {tr.errors[result.error]}
          </p>
        ) : (
          <Results
            lang={lang}
            history={result.history}
            address={result.address.trim()}
            validate={() => {
              if (matches(result.address, result.files)) return true;
              setResult({ error: 'changed' });
              return false;
            }}
          />
        ))}
    </section>
  );
}

const pageSize = 10;
function Results({
  lang,
  history,
  address,
  validate,
}: {
  lang: Lang;
  history: EtherHistory;
  address: string;
  validate: () => boolean;
}) {
  const tr = copy[lang];
  const [offset, setOffset] = useState(0);
  const [reviewOnly, setReviewOnly] = useState(false);
  const [checked, setChecked] = useState(false);
  const [partial, setPartial] = useState(false);
  const [failed, setFailed] = useState(false);
  const rows = reviewOnly ? history.entries.filter((r) => r.reason) : history.entries;
  const end = Math.min(rows.length, offset + pageSize);
  const list = useRef<HTMLOListElement>(null);
  function move(start: number) {
    setOffset(start);
    if (list.current) list.current.scrollTop = 0;
  }
  function save(name: string, csv: string) {
    try {
      if (!validate()) return;
      downloadFile(name, new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }
  return (
    <>
      <p>
        {tr.source}
        <br />
        <code>{address}</code>
      </p>
      <p role="status">
        {tr.summary(
          history.entries.length - history.excluded,
          history.excluded,
          history.duplicates,
        )}
      </p>
      {history.review && (
        <>
          <p>{tr.reviewNote}</p>
          <label className="confirm">
            <input
              type="checkbox"
              checked={reviewOnly}
              onChange={(e) => {
                setReviewOnly(e.target.checked);
                move(0);
              }}
            />{' '}
            {tr.reviewOnly}
          </label>
          <button
            type="button"
            className="secondary"
            onClick={() => save('ethereum-review.csv', history.review)}
          >
            {tr.review}
          </button>
        </>
      )}
      <p aria-live="polite">{tr.range(offset + 1, end, rows.length)}</p>
      <ol tabIndex={0} ref={list} start={offset + 1} aria-label={tr.title}>
        {rows.slice(offset, end).map((row) => (
          <li key={row.hash}>
            <div className="small">
              {tr.position(row.page, row.row)} · {row.timestamp}
            </div>
            <strong>
              {row.type === 'fee' ? tr.self : tr[row.type]} {row.amount && row.amount + ' ETH'}
            </strong>
            {row.reason && <div>{tr[row.reason]}</div>}
            {row.fee && (
              <div>
                {tr.fee} {row.fee} ETH
              </div>
            )}
            {row.counterparty && (
              <div>
                {tr.party}
                <br />
                <code>{row.counterparty}</code>
              </div>
            )}
            <div className="small">
              {tr.hash}
              <br />
              <code>{row.hash}</code>
            </div>
          </li>
        ))}
      </ol>
      {rows.length > pageSize && (
        <>
          <button
            type="button"
            className="secondary"
            disabled={!offset}
            onClick={() => move(offset - pageSize)}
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
          <p>{tr.guidance}</p>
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
              {tr.acceptPartial}
            </label>
          )}
          <button
            type="button"
            disabled={!checked || (!!history.excluded && !partial)}
            onClick={() => save('ethereum-mainnet.csv', history.csv)}
          >
            {tr.csv}
          </button>
        </>
      )}
      {failed && <p role="alert">{tr.failedSave}</p>}
    </>
  );
}

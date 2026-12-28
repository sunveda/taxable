'use client';
import {
  bitcoinMatches,
  bitcoinPageSize,
  spendingPosition,
  type BitcoinSearchEntry,
} from '../../lib/bitcoin-search';
import { ReviewedCsv } from './reviewed-csv';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { BitcoinBatch, BitcoinHistory, BitcoinMixed } from '@svdt/importers/bitcoin';
import type { BitcoinResult } from '../../lib/bitcoin-files';
import { readWalletPages } from '../../lib/wallet-pages';
import type { LookupProgress } from '../../lib/bitcoin-indexer';
import { downloadFile } from '../../lib/download-json';
import type { Lang } from '../../lib/i18n';

const copy = {
  en: {
    title: 'Preview Bitcoin history (experimental)',
    mode: 'History source',
    saved: 'Saved JSON files',
    remote: 'Blockstream',
    disclosure:
      'Blockstream can see your IP and addresses and may link them together. This read-only lookup retrieves confirmed transactions for one wallet, up to 20 addresses, 100 pages and 4 MiB. Tested with synthetic data only.',
    keys: 'Never enter a seed phrase, private key or extended key. Include all change addresses.',
    onlineAddresses: 'Public mainnet addresses (one per line)',
    consent: 'I agree to send these public addresses to blockstream.info for this lookup.',
    lookup: 'Request history from Blockstream',
    cancel: 'Cancel request',
    progress: (p: LookupProgress) =>
      'Address ' + p.current + ' of ' + p.total + ' · ' + p.pages + ' pages received',
    archive: 'Save original pages (.zip)',
    sensitive:
      'The original pages contain addresses and financial history. Keep them private. Clear this panel to discard the browser copy.',
    help: 'Use saved Esplora /address/…/txs/chain pages for one mainnet wallet. Include every page for each address. The browser checks the addresses you enter, including checksums. It cannot detect missing history. Tested with synthetic data only.',
    privacy:
      'Files and addresses stay in this browser. Never enter a seed phrase, private key or extended key.',
    addresses: 'Public receive and change addresses (one per line, up to 256)',
    files: 'Saved JSON pages (up to 100 files, 4 MiB total)',
    preview: 'Preview locally',
    busy: 'Reading pages…',
    clear: 'Clear and close',
    summary: (n: number, d: number) =>
      n + ' unique transactions · ' + d + ' repeated entries removed',
    matchedInputs: (matched: number, total: number) =>
      matched + ' of ' + total + ' wallet inputs matched to earlier outputs in these pages.',
    coverage: (n: number, total: number) =>
      n + ' of ' + total + ' addresses appear in these pages.',
    addressReview: 'Review address activity',
    addressHelp:
      'Net change is the value of outputs to this address minus inputs spent from it, including change and internal transfers. It covers only these pages. Check any missing addresses against your original records.',
    absent: 'No inputs or outputs in these pages',
    missingOnly: 'Show missing addresses only',
    showAll: 'Show all addresses',
    activity: (inputs: number, outputs: number) => 'Inputs ' + inputs + ' · Outputs ' + outputs,
    net: 'Net change',
    input: 'Input index',
    mixedReview: 'Review inputs outside your address list',
    mixedHelp:
      'Check each earlier transaction and output against your wallet records. Input and output numbers start at zero. Add only addresses you can verify as yours, then preview again. If another owner contributed inputs, review the transaction separately.',
    inspect: 'Review outputs outside your address list',
    inspectHelp:
      'Compare each address and amount with your wallet records. Output numbers start at zero. Enter only addresses you independently verify as yours, then preview again. If several payments remain, review this transaction separately.',
    itemRange: (first: number, last: number, total: number) =>
      'Showing ' + (first === last ? String(first) : first + '–' + last) + ' of ' + total,
    findPayment: 'Find a transaction ID or recipient address',
    findOutput: 'Find an output address',
    findMixed: 'Find an input address or earlier transaction ID',
    trace: 'Show spending transaction',
    backToInput: 'Back to unmatched input',
    tracing: (n: number, total: number) =>
      'Spending transaction ' + n + ' of ' + total + ' in full history',
    findGap: 'Find an earlier or spending transaction ID',
    noMatches: 'No matches. Clear the search or check the text you entered.',
    allRows: 'Search only filters the preview. Download and import use the full CSV.',
    gaps: 'Review unmatched inputs',
    gapHelp:
      'Look for the earlier transaction ID in your records. Add any missing pages and preview again. Each amount is the value of one output before spending, including any portion returned as change.',
    parent: 'Earlier transaction ID',
    output: 'Output index',
    spend: 'Spending transaction ID',
    previous: 'Previous',
    next: 'Next',
    deposit: 'Received',
    withdrawal: 'Sent',
    fee: 'Network fee',
    internal: 'Internal transfer without a fee · omitted from CSV',
    recipient: 'Sent to',
    id: 'Transaction ID',
    warning:
      'Missing change addresses can make a transfer look like a payment. Add any addresses you own above and preview again.',
    confirm: 'I included all my receive and change addresses and checked each external payment.',
    guide:
      'The CSV includes public transaction IDs and omits addresses. Review it, then upload it above using the same wallet account each time. Check transfers and missing cost basis after import.',
    download: 'Download Bitcoin CSV',
    at: (p: number, r?: number) => 'File ' + p + (r ? ' · transaction ' + r : '') + ' — ',
    entry: (n: number) => 'Address ' + n + ' — ',
    errors: {
      walletEntry: 'Check the mainnet address and checksum against the original wallet.',
      walletLimit: 'Use up to 256 distinct addresses from one wallet.',
      walletUnavailable: 'Use a secure browser context to check legacy address checksums.',
      invalidWallet:
        'Check the spelling and checksum of up to 20 Bitcoin mainnet addresses. No lookup was sent.',
      network: 'Could not reach Blockstream. Retry later or use saved JSON files.',
      limited: 'Blockstream is limiting requests. Wait before trying again.',
      incomplete: 'History changed or pages were inconsistent. Retry from the start.',
      oversize: 'The history exceeds the page or size limit. No partial CSV was generated.',
      cancelled: 'Request cancelled.',
      addresses: 'Check the mainnet addresses. Use only legacy, SegWit or Taproot addresses.',
      files: 'Select 1–100 JSON files totaling at most 4 MiB.',
      page: 'Choose a UTF-8 JSON array of up to 25 confirmed transactions per file.',
      precision: 'Update your browser to read exact amounts safely.',
      transaction:
        'Use confirmed transactions with a block time and complete previous outputs. Mining rewards are unsupported.',
      output: 'A payment is missing a supported mainnet address. Review it separately.',
      balance: 'Check the integer satoshi values. Inputs must equal outputs plus the stated fee.',
      mixed:
        'Some inputs belong to other addresses. Check your address list or review this transaction separately.',
      unrelated:
        'This transaction does not involve the entered addresses. Check the files and address list.',
      batch:
        'Several external outputs found. Add missing change addresses or review this payment separately.',
      conflict:
        'Conflicting transaction records or repeated spending found. Check all pages before retrying.',
      empty: 'These pages have no transactions.',
      failed: 'Could not start or finish the local preview. Retry in a current browser.',
      download: 'Download failed. Preview again and retry.',
    },
  },
  ja: {
    title: 'ビットコイン履歴を確認（試験版）',
    mode: '履歴の取得方法',
    saved: '保存済みのJSONファイル',
    remote: 'Blockstreamで検索',
    disclosure:
      'BlockstreamにはIPアドレスと公開アドレスが送られ、相互に関連付けられる可能性があります。確定済み取引を読み取り専用で取得します。1つのウォレットにつき最大20アドレス、100ページ、合計4 MiBまでです。テスト用データのみで検証しています。',
    keys: 'シードフレーズ、秘密鍵、拡張鍵は入力しないでください。お釣り用のアドレスもすべて入力してください。',
    onlineAddresses: 'メインネットの公開アドレス（1行に1件）',
    consent: '今回の検索で入力した公開アドレスをblockstream.infoに送信することに同意します。',
    lookup: '履歴を取得',
    cancel: '取得を中止',
    progress: (p: LookupProgress) =>
      'アドレス ' + p.current + ' / ' + p.total + '・取得済み ' + p.pages + 'ページ',
    archive: '元のページを保存（.zip）',
    sensitive:
      '元のページにはアドレスと取引履歴が含まれます。安全に保管してください。この画面を消去するとブラウザ内のコピーは破棄されます。',
    help: 'メインネットのウォレット1つ分を対象に、各アドレスの Esplora /address/…/txs/chain の全ページを保存して選択します。入力したアドレスのチェックサムをブラウザ内で確認します。履歴の欠落は検出できません。テスト用データのみで検証しています。',
    privacy:
      'ファイルとアドレスはブラウザ内で処理します。シードフレーズ、秘密鍵、拡張鍵は入力しないでください。',
    addresses: '受取・お釣り用の公開アドレス（1行に1件、最大256件）',
    files: '保存したJSON（最大100ファイル、合計4 MiBまで）',
    preview: 'ブラウザ内で確認',
    busy: '読み込み中…',
    clear: '消去して閉じる',
    summary: (n: number, d: number) => '取引 ' + n + '件・重複 ' + d + '件を除外',
    matchedInputs: (matched: number, total: number) =>
      'ウォレットの入力' +
      total +
      '件のうち、' +
      matched +
      '件を読み込んだページ内の過去の出力と照合できました。',
    coverage: (n: number, total: number) =>
      '入力したアドレス' + total + '件のうち、' + n + '件が読み込んだページにあります。',
    addressReview: 'アドレス別の取引を確認',
    addressHelp:
      '増減額は、このアドレスへの出力額から使用した入力額を引いた額です。お釣りと内部振替を含み、読み込んだページのみが対象です。見つからないアドレスは元の記録と照合してください。',
    absent: '読み込んだページに入力・出力がありません',
    missingOnly: '見つからないアドレスのみ表示',
    showAll: 'すべてのアドレスを表示',
    activity: (inputs: number, outputs: number) => '入力 ' + inputs + '件・出力 ' + outputs + '件',
    net: '増減額',
    input: '入力番号',
    mixedReview: '入力したアドレス以外からの入力を確認',
    mixedHelp:
      '過去の取引と出力をウォレットの記録と照合してください。入力番号と出力番号は0から始まります。ご自身のものと確認できたアドレスだけを追加し、再度確認してください。他の所有者からの入力がある場合は、取引を個別に確認してください。',
    inspect: '入力したアドレス以外への出力を確認',
    inspectHelp:
      '各アドレスと金額をウォレットの記録と照合してください。出力番号は0から始まります。ご自身のものと確認できたアドレスだけを追加し、再度確認してください。外部への支払いが複数残る場合は、この取引を個別に確認してください。',
    itemRange: (first: number, last: number, total: number) =>
      '全' + total + '件中 ' + (first === last ? String(first) : first + '〜' + last) + '件目',
    findPayment: '取引IDまたは送金先アドレスで検索',
    findOutput: '出力先アドレスで検索',
    findMixed: '入力元アドレスまたは過去の取引IDで検索',
    trace: '使用した取引を表示',
    backToInput: '未照合の入力に戻る',
    tracing: (n: number, total: number) =>
      'この入力を使用した取引は全' + total + '件中' + n + '件目です。',
    findGap: '過去の取引IDまたは使用した取引IDで検索',
    noMatches: '該当する項目はありません。検索欄を空にするか、入力内容を確認してください。',
    allRows: '検索の対象はプレビューのみです。ダウンロードと取り込みにはCSV全体が使われます。',
    gaps: '未照合の入力を確認',
    gapHelp:
      '過去の取引IDを手元の記録で探し、不足しているページを追加して再確認してください。金額は使用前の出力額で、お釣りとして戻る分も含みます。',
    parent: '過去の取引ID',
    output: '出力番号',
    spend: 'この出力を使用した取引ID',
    previous: '前へ',
    next: '次へ',
    deposit: '入金',
    withdrawal: '出金',
    fee: 'ネットワーク手数料',
    internal: '手数料なしの内部振替（CSV対象外）',
    recipient: '送金先',
    id: '取引ID',
    warning:
      'お釣り用アドレスの入力漏れがあると、内部振替が出金として表示される場合があります。ご自身のアドレスを追加して再確認してください。',
    confirm: '受取・お釣り用アドレスをすべて入力し、各送金先が外部であることを確認しました。',
    guide:
      'CSVには公開取引IDが含まれます。アドレスは含まれません。内容を確認し、毎回同じウォレットの口座名で上のフォームから取り込んでください。取込後に振替や取得価額の不足を確認してください。',
    download: 'ビットコインCSVをダウンロード',
    at: (p: number, r?: number) => 'ファイル' + p + (r ? '・取引' + r : '') + ' — ',
    entry: (n: number) => 'アドレス' + n + '件目 — ',
    errors: {
      walletEntry: 'メインネットのアドレスとチェックサムを元のウォレットで確認してください。',
      walletLimit: '1つのウォレットにつき、重複を除いて256件まで入力できます。',
      walletUnavailable:
        '従来形式のアドレスのチェックサムを確認するには、安全なブラウザ環境を使用してください。',
      invalidWallet:
        '正しいメインネットのアドレスを1～20件入力してください。表記とチェックサムを確認してください。検索は実行していません。',
      network:
        'Blockstreamに接続できませんでした。時間をおいて再試行するか、保存済みのJSONを使用してください。',
      limited: 'Blockstreamの利用制限に達しました。時間をおいて再試行してください。',
      incomplete: '履歴が更新されたか、ページが一致しません。最初からやり直してください。',
      oversize: '履歴が上限を超えています。一部のみのCSVは作成できません。',
      cancelled: '取得を中止しました。',
      addresses:
        'メインネットのアドレスを確認してください。レガシー、SegWit、Taprootに対応しています。',
      files: '合計4 MiB以内のJSONファイルを1～100個選択してください。',
      page: '確定済み取引が1ファイルあたり25件以内のUTF-8 JSON配列を選択してください。',
      precision: '金額を正確に読み取るためブラウザを更新してください。',
      transaction: 'ブロック時刻と参照先出力が揃った確定済み取引が必要です。採掘報酬は未対応です。',
      output: '対応するメインネットのアドレスがない支払いは個別に確認してください。',
      balance:
        '金額を整数のサトシ単位で確認してください。入力合計は出力合計と手数料の和に一致する必要があります。',
      mixed: '他のアドレスからの入力があります。アドレス一覧を見直すか、個別に確認してください。',
      unrelated: '入力されたアドレスに関係のない取引です。ファイルとアドレスを確認してください。',
      batch: '外部への出力が複数あります。お釣り用アドレスを追加するか、個別に確認してください。',
      conflict: '取引の不一致または入力の重複があります。全ページを確認して再試行してください。',
      empty: '取引がありません。',
      failed: '処理できませんでした。最新版のブラウザで再試行してください。',
      download: 'ダウンロードできませんでした。再度プレビューしてください。',
    },
  },
};

export function BitcoinPreview({ lang }: { lang: Lang }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <div className="import-guide">
      {open ? (
        <Panel lang={lang} close={close} />
      ) : (
        <button className="secondary" type="button" onClick={() => setOpen(true)}>
          {copy[lang].title}
        </button>
      )}
    </div>
  );
}

function SearchResults<T extends BitcoinSearchEntry>({
  lang,
  items,
  label,
  children,
  history = false,
  position,
  onNavigate,
}: {
  lang: Lang;
  items: readonly T[];
  label: string;
  children: (page: readonly T[], first: number) => ReactNode;
  history?: boolean;
  position?: ReturnType<typeof spendingPosition>;
  onNavigate?: () => void;
}) {
  const [query, setQuery] = useState('');
  const [start, setStart] = useState(0);
  const tr = copy[lang];
  const size = history ? bitcoinPageSize : 5;
  // Temporarily show the original page without replacing the user's search or page.
  if (position)
    return children(items.slice(position.start, position.start + size), position.start + 1);
  const term = query.trim();
  const matches = term ? items.filter((item) => bitcoinMatches(item, term)) : items;
  const count = matches.length;
  const end = Math.min(start + size, count);
  return (
    <>
      <label>
        {label}
        <input
          type="search"
          value={query}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={128}
          onChange={(event) => {
            onNavigate?.();
            setQuery(event.target.value);
            setStart(0);
          }}
        />
      </label>
      {history && term && <p className="small">{tr.allRows}</p>}
      <p role="status">{count ? tr.itemRange(start + 1, end, count) : tr.noMatches}</p>
      {count > size && (
        <>
          <button
            type="button"
            className="secondary"
            disabled={start === 0}
            onClick={() => {
              onNavigate?.();
              setStart(start - size);
            }}
          >
            {tr.previous}
          </button>{' '}
          <button
            type="button"
            className="secondary"
            disabled={end === count}
            onClick={() => {
              onNavigate?.();
              setStart(end);
            }}
          >
            {tr.next}
          </button>
        </>
      )}
      {count > 0 && children(matches.slice(start, end), start + 1)}
    </>
  );
}

function OutsideReview({ lang, details }: { lang: Lang; details: BitcoinBatch | BitcoinMixed }) {
  const mixed = 'inputs' in details;
  const items: Array<BitcoinMixed['inputs'][number] | BitcoinBatch['outputs'][number]> = mixed
    ? details.inputs
    : details.outputs;
  const tr = copy[lang];
  return (
    <details>
      <summary>
        {mixed ? tr.mixedReview : tr.inspect} ({items.length})
      </summary>
      <p>{mixed ? tr.mixedHelp : tr.inspectHelp}</p>
      <div>
        {tr.id} <code>{details.id}</code>
      </div>
      <SearchResults lang={lang} items={items} label={mixed ? tr.findMixed : tr.findOutput}>
        {(page) =>
          page.map((item) => (
            <div className="movement" key={item.index}>
              <div>
                {mixed ? tr.input : tr.output} {item.index} · <strong>{item.amount} BTC</strong>
              </div>
              <code>{item.address}</code>
              {'parentId' in item && (
                <>
                  <div>
                    {tr.parent} <code>{item.parentId}</code>
                  </div>
                  <div>
                    {tr.output} {item.outputIndex}
                  </div>
                </>
              )}
            </div>
          ))
        }
      </SearchResults>
    </details>
  );
}

function AddressCoverage({ lang, history }: { lang: Lang; history: BitcoinHistory }) {
  const tr = copy[lang];
  const [missingOnly, setMissingOnly] = useState(false);
  const all = history.addressActivity;
  const missing = all.filter((entry) => !entry.inputs && !entry.outputs);
  return (
    <>
      <p>{tr.coverage(all.length - missing.length, all.length)}</p>
      <details>
        <summary>{tr.addressReview}</summary>
        <p>{tr.addressHelp}</p>
        {missing.length > 0 && (
          <button type="button" className="secondary" onClick={() => setMissingOnly(!missingOnly)}>
            {missingOnly ? tr.showAll : tr.missingOnly + ' (' + missing.length + ')'}
          </button>
        )}
        <ol tabIndex={0} aria-label={tr.addressReview} key={String(missingOnly)}>
          {(missingOnly ? missing : all).map(({ address, inputs, outputs, net }) => (
            <li key={address}>
              <code>{address}</code>
              {inputs || outputs ? (
                <>
                  <div className="small">{tr.activity(inputs, outputs)}</div>
                  <div>
                    {tr.net} <strong>{net} BTC</strong>
                  </div>
                </>
              ) : (
                <div>
                  <strong>{tr.absent}</strong>
                </div>
              )}
            </li>
          ))}
        </ol>
      </details>
    </>
  );
}

function InputCoverage({
  lang,
  history,
  trace,
  clear,
}: {
  lang: Lang;
  history: BitcoinHistory;
  trace: (id: string, source: HTMLButtonElement) => void;
  clear: () => void;
}) {
  const tr = copy[lang];
  const { walletInputs, missingInputs } = history;
  if (!walletInputs) return null;
  const count = missingInputs.length;
  return (
    <>
      <p>{tr.matchedInputs(walletInputs - count, walletInputs)}</p>
      {count > 0 && (
        <details>
          <summary>
            {tr.gaps} ({count})
          </summary>
          <p>{tr.gapHelp}</p>
          <SearchResults lang={lang} items={missingInputs} label={tr.findGap} onNavigate={clear}>
            {(page) =>
              page.map((input) => (
                <div className="movement" key={input.parentId + ':' + input.outputIndex}>
                  <strong>{input.amount} BTC</strong>
                  <div>
                    {tr.parent} <code>{input.parentId}</code>
                  </div>
                  <div>
                    {tr.output} {input.outputIndex}
                  </div>
                  <div>
                    {tr.spend} <code>{input.spendingId}</code>
                  </div>
                  <button
                    className="secondary"
                    type="button"
                    onClick={(event) => trace(input.spendingId, event.currentTarget)}
                  >
                    {tr.trace}
                  </button>
                </div>
              ))
            }
          </SearchResults>
        </details>
      )}
    </>
  );
}

function Panel({ lang, close }: { lang: Lang; close: () => void }) {
  const tr = copy[lang];
  const addresses = useRef<HTMLTextAreaElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const [online, setOnline] = useState(false);
  const [consent, setConsent] = useState<string>();
  const [progress, setProgress] = useState<LookupProgress>();
  const [archive, setArchive] = useState<Blob>();
  const [archiveFailed, setArchiveFailed] = useState(false);
  const worker = useRef<Worker | null>(null);
  const [result, setResult] = useState<BitcoinResult>();
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    const leave = () => {
      request.current?.abort();
      worker.current?.terminate();
      worker.current = null;
      close();
    };
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      request.current?.abort();
      worker.current?.terminate();
      worker.current = null;
    };
  }, [close]);
  function invalidate() {
    request.current?.abort();
    request.current = null;
    setConsent(undefined);
    setProgress(undefined);
    setArchive(undefined);
    setArchiveFailed(false);
    worker.current?.terminate();
    worker.current = null;
    setResult(undefined);
    setChecked(false);
    setBusy(false);
  }
  async function preview() {
    if (busy) return;
    const wallet = addresses.current?.value ?? '';
    // Tie permission to the value reviewed even if autofill bypasses onChange.
    if (online && consent !== wallet) return invalidate();
    invalidate();
    const controller = new AbortController();
    request.current = controller;
    let original: Blob | undefined;
    try {
      const task = new Worker(new URL('./bitcoin.worker.ts', import.meta.url), { type: 'module' });
      worker.current = task;
      setBusy(true);
      const finish = (value: BitcoinResult) => {
        if (worker.current !== task) return;
        invalidate();
        setResult(value);
        setArchive(original);
      };
      task.onmessage = ({ data }: MessageEvent<BitcoinResult>) => finish(data);
      task.onerror = task.onmessageerror = () => finish({ error: 'failed' });
      // WebKit can lose access to selected files when cloning them into workers.
      let pages: string[];
      if (online) {
        const { lookupBitcoin, archivePages } = await import('../../lib/bitcoin-indexer');
        if (controller.signal.aborted) return;
        const source = await lookupBitcoin(wallet, controller.signal, (p) => {
          if (!controller.signal.aborted) setProgress(p);
        });
        if (controller.signal.aborted) return;
        if ('error' in source) return finish(source);
        if (source.raw.length) original = archivePages(source.raw);
        pages = source.pages;
      } else {
        const { checkBitcoinWallet } = await import('../../lib/bitcoin-wallet');
        if (controller.signal.aborted) return;
        const checked = await checkBitcoinWallet(wallet, 256, controller.signal);
        if (controller.signal.aborted) return;
        if ('error' in checked) return finish(checked);
        const source = await readWalletPages(Array.from(files.current?.files ?? []));
        if (worker.current !== task) return;
        if ('error' in source) return finish(source);
        pages = source.pages;
      }
      task.postMessage({ addresses: wallet, pages });
    } catch {
      if (controller.signal.aborted) return;
      invalidate();
      setResult({ error: 'failed' });
    }
  }
  return (
    <section className="card column-mapper bitcoin-preview" aria-label={tr.title}>
      <h3>{tr.title}</h3>
      <label>
        {tr.mode}
        <select
          value={online ? 'remote' : 'saved'}
          onChange={(e) => {
            invalidate();
            setOnline(e.target.value === 'remote');
          }}
        >
          <option value="saved">{tr.saved}</option>
          <option value="remote">{tr.remote}</option>
        </select>
      </label>
      <p>{online ? tr.disclosure : tr.help}</p>
      <p className="small">{online ? tr.keys : tr.privacy}</p>
      <label>
        {online ? tr.onlineAddresses : tr.addresses}
        <textarea
          ref={addresses}
          rows={3}
          maxLength={18000}
          spellCheck={false}
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="off"
          onChange={invalidate}
        />
      </label>
      {online ? (
        <label className="confirm">
          <input
            type="checkbox"
            disabled={busy}
            checked={consent !== undefined}
            onChange={(e) => setConsent(e.target.checked ? addresses.current?.value : undefined)}
          />{' '}
          {tr.consent}
        </label>
      ) : (
        <label>
          {tr.files}
          <input
            ref={files}
            type="file"
            multiple
            accept=".json,application/json"
            onChange={invalidate}
          />
        </label>
      )}
      {progress && <p role="status">{tr.progress(progress)}</p>}
      <button type="button" disabled={busy || (online && consent === undefined)} onClick={preview}>
        {busy ? tr.busy : online ? tr.lookup : tr.preview}
      </button>
      {busy && online && (
        <button
          type="button"
          className="secondary"
          onClick={() => {
            invalidate();
            setResult({ error: 'cancelled' });
          }}
        >
          {tr.cancel}
        </button>
      )}
      <button type="button" className="secondary" onClick={close}>
        {tr.clear}
      </button>
      {archive && (
        <>
          <p>{tr.sensitive}</p>
          <button
            className="secondary"
            type="button"
            onClick={() => {
              try {
                downloadFile('bitcoin-original-pages.zip', archive);
                setArchiveFailed(false);
              } catch {
                setArchiveFailed(true);
              }
            }}
          >
            {tr.archive}
          </button>
          {archiveFailed && <p role="alert">{tr.errors.download}</p>}
        </>
      )}
      {result &&
        ('error' in result ? (
          <>
            <p role="alert" className="notice error">
              {'entry' in result && tr.entry(result.entry)}
              {result.page && tr.at(result.page, result.row)}
              {tr.errors[result.error]}
            </p>
            {'batch' in result && result.batch && (
              <OutsideReview lang={lang} details={result.batch} />
            )}
            {'mixed' in result && result.mixed && (
              <OutsideReview lang={lang} details={result.mixed} />
            )}
          </>
        ) : (
          <>
            <p role="status">{tr.summary(result.rows.length, result.duplicates)}</p>
            <AddressCoverage lang={lang} history={result} />
            <HistoryReview result={result} lang={lang} />
            {result.csv && (
              <>
                <p>{tr.guide}</p>
                <label className="confirm">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => setChecked(e.target.checked)}
                  />{' '}
                  {tr.confirm}
                </label>
                <button
                  type="button"
                  disabled={!checked}
                  onClick={() => {
                    try {
                      downloadFile(
                        'bitcoin-wallet.csv',
                        new Blob([result.csv], { type: 'text/csv;charset=utf-8' }),
                      );
                    } catch {
                      setResult({ error: 'download' });
                    }
                  }}
                >
                  {tr.download}
                </button>
                <ReviewedCsv name="bitcoin-wallet.csv" csv={result.csv} disabled={!checked} />
              </>
            )}
          </>
        ))}
    </section>
  );
}

function HistoryReview({ result, lang }: { result: BitcoinHistory; lang: Lang }) {
  const tr = copy[lang];
  const [trace, setTrace] = useState<{
    position: NonNullable<ReturnType<typeof spendingPosition>>;
    source: HTMLButtonElement;
  }>();
  const marker = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (!trace || !marker.current) return;
    marker.current.focus({ preventScroll: true });
    marker.current.scrollIntoView({ block: 'center' });
  }, [trace]);
  return (
    <>
      <InputCoverage
        lang={lang}
        history={result}
        clear={() => setTrace(undefined)}
        trace={(id, source) => {
          const position = spendingPosition(result.rows, id);
          if (position) setTrace({ position, source });
        }}
      />
      <p>{tr.warning}</p>
      <SearchResults
        lang={lang}
        items={result.rows}
        label={tr.findPayment}
        history
        position={trace?.position}
      >
        {(page, first) => (
          <ol
            start={first}
            key={(trace ? 'trace-' : '') + page[0]?.id}
            tabIndex={0}
            aria-label={tr.title}
          >
            {page.map((row, i) => (
              <li key={row.id}>
                {trace && first - 1 + i === trace.position.index && (
                  <div className="bitcoin-trace">
                    <p ref={marker} tabIndex={-1}>
                      {tr.tracing(trace.position.index + 1, result.rows.length)}
                    </p>
                    <button
                      className="secondary"
                      type="button"
                      onClick={() => {
                        const parent = trace.source.closest('details');
                        if (parent) parent.open = true;
                        setTrace(undefined);
                        trace.source.focus({ preventScroll: true });
                        trace.source.scrollIntoView({ block: 'center' });
                      }}
                    >
                      {tr.backToInput}
                    </button>
                  </div>
                )}
                <div className="small">{row.timestamp}</div>
                <strong>
                  {tr[row.type]} {row.amount && row.amount + ' BTC'}
                </strong>
                {row.recipient && (
                  <div>
                    {tr.recipient} <code>{row.recipient}</code>
                  </div>
                )}
                {row.fee && (
                  <div>
                    {row.type !== 'fee' && tr.fee + ' '}
                    {row.fee} BTC
                  </div>
                )}
                <div className="small">
                  {tr.id} <code>{row.id}</code>
                </div>
              </li>
            ))}
          </ol>
        )}
      </SearchResults>
    </>
  );
}

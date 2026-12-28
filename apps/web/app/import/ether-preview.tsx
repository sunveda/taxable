'use client';
import { useMemo, useRef, useState } from 'react';
import { selectedFailedFees, type EtherError, type EtherHistory } from '@svdt/importers/ether';
import type { Lang } from '../../lib/i18n';
import { receiptBatches } from '../../lib/ether-requests';
import { WalletPreview } from './wallet-preview';
import { downloadFile, downloadJson } from '../../lib/download-json';

const copy = {
  en: {
    title: 'Preview Ethereum history (experimental)',
    help: 'Use saved Etherscan V2 txlist JSON responses for one Ethereum mainnet address. Simple ETH payments and selected failed transaction fees have separate CSVs. Token transfers, internal transfers and other networks need separate records. Tested with synthetic data only.',
    privacy:
      'Your files and address stay in this browser. Never enter an API key, seed phrase or private key.',
    wallet: 'Public address (0x and 40 hex digits)',
    source: 'Wallet address (checksum not verified)',
    party: 'Transaction address',
    hash: 'Transaction hash',
    optional:
      'Optional: select saved eth_getTransactionReceipt JSON-RPC replies with your pages. Single replies and batches are accepted. When included, only payments with matching receipts can be exported.',
    receiptSummary: (n: number, total: number) => 'Matched receipts: ' + n + ' of ' + total,
    receiptNote:
      'Matching files do not prove authenticity. Token logs can be misleading. Raw amounts use unscaled units per contract and never enter the import CSV. The JSON includes transaction hashes and contract addresses.',
    gaps: (n: number) => 'Gaps in outgoing nonces (' + n + ')',
    gapNote:
      'Check the original pages between these transactions. Missing pages or account authorizations can explain a jump. The count is skipped sequence numbers, not a count of payments. Incoming transfers are outside this check.',
    gapCount: (n: string) => 'Skipped numbers: ' + n,
    gapDownload: 'Save all nonce gaps (.json)',
    requests: (count: number) => 'Prepare missing receipt requests (' + count + ')',
    requestNote:
      'Save up to 50 requests per file, including entries for review. Nothing is sent here. Sharing the file with a mainnet RPC provider lets it link the transaction hashes. Save the replies and preview them together with your original pages and any earlier replies.',
    batch: (i: number, n: number) =>
      'Save JSON batch ' + i + ' · ' + n + (n === 1 ? ' request' : ' requests'),
    receiptDownload: 'Save receipt comparison (.json)',
    receiptActivity: 'Receipt shows logs or nonstandard activity',
    missingReceipt: 'No matching receipt',
    matched: 'Receipt matches',
    walletPaid: 'Execution fee paid by this wallet (wei)',
    otherPaid: 'Execution fee paid by sender (wei)',
    logs: (n: number) => 'Logs: ' + n,
    raw: 'Possible token movements (raw units)',
    more: 'See the JSON for all contracts.',
    net: 'Net',
    files: 'Saved pages and receipts (up to 100 files, 4 MiB total)',
    preview: 'Preview locally',
    busy: 'Reading…',
    close: 'Clear and close',
    summary: (n: number, u: number, d: number) =>
      n + ' ready · ' + u + ' for review · ' + d + ' duplicate entries removed',
    reviewOnly: 'Show only entries for review',
    failedFees: (count: number) => 'Gas paid on failed transactions (' + count + ')',
    feeHelp:
      'Choose the execution fees to import separately. These failures have matching receipts and were sent by this wallet. The attempted ETH transfers stay out. The file contains public transaction hashes.',
    feeSelection: (count: number, total: string) => count + ' selected · ' + total + ' ETH',
    feeAll: 'Select all fees on all pages',
    feeNone: 'Clear fee selection',
    feeConfirm:
      'I checked this mainnet wallet and the selected receipts. I have not already recorded these fees.',
    feeSave: 'Download selected fees (.csv)',
    feeSource: (page: number, row: number) => 'Receipt file ' + page + ' · reply ' + row,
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
      'The payment CSV omits flagged transactions and their fees. Check each one separately. The review file includes source positions, public hashes and reason codes.',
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
      receipt:
        'Check the saved receipt. It may be incomplete, duplicated, unmatched or inconsistent with its transaction.',
      empty: 'No transactions found.',
      unconfirmed: 'Only confirmed transactions are accepted.',
      changed: 'The address or files changed. Preview again before saving.',
      failed: 'The local preview failed. Please retry.',
    },
  },
  ja: {
    title: 'イーサリアム履歴を確認（試験版）',
    help: 'イーサリアムのメインネットの1アドレス分のEtherscan V2 txlistのJSON応答を使用します。通常のETH送金と、選択した失敗取引の手数料は別々のCSVで保存できます。トークン送金、内部取引、他のネットワークは別途記録が必要です。テスト用データのみで検証しています。',
    privacy:
      'アドレスとファイルはブラウザ内で処理します。APIキー、シードフレーズ、秘密鍵は入力しないでください。',
    wallet: '公開アドレス（0xと16進数40桁）',
    source: 'ウォレットアドレス（チェックサム未検証）',
    party: '取引先アドレス',
    hash: '取引ハッシュ',
    optional:
      '任意で eth_getTransactionReceipt のJSON-RPC応答（単独または一括）を履歴と一緒に選択できます。応答を含める場合は、レシートと一致する送金のみ取込対象となります。',
    receiptSummary: (n: number, total: number) => 'レシート照合済み ' + total + '件中 ' + n + '件',
    receiptNote:
      '照合してもデータの真正性は保証されません。ログには誤解を招くものもあります。トークンの数量はコントラクトごとの最小単位で表示し、取込用CSVには含めません。JSONには取引ハッシュとコントラクトアドレスが含まれます。',
    gaps: (n: number) => '送信元のnonceの飛び（' + n + 'か所）',
    gapNote:
      'この取引間の元の履歴を確認してください。ページの不足やアカウントの認可で番号が飛ぶ場合があります。飛んだ番号の数は送金件数を示すものではありません。入金は確認対象外です。',
    gapCount: (n: string) => '飛んだ番号の数：' + n,
    gapDownload: 'nonceの飛びをすべて保存（.json）',
    requests: (count: number) => '未照合のレシート取得リクエストを作成（' + count + '件）',
    requestNote:
      '要確認の取引を含め、1ファイルに最大50件を保存します。ここから送信することはありません。メインネットのRPC事業者に渡すと、取引ハッシュ同士の関連が分かります。応答を保存し、元の履歴や取得済みの応答と一緒に再度確認してください。',
    batch: (i: number, n: number) => '一括リクエスト ' + i + '（' + n + '件）をJSONで保存',
    receiptDownload: 'レシート照合結果を保存（.json）',
    receiptActivity: 'レシートにログまたは通常送金以外の情報があります',
    missingReceipt: '対応するレシートなし',
    matched: 'レシート一致',
    walletPaid: 'このウォレットが負担した実行手数料（wei）',
    otherPaid: '送信者が負担した実行手数料（wei）',
    logs: (n: number) => 'ログ ' + n + '件',
    raw: 'トークン移動の候補（最小単位）',
    more: '全コントラクトの詳細はJSONで確認できます。',
    net: '差引',
    files: '履歴とレシートのJSON（最大100ファイル、合計4 MiBまで）',
    preview: 'ブラウザ内で確認',
    busy: '読み込み中…',
    close: '消去して閉じる',
    summary: (n: number, u: number, d: number) =>
      '取込対象 ' + n + '件・要確認 ' + u + '件・重複 ' + d + '件を除外',
    reviewOnly: '要確認の取引のみ表示',
    failedFees: (count: number) => '失敗した取引のガス代（' + count + '件）',
    feeHelp:
      'このウォレットから送信し、レシートと一致した失敗取引の実行手数料を選択してください。別途取り込むCSVには公開取引ハッシュが含まれます。失敗した送金額は含まれません。',
    feeSelection: (count: number, total: string) => count + '件を選択中・合計 ' + total + ' ETH',
    feeAll: '全ページの手数料を選択',
    feeNone: '手数料の選択を解除',
    feeConfirm:
      'メインネットのウォレットと選択したレシートを確認しました。これらの手数料はまだ記録していません。',
    feeSave: '選択した手数料をCSVで保存',
    feeSource: (page: number, row: number) => 'レシートファイル' + page + '・応答' + row,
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
      '要確認の取引とその手数料は通常の送金用CSVに含まれません。個別に確認してください。確認用一覧にはファイル内の位置、公開取引ハッシュ、理由コードが含まれます。',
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
      receipt: 'レシートの欠落、重複、取引との不一致がないか確認してください。',
      empty: '取引が見つかりません。',
      unconfirmed: '確定済みの取引のみ使用できます。',
      changed: 'アドレスまたはファイルが変更されました。保存前に再度確認してください。',
      failed: '処理できませんでした。再試行してください。',
    },
  },
};
export function EtherPreview({ lang }: { lang: Lang }) {
  return (
    <WalletPreview<EtherHistory, EtherError['error']>
      className="ether-preview"
      tr={copy[lang]}
      createWorker={() =>
        new Worker(new URL('./ether.worker.ts', import.meta.url), { type: 'module' })
      }
    >
      {(history, address, validate) => (
        <Results lang={lang} history={history} address={address} validate={validate} />
      )}
    </WalletPreview>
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
  const batches = useMemo(() => receiptBatches(history.entries), [history.entries]);
  const rows = reviewOnly ? history.entries.filter((r) => r.reason) : history.entries;
  const end = Math.min(rows.length, offset + pageSize);
  const list = useRef<HTMLOListElement>(null);
  function move(start: number) {
    setOffset(start);
    if (list.current) list.current.scrollTop = 0;
  }
  function save(
    name: string,
    payload?: string | (typeof batches)[number] | EtherHistory['nonceGaps'],
  ) {
    try {
      if (!validate()) return;
      if (Array.isArray(payload)) downloadJson(name, payload);
      else if (payload !== undefined)
        downloadFile(name, new Blob([payload], { type: 'text/csv;charset=utf-8' }));
      else
        downloadJson(name, {
          format: 'ethereum-receipt-comparison-v1',
          chainId: 1,
          entries: history.entries.map(({ page, row, hash, timestamp, reason, receipt }) => ({
            page,
            row,
            hash,
            timestamp,
            reason: reason ?? null,
            receipt: receipt ?? null,
          })),
        });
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
      {history.nonceGaps.length > 0 && (
        <details>
          <summary>{tr.gaps(history.nonceGaps.length)}</summary>
          <p className="small">{tr.gapNote}</p>
          {history.nonceGaps.slice(0, 5).map(({ after, before, skipped }) => (
            <p key={after.nonce}>
              {tr.position(after.page, after.row)} · nonce {after.nonce}
              <br />→ {tr.position(before.page, before.row)} · nonce {before.nonce}
              <br />
              <strong>{tr.gapCount(skipped)}</strong>
            </p>
          ))}
          <button
            type="button"
            className="secondary"
            onClick={() => save('ethereum-nonce-gaps.json', history.nonceGaps)}
          >
            {tr.gapDownload}
          </button>
        </details>
      )}
      {batches.length > 0 && (
        <details>
          <summary>{tr.requests(history.entries.length - history.receiptCount)}</summary>
          <p className="small">{tr.requestNote}</p>
          {batches.map((batch, i) => (
            <button
              type="button"
              className="secondary"
              key={i}
              onClick={() => save('ethereum-receipt-requests-' + (i + 1) + '.json', batch)}
            >
              {tr.batch(i + 1, batch.length)}
            </button>
          ))}
        </details>
      )}
      {history.receiptCount > 0 && (
        <>
          <p>
            <strong>{tr.receiptSummary(history.receiptCount, history.entries.length)}</strong>
          </p>
          <p className="small">{tr.receiptNote}</p>
          <button
            type="button"
            className="secondary"
            onClick={() => save('ethereum-receipts.json')}
          >
            {tr.receiptDownload}
          </button>
        </>
      )}
      <FailedFees history={history} lang={lang} save={save} />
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
            {row.receipt ? (
              <details>
                <summary>
                  {tr.matched} · {tr.logs(row.receipt.logCount)}
                </summary>
                <div>{tr.position(row.receipt.page, row.receipt.row)}</div>
                <div>{row.receipt.payer === 'wallet' ? tr.walletPaid : tr.otherPaid}</div>
                <code>
                  {row.receipt.gasUsed} × {row.receipt.effectiveGasPriceWei} ={' '}
                  {row.receipt.executionFeeWei}
                </code>
                {row.receipt.movements.length > 0 && (
                  <>
                    <p>{tr.raw}</p>
                    {row.receipt.movements.slice(0, 5).map((m) => (
                      <div className="movement" key={m.asset}>
                        <code>{m.asset}</code>
                        <div>
                          {tr.deposit} {m.receivedRaw}
                        </div>
                        <div>
                          {tr.withdrawal} {m.sentRaw}
                        </div>
                        <strong>
                          {tr.net} {m.netRaw}
                        </strong>
                      </div>
                    ))}
                    {row.receipt.movements.length > 5 && <p>{tr.more}</p>}
                  </>
                )}
              </details>
            ) : (
              history.receiptCount > 0 &&
              row.reason !== 'missingReceipt' && <div>{tr.missingReceipt}</div>
            )}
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

// ETH values here always have exactly 18 decimal places in the CSV.
function displayEth(fixed: string) {
  return fixed.replace(/0+$/, '').replace(/\.$/, '');
}

function FailedFees({
  history,
  lang,
  save,
}: {
  history: EtherHistory;
  lang: Lang;
  save: (name: string, csv: string) => void;
}) {
  const tr = copy[lang];
  const eligible = useMemo(
    () => history.entries.filter((row) => row.failedFeeEth),
    [history.entries],
  );
  const [selected, setSelected] = useState(new Set<string>());
  const [confirmed, setConfirmed] = useState(false);
  const [offset, setOffset] = useState(0);
  const list = useRef<HTMLOListElement>(null);
  const fees = useMemo(() => selectedFailedFees(eligible, selected), [eligible, selected]);
  if (!eligible.length) return null;
  function choose(next: Set<string>) {
    setSelected(next);
    setConfirmed(false);
  }
  function move(start: number) {
    setOffset(start);
    if (list.current) {
      list.current.scrollTop = 0;
      list.current.focus();
    }
  }
  const end = Math.min(offset + pageSize, eligible.length);
  return (
    <details>
      <summary>{tr.failedFees(eligible.length)}</summary>
      <p className="small">{tr.feeHelp}</p>
      <button
        type="button"
        className="secondary"
        disabled={selected.size === eligible.length}
        onClick={() => choose(new Set(eligible.map((row) => row.hash)))}
      >
        {tr.feeAll}
      </button>
      <button
        type="button"
        className="secondary"
        disabled={!selected.size}
        onClick={() => choose(new Set())}
      >
        {tr.feeNone}
      </button>
      <ol
        tabIndex={0}
        ref={list}
        start={offset + 1}
        aria-label={tr.range(offset + 1, end, eligible.length)}
      >
        {eligible.slice(offset, end).map((row) => (
          <li key={row.hash}>
            <label className="confirm">
              <input
                type="checkbox"
                checked={selected.has(row.hash)}
                onChange={(event) => {
                  const next = new Set(selected);
                  if (event.target.checked) next.add(row.hash);
                  else next.delete(row.hash);
                  choose(next);
                }}
              />{' '}
              <span className="small">{tr.position(row.page, row.row)}</span>
              <br />
              <strong>{row.failedFeeEth && displayEth(row.failedFeeEth)} ETH</strong>
              <br />
              <span className="small">
                {row.timestamp.slice(0, 10)} {row.timestamp.slice(11, 19)} UTC
                <br />
                {row.receipt && tr.feeSource(row.receipt.page, row.receipt.row)}
                <br />
                <code>{row.hash}</code>
              </span>
            </label>
          </li>
        ))}
      </ol>
      {eligible.length > pageSize && (
        <>
          <span>{tr.range(offset + 1, end, eligible.length)}</span>
          <br />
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
            disabled={end === eligible.length}
            onClick={() => move(end)}
          >
            {tr.next}
          </button>
        </>
      )}
      <p role="status">{tr.feeSelection(fees.count, displayEth(fees.totalEth))}</p>
      <label className="confirm">
        <input
          type="checkbox"
          disabled={!fees.count}
          checked={confirmed}
          onChange={(e) => setConfirmed(e.target.checked)}
        />{' '}
        {tr.feeConfirm}
      </label>
      <button
        type="button"
        disabled={!confirmed || !fees.count}
        onClick={() => save('ethereum-failed-fees.csv', fees.csv)}
      >
        {tr.feeSave}
      </button>
    </details>
  );
}

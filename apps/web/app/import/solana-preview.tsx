'use client';
import { ReviewReasons, WalletSearch } from './wallet-search';
import { matchesReview, solanaMatches } from '../../lib/wallet-search';
import { ReviewedCsv } from './reviewed-csv';
import { useMemo, useRef, useState } from 'react';
import { balanceChanges, changeCounts, matchesToken, mintActivity } from '../../lib/solana-mints';
import type { LookupHistory, LookupError } from '../../lib/solana-indexer';
import type { Lang } from '../../lib/i18n';
import { downloadFile, downloadJson } from '../../lib/download-json';
import { FailedFees } from './failed-fees';
import { WalletPreview } from './wallet-preview';

const copy = {
  en: {
    title: 'Preview Solana history (experimental)',
    lookup: {
      enable: 'Use a public Solana lookup',
      offline: 'Use saved files instead',
      help: 'Experimental read-only lookup tested with synthetic replies only. Supports up to 1,000 finalized transactions and 4 MiB. The public Solana service sees your IP address, public wallet address and transaction signatures. It may refuse requests or omit history. Never enter a private key or recovery phrase. Clear and close to stop.',
      consent:
        'I agree to share this public address and its transaction signatures with api.mainnet.solana.com for this lookup.',
      action: 'Look up SOL history',
      progress: (n: number, total: number) => 'Checked ' + n + ' of ' + total + ' transactions',
    },
    archive: 'Save original replies (.json)',
    recovery: 'Save incomplete replies (.json)',
    stopped: {
      limited: 'Rate limit reached.',
      unavailable: 'Connection interrupted.',
    },
    interrupted:
      'Import paused. Save before leaving or trying again. The signature list could not be rechecked.',
    resume:
      'Verify the list independently. Choose “Use saved files instead” and preview the incomplete file together with the remaining replies.',
    archiveNote:
      'Includes full public records and memos. Store privately. You can preview this file again offline.',
    help: 'Select saved mainnet getTransaction replies in raw JSON encoding, one per file or in batches. Simple legacy and v0 SOL transfers and selected failed transfer fees have separate CSVs. Tested with synthetic data only.',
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
      denied: 'The public endpoint refused access. Use saved files instead.',
      limited: 'The public endpoint is rate-limiting requests. Try later or use saved files.',
      unavailable: 'Could not reach the public Solana service. Try saved files.',
      incomplete:
        'The service returned incomplete or changing results. Check the address and try again.',
      oversize: 'This history exceeds the lookup limit. Use smaller sets of saved files.',
      empty: 'The provider returned no finalized signatures for this address.',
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
    version: 'Unsupported version or incomplete v0 metadata',
    activity: 'Complex or unsupported activity',
    failed: 'Failed transaction',
    guidance:
      'Check network, finality, same-slot order and completeness separately. The preview cannot verify signatures. The CSV includes public transaction signatures. Import it under a dedicated account for this address.',
    reviewOnly: 'Show only entries for review',
    review: 'Save review list (.csv)',
    tokens: 'Inspect reported token balances',
    tokenHelp:
      'Raw units for accounts attributed to this wallet. Changes do not identify transfers or trades. Token balances are excluded from imports.',
    incompleteTokens:
      'Some token balances could not be paired or verified. Check the original reply. Missing values remain unknown.',
    tokenFile: 'Save token balances for review (.json)',
    differences: (n: number) => 'SOL balance differences between replies (' + n + ')',
    differenceHelp:
      'Compare these balances with the original records. A difference alone cannot identify a missing transaction. No entries are added to the CSV. Slots with uncertain order are skipped. Up to five differences appear here.',
    afterBalance: 'Closing balance',
    beforeNext: 'Next opening balance',
    difference: 'Difference',
    saveDifferences: 'Save all balance differences (.json)',
    account: 'Token account',
    mint: 'Mint',
    program: 'Token program',
    selectMint: 'Filter by mint, program and decimals',
    all: 'All entries',
    changeFilter: 'Token balance change',
    allChanges: 'No filter',
    changes: {
      increase: 'Increased',
      decrease: 'Decreased',
      unchanged: 'Unchanged',
      beforeOnly: 'Before only',
      afterOnly: 'After only',
    },
    counts:
      'Counts show transactions before search and review filters. A transaction can appear in several categories. A missing balance is unknown.',
    scope:
      'Across all replies, before other filters. The filter only changes this list. Downloads and imports stay the same.',
    observed: 'Transactions',
    paired: 'Account pairs',
    unchanged: 'Unchanged',
    unpaired: 'One-sided records',
    increases: 'Increases',
    decreases: 'Decreases',
    amounts: 'Raw units from pairs only. These totals can include moves between your own accounts.',
    selected: 'Selected token',
    decimals: 'Decimals',
    before: 'Before',
    after: 'After',
    change: 'Change',
    confirm: 'I checked the address, mainnet origin, finality, amounts and fees.',
    partial: 'I understand that the payment CSV excludes all review entries and their fees.',
    csv: 'Download SOL import CSV',
    saveFailed: 'Download failed. Try again.',
    previous: 'Previous',
    next: 'Next',
  },
  ja: {
    title: 'Solana履歴を確認（試験版）',
    lookup: {
      enable: 'Solana公開サービスで検索',
      offline: '保存したファイルに切り替える',
      help: '試験版の読み取り専用検索です。テスト用データのみで検証しています。確定済み取引1,000件、合計4 MiBまで取得できます。Solana公開サービスにIPアドレス、ウォレットの公開アドレス、取引署名が伝わります。アクセスが拒否されたり履歴が欠けたりする場合があります。秘密鍵や復元フレーズは入力しないでください。「消去して閉じる」で中止できます。',
      consent:
        '今回の検索で公開アドレスと取引署名をapi.mainnet.solana.comに送信することに同意します。',
      action: 'SOL取引履歴を検索',
      progress: (n: number, total: number) => total + '件中' + n + '件の取引を確認しました',
    },
    archive: '元の応答を保存（.json）',
    recovery: '取得済みの応答を保存（未完了・.json）',
    stopped: {
      limited: 'リクエスト回数の上限に達しました。',
      unavailable: '接続が中断されました。',
    },
    interrupted:
      '取り込みを一時停止しました。画面を閉じる前や再試行する前に保存してください。署名一覧を再確認できませんでした。',
    resume:
      '署名一覧を別途確認し、「保存したファイルに切り替える」を選んで、取得済みのファイルと残りの応答を一緒に読み込んでください。',
    archiveNote:
      'メモを含む公開記録全体が含まれます。安全に保管してください。保存後はオフラインで再確認できます。',
    help: 'メインネットのgetTransaction応答を未解析のJSON形式で選択してください。単独・一括どちらも使用できます。従来形式またはv0形式の単純なSOL送金と、選択した失敗送金の手数料は別々のCSVで保存できます。テスト用データのみで検証しています。',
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
      denied: '公開サービスがアクセスを拒否しました。保存したファイルを使用してください。',
      limited:
        '公開サービスの利用制限に達しました。後でもう一度試すか保存したファイルを使用してください。',
      unavailable: 'Solana公開サービスに接続できませんでした。保存したファイルを使用してください。',
      incomplete:
        '応答が不完全か、検索中に履歴が変わりました。アドレスを確認して再度お試しください。',
      oversize: '履歴が検索上限を超えました。保存したファイルを小分けにして使用してください。',
      empty: 'このアドレスの確定済み署名は取得できませんでした。',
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
    version: '未対応のバージョンまたはv0のメタデータ不足',
    activity: '複雑または未対応の取引',
    failed: '失敗した取引',
    guidance:
      'ネットワーク、確定状況、同一スロット内の順序と履歴の網羅性は別途確認してください。署名の検証は行いません。CSVには公開取引署名が含まれます。このアドレス専用の口座に取り込んでください。',
    reviewOnly: '要確認の取引のみ表示',
    review: '確認用一覧を保存（.csv）',
    tokens: '記録されたトークン残高を確認',
    tokenHelp:
      'このウォレットが所有者として記録された口座の最小単位での残高です。増減だけでは送金や売買を判定できません。トークン残高は取込対象外です。',
    incompleteTokens:
      '一部のトークン残高を照合できませんでした。元の応答をご確認ください。欠損値は不明として扱います。',
    tokenFile: '確認用トークン残高を保存（.json）',
    differences: (n: number) => '応答間のSOL残高の差（' + n + '件）',
    differenceHelp:
      '元の記録と照合してください。差額だけで取引の欠落は判断できません。CSVに取引は追加されません。順序が不明なスロットを除き、最大5件を表示します。',
    afterBalance: '取引後の残高',
    beforeNext: '次の取引前の残高',
    difference: '差額',
    saveDifferences: 'すべての残高差を保存（.json）',
    account: 'トークン口座',
    mint: 'ミント',
    program: 'トークンプログラム',
    selectMint: 'ミント・プログラム・小数桁数で絞り込む',
    all: 'すべての取引',
    changeFilter: 'トークン残高の変化',
    allChanges: '指定なし',
    changes: {
      increase: '増加',
      decrease: '減少',
      unchanged: '変動なし',
      beforeOnly: '取引前のみ',
      afterOnly: '取引後のみ',
    },
    counts:
      '件数は検索・要確認の条件を適用する前の取引数です。複数の項目に該当する取引もあります。記録がない側の残高は不明です。',
    scope:
      '他の条件で絞り込む前の全応答を集計しています。絞り込みはこの一覧にのみ適用され、保存・取り込みの内容は変わりません。',
    observed: '取引数',
    paired: '取引前後の残高がある口座の延べ数',
    unchanged: 'うち変動なし',
    unpaired: '片側のみの記録',
    increases: '増加分',
    decreases: '減少分',
    amounts:
      '取引前後の残高がそろった口座のみを最小単位で集計します。自分の口座間の移動も含まれることがあります。',
    selected: '選択中のトークン',
    decimals: '小数桁数',
    before: '取引前',
    after: '取引後',
    change: '増減',
    confirm: 'アドレス、メインネット、確定状況、金額、手数料を確認しました。',
    partial: '要確認の取引とその手数料が送金用CSVの対象外であることを確認しました。',
    csv: 'SOL取込用CSVをダウンロード',
    saveFailed: '保存できませんでした。再試行してください。',
    previous: '前へ',
    next: '次へ',
  },
};
export function SolanaPreview({ lang, timeZone }: { lang: Lang; timeZone: string }) {
  return (
    <WalletPreview<LookupHistory, LookupError['error']>
      tr={copy[lang]}
      className="solana-preview"
      createWorker={() =>
        new Worker(new URL('./solana.worker.ts', import.meta.url), { type: 'module' })
      }
    >
      {(history, address, validate) => (
        <Results
          timeZone={timeZone}
          lang={lang}
          history={history}
          address={address}
          validate={validate}
        />
      )}
    </WalletPreview>
  );
}
function Results({
  timeZone,
  lang,
  history,
  address,
  validate,
}: {
  lang: Lang;
  timeZone: string;
  history: LookupHistory;
  address: string;
  validate: () => boolean;
}) {
  const tr = copy[lang];
  const [checked, setChecked] = useState(false),
    [partial, setPartial] = useState(false),
    [only, setOnly] = useState(!history.csv),
    [failed, setFailed] = useState(false);
  const [start, setStart] = useState(0);
  const list = useRef<HTMLOListElement>(null);
  function move(i: number) {
    setStart(i);
    if (list.current) list.current.scrollTop = 0;
  }
  const [query, setQuery] = useState('');
  const [reason, setReason] = useState('');
  const groups = useMemo(() => mintActivity(history.entries), [history.entries]);
  const [mintId, setMintId] = useState('');
  const selected = groups.get(mintId);
  const [change, setChange] = useState('');
  const counts = useMemo(() => changeCounts(history.entries, mintId), [history.entries, mintId]);
  const filteringTokens = !!(mintId || change);
  const rows = history.entries.filter(
    (entry) =>
      matchesReview(entry, only, reason) &&
      (filteringTokens
        ? entry.tokenBalances?.accounts.some((account) =>
            matchesToken(account, entry.signature, query, mintId, change),
          )
        : solanaMatches(entry, query)),
  );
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
  const tokenEntries = history.entries.filter((entry) => entry.tokenBalances);
  const differences = history.balanceDifferences;
  function saveDifferences() {
    if (!validate()) return;
    try {
      downloadJson('solana-balance-differences.json', {
        reviewOnly: true,
        unit: 'SOL',
        differences,
      });
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }
  function saveTokens() {
    if (!validate()) return;
    try {
      downloadJson('solana-token-balances.json', {
        reviewOnly: true,
        units: 'raw',
        entries: tokenEntries.map(({ signature, slot, timestamp, tokenBalances }) => ({
          signature,
          slot,
          timestamp,
          ...tokenBalances,
        })),
      });
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }
  function saveCsv(name: string, csv: string) {
    if (!validate()) return;
    try {
      downloadFile(name, new Blob([csv], { type: 'text/csv;charset=utf-8' }));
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
      {!history.interruption && <p className="small">{tr.guidance}</p>}
      {differences.length > 0 && (
        <details>
          <summary>{tr.differences(differences.length)}</summary>
          <p className="small">{tr.differenceHelp}</p>
          {differences.slice(0, 5).map(({ after, before, difference }) => (
            <div className="movement" key={after.page + ':' + after.row}>
              <div className="small">
                {tr.position(after.page, after.row)} · Slot {after.slot}
              </div>
              <div>
                {tr.afterBalance} {after.balance} SOL
              </div>
              <div className="small">
                {tr.position(before.page, before.row)} · Slot {before.slot}
              </div>
              <div>
                {tr.beforeNext} {before.balance} SOL
              </div>
              <strong>
                {tr.difference} {difference} SOL
              </strong>
            </div>
          ))}
          <button type="button" className="secondary" onClick={saveDifferences}>
            {tr.saveDifferences}
          </button>
        </details>
      )}
      {history.archive && (
        <>
          {history.interruption && (
            <p className="notice" role="alert">
              {tr.stopped[history.interruption]} {tr.interrupted}
            </p>
          )}
          <p className="small">{tr.archiveNote}</p>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              if (!validate() || !history.archive) return;
              try {
                downloadFile(
                  history.interruption ? 'solana-incomplete.json' : 'solana-history.json',
                  new Blob([history.archive], { type: 'application/json' }),
                );
                setFailed(false);
              } catch {
                setFailed(true);
              }
            }}
          >
            {history.interruption ? tr.recovery : tr.archive}
          </button>
        </>
      )}
      {!!missing.length && (
        <>
          <p className="notice">{history.interruption ? tr.resume : tr.pending}</p>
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
      {!missing.length && !history.interruption && (
        <FailedFees
          key={timeZone}
          timeZone={timeZone}
          unit="SOL"
          history={history}
          lang={lang}
          save={saveCsv}
        />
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
                  setReason('');
                }}
              />{' '}
              {tr.reviewOnly}
            </label>
          )}
          {only && (
            <ReviewReasons
              lang={lang}
              entries={history.entries}
              labels={tr}
              reason={reason}
              onChange={(value) => {
                setReason(value);
                move(0);
              }}
            />
          )}
          <button
            type="button"
            className="secondary"
            onClick={() => saveCsv('solana-review.csv', history.review)}
          >
            {tr.review}
          </button>
        </>
      )}
      {!!tokenEntries.length && (
        <>
          <p className="small">{tr.tokenHelp}</p>
          {tokenEntries.some((e) => e.tokenBalances!.incomplete) && <p>{tr.incompleteTokens}</p>}
          {tokenEntries.some((e) => e.tokenBalances!.accounts.length) && (
            <button type="button" className="secondary" onClick={saveTokens}>
              {tr.tokenFile}
            </button>
          )}
        </>
      )}
      {groups.size > 0 && (
        <div className="solana-mints">
          <label>
            {tr.selectMint}
            <select
              value={mintId}
              onChange={(event) => {
                setMintId(event.target.value);
                setChange('');
                move(0);
              }}
            >
              <option value="">{tr.all}</option>
              {Array.from(groups, ([id, group], index) => (
                <option key={id} value={id}>
                  {index + 1}. {group.mint.slice(0, 4)}…{group.mint.slice(-4)} ·{' '}
                  {group.program.slice(0, 4)}…{group.program.slice(-4)} · {group.decimals}
                </option>
              ))}
            </select>
          </label>
          <label>
            {tr.changeFilter}
            <select
              value={change}
              onChange={(event) => {
                setChange(event.target.value);
                move(0);
              }}
            >
              <option value="">{tr.allChanges}</option>
              {balanceChanges.map((value) => (
                <option key={value} value={value} disabled={!counts[value]}>
                  {tr.changes[value]} ({counts[value]})
                </option>
              ))}
            </select>
          </label>
          <p className="small">{tr.counts}</p>
          {selected && (
            <div role="status">
              <p className="small">{tr.scope}</p>
              <div>
                {tr.mint} <code>{selected.mint}</code>
              </div>
              <div>
                {tr.program} <code>{selected.program}</code>
              </div>
              <div>
                {tr.decimals} {selected.decimals} · {tr.observed} {selected.signatures.size}
              </div>
              <div>
                {tr.paired} {selected.paired} · {tr.unchanged} {selected.unchanged} · {tr.unpaired}{' '}
                {selected.unpaired}
              </div>
              {selected.paired > 0 && (
                <>
                  <div>
                    {tr.increases} {String(selected.increases)} · {tr.decreases}{' '}
                    {String(selected.decreases)}
                  </div>
                  <p className="small">{tr.amounts}</p>
                </>
              )}
            </div>
          )}
        </div>
      )}
      {history.entries.length > 0 && (
        <WalletSearch
          lang={lang}
          chain="solana"
          value={query}
          change={(text) => {
            setQuery(text);
            move(0);
          }}
          offset={start}
          end={end}
          count={rows.length}
        />
      )}
      {!!rows.length && (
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
              {e.tokenBalances && (
                <details>
                  <summary>{tr.tokens}</summary>
                  {e.tokenBalances.incomplete && <p>{tr.incompleteTokens}</p>}
                  {e.tokenBalances.accounts.map((a) => (
                    <div key={a.account}>
                      {filteringTokens && matchesToken(a, e.signature, query, mintId, change) && (
                        <div>
                          <strong>{tr.selected}</strong>
                        </div>
                      )}
                      {tr.account} <code>{a.account}</code>
                      <div>
                        {tr.mint} <code>{a.mint}</code>
                      </div>
                      <div>
                        {tr.program} <code>{a.program}</code>
                      </div>
                      <div>
                        {tr.decimals} {a.decimals}
                      </div>
                      <div>
                        {tr.before} {a.beforeRaw ?? '—'} · {tr.after} {a.afterRaw ?? '—'}
                      </div>
                      <div>
                        {tr.change} {a.deltaRaw ?? '—'}
                      </div>
                    </div>
                  ))}
                </details>
              )}
            </li>
          ))}
        </ol>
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
            onClick={() => saveCsv('solana-mainnet.csv', history.csv)}
          >
            {tr.csv}
          </button>
          <ReviewedCsv
            name="solana-mainnet.csv"
            csv={history.csv}
            disabled={!checked || (!!history.excluded && !partial)}
          />
        </>
      )}
      {failed && <p role="alert">{tr.saveFailed}</p>}
    </>
  );
}

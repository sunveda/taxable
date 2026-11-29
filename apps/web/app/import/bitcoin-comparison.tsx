'use client';

import { useState, type FormEvent } from 'react';
import {
  bitcoinSnapshotLimit,
  compareBitcoinSnapshots,
  BitcoinAddressMismatchError,
  type BitcoinSnapshotChange,
} from '@svdt/importers/bitcoin';
import type { Lang } from '../../lib/i18n';

const words = {
  en: {
    title: 'Compare Bitcoin snapshots',
    hint: 'Select two Taxable Bitcoin snapshot CSVs for one address. The comparison runs in this browser and leaves the ledger unchanged.',
    previous: 'Earlier snapshot',
    current: 'Later snapshot',
    compare: 'Compare files',
    busy: 'Comparing…',
    invalid: 'Choose two complete Taxable Bitcoin snapshot CSVs.',
    mismatch: 'The snapshots belong to different addresses.',
    size: 'Each snapshot must be 4 MiB or smaller.',
    added: 'Added',
    removed: 'Missing from later snapshot',
    changed: 'Changed',
    same: 'Unchanged',
    tip: 'Chain tip',
    block: 'Block',
    field: 'Field',
    input: 'Input',
    output: 'Output',
    noAddress: 'No address in source',
    coinbase: 'Coinbase input',
    more: 'Show more changes',
    time: 'Confirmed at (UTC)',
    received: 'Outputs to address (sat)',
    spent: 'Inputs from address (sat)',
    fee: 'Whole transaction fee (sat)',
    confirmation: 'Confirmation changed',
    content: 'Input, output or fee details changed',
    prev: 'Previous page',
    next: 'Next page',
  },
  ja: {
    title: 'Bitcoinスナップショットの比較',
    hint: '同じアドレスのTaxableスナップショットCSVを2件選択してください。ブラウザー内で比較します。台帳は変更されません。',
    previous: '以前のスナップショット',
    current: '今回のスナップショット',
    compare: 'ファイルを比較',
    busy: '比較中…',
    invalid: '完全なTaxableのBitcoinスナップショットCSVを2件選択してください。',
    mismatch: 'スナップショットのアドレスが一致しません。',
    size: '各ファイルは4 MiB以下にしてください。',
    added: '追加',
    removed: '今回の履歴にない取引',
    changed: '変更',
    same: '変更なし',
    tip: 'チェーン先端',
    block: 'ブロック',
    field: '項目',
    input: '入力',
    output: '出力',
    noAddress: '元データにアドレスなし',
    coinbase: 'コインベース入力',
    more: '変更をさらに表示',
    time: '承認日時（UTC）',
    received: 'このアドレスへの出力（sat）',
    spent: 'このアドレスからの入力（sat）',
    fee: '取引全体の手数料（sat）',
    confirmation: '承認情報の変更',
    content: '入力・出力・手数料の明細に変更あり',
    prev: '前のページ',
    next: '次のページ',
  },
};
type Comparison = ReturnType<typeof compareBitcoinSnapshots>;

export function BitcoinComparison({ lang }: { lang: Lang }) {
  const l = words[lang];
  const [result, setResult] = useState<Comparison | null>(null);
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  function reset() {
    setResult(null);
    setError('');
    setPage(0);
  }
  async function compare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    reset();
    const data = new FormData(event.currentTarget);
    const previous = data.get('previous'),
      current = data.get('current');
    if (!(previous instanceof File) || !(current instanceof File)) {
      setError(l.invalid);
      return;
    }
    if (previous.size > bitcoinSnapshotLimit || current.size > bitcoinSnapshotLimit) {
      setError(l.size);
      return;
    }
    setBusy(true);
    try {
      const [a, b] = await Promise.all([previous.text(), current.text()]);
      setResult(compareBitcoinSnapshots(a, b));
    } catch (e) {
      setError(e instanceof BitcoinAddressMismatchError ? l.mismatch : l.invalid);
    } finally {
      setBusy(false);
    }
  }
  const changes = result?.changes ?? [];
  const added = changes.filter((c) => !c.previous).length,
    removed = changes.filter((c) => !c.current).length;
  const perPage = 25;
  return (
    <section className="card" id="bitcoin-comparison">
      <h2>{l.title}</h2>
      <p className="small muted">{l.hint}</p>
      <form onSubmit={compare} onChange={reset} className="stack">
        <label>
          {l.previous}
          <input name="previous" type="file" accept=".csv,text/csv" required disabled={busy} />
        </label>
        <label>
          {l.current}
          <input name="current" type="file" accept=".csv,text/csv" required disabled={busy} />
        </label>
        <div>
          <button type="submit" className="secondary" disabled={busy}>
            {busy ? l.busy : l.compare}
          </button>
        </div>
      </form>
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      {result && (
        <>
          <p role="status">
            {l.added} {added} · {l.removed} {removed} · {l.changed}{' '}
            {changes.length - added - removed} · {l.same} {result.unchanged}
          </p>
          <details>
            <summary>
              {l.tip} · <code>{result.address}</code>
            </summary>
            <p>
              {l.previous} ({result.previousCount}) · <code>{result.previousTip}</code>
            </p>
            <p>
              {l.current} ({result.currentCount}) · <code>{result.currentTip}</code>
            </p>
          </details>
          {changes.slice(page * perPage, (page + 1) * perPage).map((change) => (
            <Change key={change.txid} change={change} lang={lang} />
          ))}
          {changes.length > perPage && (
            <div className="row">
              <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>
                {l.prev}
              </button>
              <span>
                {page + 1} / {Math.ceil(changes.length / perPage)}
              </span>
              <button
                type="button"
                disabled={(page + 1) * perPage >= changes.length}
                onClick={() => setPage(page + 1)}
              >
                {l.next}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function Change({ change, lang }: { change: BitcoinSnapshotChange; lang: Lang }) {
  const l = words[lang];
  const [limit, setLimit] = useState(25);
  function legText(leg: BitcoinSnapshotChange['legs'][number]['previous']) {
    if (!leg) return '—';
    if (leg === 'coinbase') return l.coinbase;
    return (leg.scriptpubkey_address ?? l.noAddress) + ' · ' + leg.value + ' sat';
  }
  const status = !change.previous
    ? l.added
    : !change.current
      ? l.removed
      : [change.confirmationChanged && l.confirmation, change.transactionChanged && l.content]
          .filter(Boolean)
          .join(' · ');
  return (
    <details>
      <summary>
        {status} · <code>{change.txid}</code>
      </summary>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{l.field}</th>
              <th>{l.previous}</th>
              <th>{l.current}</th>
            </tr>
          </thead>
          <tbody>
            {(
              [
                [l.block, 'blockHeight'],
                [l.block + ' (hash)', 'blockHash'],
                [l.time, 'confirmedAt'],
                [l.received, 'receivedSats'],
                [l.spent, 'spentSats'],
                [l.fee, 'transactionFeeSats'],
              ] as const
            ).map(([label, key]) => (
              <tr key={key}>
                <th scope="row">{label}</th>
                <td>{change.previous?.[key] ?? '—'}</td>
                <td>{change.current?.[key] ?? '—'}</td>
              </tr>
            ))}
            {change.legs.slice(0, limit).map((leg) => (
              <tr key={leg.kind + leg.index}>
                <th scope="row">
                  {l[leg.kind]} #{leg.index}
                </th>
                <td>{legText(leg.previous)}</td>
                <td>{legText(leg.current)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {change.legs.length > limit && (
        <button type="button" onClick={() => setLimit(limit + 25)}>
          {l.more}
        </button>
      )}
    </details>
  );
}

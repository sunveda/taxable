'use client';

import { useActionState, useEffect, useState } from 'react';
import { importCsv, type DetectedImport } from '@svdt/importers';
import {
  bitcoinAddress,
  bitcoinImporterId,
  bitcoinSnapshotLimit,
  captureBitcoinAddress,
} from '@svdt/importers/bitcoin';
import { t, type Lang } from '../../lib/i18n';
import { WarningRows } from './warning-rows';
import { importFile, type ImportState } from '../actions';

const labels = {
  en: {
    title: 'Bitcoin address',
    hint: 'Your browser sends this public mainnet address to Blockstream to retrieve confirmed transactions. Each address has its own history.',
    lookup: 'Look up address',
    loading: 'Reading confirmed history…',
    failure: 'Could not verify a complete history. Check the address and try again.',
    max: 'The address history exceeds the 4 MiB import limit.',
    download: 'Download source snapshot',
    save: 'Save to ledger',
    loaded: (n: number, e: number) => `${n} confirmed transactions · ${e} ledger events`,
    empty: 'No ledger events to save.',
    saved: 'Saved to import history.',
    evidence: 'Review events and source transactions',
    invalid: 'Enter a public Bitcoin mainnet address.',
    changed: 'The Bitcoin chain tip changed during lookup. Try again.',
    limited: 'Blockstream is rate limiting lookups. Try again later.',
  },
  ja: {
    title: 'Bitcoinアドレス',
    hint: 'ブラウザーから公開メインネットアドレスをBlockstreamに送り、承認済み取引を取得します。履歴はアドレス単位です。',
    lookup: 'アドレスの履歴を取得',
    loading: '承認済み取引を取得中…',
    failure: '履歴全体を検証できませんでした。アドレスを確認して再度お試しください。',
    max: 'アドレスの履歴が取込上限の4 MiBを超えています。',
    download: '元データをダウンロード',
    save: '台帳に保存',
    loaded: (n: number, e: number) => `承認済み取引 ${n}件 · 台帳への登録対象 ${e}件`,
    empty: '登録対象の取引はありません。',
    saved: '取込履歴に保存しました。',
    evidence: '取引と元のトランザクションを確認',
    invalid: 'Bitcoinメインネットの公開アドレスを入力してください。',
    changed: '取得中に新しいブロックが生成されました。再度取得してください。',
    limited: 'Blockstreamの利用制限に達しました。時間をおいて再度お試しください。',
  },
};

interface Preview {
  address: string;
  file: File;
  result: DetectedImport;
}

export function BitcoinForm({ lang }: { lang: Lang }) {
  const l = labels[lang];
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  async function lookup() {
    setError('');
    setPreview(null);
    let normalized: string;
    try {
      normalized = bitcoinAddress(address);
    } catch {
      setError(l.invalid);
      return;
    }
    setBusy(true);
    try {
      const snapshot = await captureBitcoinAddress(normalized, async (path) => {
        const res = await fetch('https://blockstream.info/api/' + path, {
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.timeout(20000),
        });
        if (res.status === 429) throw new Error('rate-limit');
        if (!res.ok || !res.body) throw new Error('unavailable');
        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8', { fatal: true });
        let bytes = 0,
          body = '';
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes > bitcoinSnapshotLimit) {
            await reader.cancel();
            throw new Error('too-large');
          }
          body += decoder.decode(value, { stream: true });
        }
        return body + decoder.decode();
      });
      const file = new File([snapshot], 'bitcoin-' + normalized + '.csv', { type: 'text/csv' });
      if (file.size > bitcoinSnapshotLimit) throw new Error('too-large');
      const result = importCsv(snapshot, { accountId: normalized, importerId: bitcoinImporterId });
      setPreview({ address: normalized, file, result });
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : '';
      setError(
        msg === 'rate-limit'
          ? l.limited
          : msg.includes('tip changed')
            ? l.changed
            : msg === 'too-large' || msg.includes('4 MiB')
              ? l.max
              : l.failure,
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card">
      <h2>{l.title}</h2>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void lookup();
        }}
      >
        <label>
          {l.title}
          <input
            name="bitcoinAddress"
            value={address}
            required
            autoComplete="off"
            spellCheck={false}
            disabled={busy}
            onChange={(e) => {
              setAddress(e.target.value);
              setPreview(null);
              setError('');
            }}
          />
        </label>
        <p className="small muted">{l.hint}</p>
        <div>
          <button type="submit" className="secondary" disabled={busy}>
            {busy ? l.loading : l.lookup}
          </button>
        </div>
      </form>
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      {preview && <BitcoinPreview preview={preview} lang={lang} />}
    </section>
  );
}

function BitcoinPreview({ preview, lang }: { preview: Preview; lang: Lang }) {
  const { file, result, address } = preview;
  const l = labels[lang],
    tr = t(lang).importPage;
  const [url, setUrl] = useState('');
  useEffect(() => {
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  const [state, save, pending] = useActionState(
    async (previous: ImportState, data: FormData) => {
      data.set('file', file);
      data.set('importerId', bitcoinImporterId);
      return importFile(previous, data);
    },
    { status: 'idle' } as ImportState,
  );
  return (
    <div className="stack">
      <p role="status">{l.loaded(result.stats.rows, result.events.length)}</p>
      {result.warnings.length > 0 && (
        <details open>
          <summary>
            {tr.warnings} ({result.warnings.length})
          </summary>
          <WarningRows
            warnings={state.status === 'done' ? state.result.warnings : result.warnings}
            lang={lang}
            saved={state.status === 'done'}
          />
        </details>
      )}
      {result.events.length > 0 && (
        <details>
          <summary>{l.evidence}</summary>
          <ul>
            {result.events.map((e) => {
              if (
                e.kind !== 'external_deposit' &&
                e.kind !== 'external_withdrawal' &&
                e.kind !== 'fee'
              )
                return null;
              const leg =
                e.kind === 'external_deposit'
                  ? e.received
                  : e.kind === 'external_withdrawal'
                    ? e.sent
                    : e.fee;
              return (
                <li key={e.id}>
                  {e.timestamp} · {t(lang).tx.kinds[e.kind]} · {leg.quantity} BTC{' '}
                  <code>{e.id.split(':').slice(3).join(':')}</code>
                </li>
              );
            })}
          </ul>
        </details>
      )}
      {url && (
        <a href={url} download={file.name}>
          {l.download}
        </a>
      )}
      {result.events.length || result.warnings.length ? (
        <form action={save} className="stack">
          <label>
            {tr.account}
            <input
              name="account"
              required
              pattern="[A-Za-z0-9._\-]{1,64}"
              defaultValue={'btc-' + address.slice(-12)}
              disabled={pending}
            />
          </label>
          <div>
            <button type="submit" disabled={pending}>
              {pending ? tr.submitting : l.save}
            </button>
          </div>
        </form>
      ) : (
        <p>{l.empty}</p>
      )}
      {state.status === 'done' && (
        <p className="notice good" role="status">
          {l.saved}
        </p>
      )}
      {state.status === 'error' && (
        <p className="notice error" role="alert">
          {tr.errors[state.error]}{' '}
          {state.error === 'bitcoinConflict' && (
            <a href="#bitcoin-comparison">
              {lang === 'ja' ? 'スナップショットを比較' : 'Compare snapshots'}
            </a>
          )}
        </p>
      )}
    </div>
  );
}

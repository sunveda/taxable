'use client';

import { useRef, useState } from 'react';
import type { Lang } from '../../lib/i18n';
import { downloadJson } from '../../lib/download-json';
import {
  checkSavedCsv,
  compareChecksums,
  type ChecksumComparison,
  type ExchangeManifest,
} from '../../lib/exchange-manifest';

function SavedCsvCheck({ ja, manifest }: { ja: boolean; manifest: ExchangeManifest }) {
  const input = useRef<HTMLInputElement>(null);
  const revision = useRef(0);
  const [status, setStatus] = useState<'reading' | 'same' | 'different' | 'unreadable'>();
  return (
    <div>
      <label>
        {ja
          ? '保存したCSVを今回のプレビューと端末内で比較'
          : 'Compare a saved CSV with this preview locally'}
        <input
          ref={input}
          type="file"
          accept=".csv,text/csv"
          onChange={async (event) => {
            const id = ++revision.current;
            const file = event.currentTarget.files?.[0];
            if (!file) return setStatus(undefined);
            setStatus('reading');
            const result = await checkSavedCsv(manifest, file);
            if (id === revision.current) setStatus(result);
          }}
        />
      </label>
      <p role="status">
        {status === 'reading' && (ja ? 'CSVを比較中…' : 'Comparing CSV…')}
        {status === 'same' &&
          (ja
            ? '保存したCSVは今回のプレビューのCSVとバイト単位で一致しました。'
            : 'The saved CSV matches this preview byte for byte.')}
        {status === 'different' &&
          (ja
            ? '保存したCSVは今回のプレビューのCSVと異なります。改行や文字コードも確認してください。'
            : 'The saved CSV differs from this preview. Check line endings and encoding too.')}
        {status === 'unreadable' &&
          (ja
            ? 'CSVを確認できませんでした。ファイルを選び直してください。'
            : 'Could not check the CSV. Select the file again.')}
      </p>
      {status && (
        <button
          type="button"
          onClick={() => {
            ++revision.current;
            setStatus(undefined);
            if (input.current) {
              input.current.value = '';
              input.current.focus();
            }
          }}
        >
          {ja ? 'CSVの比較をクリア' : 'Clear CSV comparison'}
        </button>
      )}
    </div>
  );
}

export function ExchangeChecksums({
  lang,
  manifest,
  disabled,
}: {
  lang: Lang;
  manifest: ExchangeManifest | null;
  disabled: boolean;
}) {
  const ja = lang === 'ja';
  const [failed, setFailed] = useState(false);
  const [result, setResult] = useState<ChecksumComparison | 'reading' | 'invalid'>();
  const selection = useRef(0);
  if (!manifest)
    return (
      <p className="small">
        {ja
          ? 'このブラウザではチェックサムを作成できませんでした。'
          : 'Checksums could not be created in this browser.'}
      </p>
    );
  return (
    <details>
      <summary>{ja ? '元のページとCSVのチェックサム' : 'Source page and CSV checksums'}</summary>
      <p className="small">
        {ja
          ? '各ページを選択順に記録し、生成したCSVとともにバイト数とSHA-256を保存します。比較用の履歴CSVは含みません。原本と一緒に非公開で保管してください。一致しても出所や履歴の完全性は保証されません。'
          : 'Save byte counts and SHA-256 checksums for each page in selection order and the generated CSV. The optional history CSV is excluded. Keep this file private with the originals. A match cannot establish origin or completeness.'}
      </p>
      <button
        type="button"
        className="secondary"
        disabled={disabled}
        onClick={() => {
          try {
            downloadJson('svdt-' + manifest.source + '-checksums.json', manifest);
            setFailed(false);
          } catch {
            setFailed(true);
          }
        }}
      >
        {ja ? 'チェックサムを保存（JSON）' : 'Download checksums (JSON)'}
      </button>
      {failed && <p role="alert">{ja ? '保存できませんでした。' : 'Could not save checksums.'}</p>}
      <SavedCsvCheck key={manifest.csv.sha256} ja={ja} manifest={manifest} />
      <label>
        {ja ? '以前保存したチェックサムと端末内で比較' : 'Compare a previous checksum file locally'}
        <input
          type="file"
          accept=".json,application/json"
          onChange={async (e) => {
            const id = ++selection.current;
            const file = e.currentTarget.files?.[0];
            if (!file) return setResult(undefined);
            setResult('reading');
            const comparison = await compareChecksums(manifest, file);
            if (id === selection.current) setResult(comparison ?? 'invalid');
          }}
        />
      </label>
      <div role="status" aria-atomic="true">
        {result === 'reading' && (ja ? '比較中…' : 'Comparing…')}
        {result === 'invalid' &&
          (ja
            ? '同じ取引所の変更していないチェックサムファイルを選んでください。'
            : 'Select an unedited checksum download from this exchange.')}
        {typeof result === 'object' && (
          <>
            <p>
              {result.pages === 'same'
                ? ja
                  ? 'すべての元のページが一致しました。'
                  : 'All source pages match.'
                : ja
                  ? '最初に異なる元のページは' + result.firstDifference + 'です。'
                  : 'First differing source page is ' + result.firstDifference + '.'}
            </p>
            <p>
              {result.csvMatches
                ? ja
                  ? '生成したCSVが一致しました。'
                  : 'Generated CSV matches.'
                : ja
                  ? '生成したCSVは異なります。'
                  : 'Generated CSV differs.'}
            </p>
          </>
        )}
      </div>
      {typeof result === 'object' && result.pages === 'different' && (
        <details>
          <summary>{ja ? 'すべてのページの差分を確認' : 'Review all page differences'}</summary>
          <p>
            {ja
              ? `保存時 ${result.savedCount}ページ・今回 ${result.currentCount}ページ`
              : `Saved pages ${result.savedCount} · Current pages ${result.currentCount}`}
          </p>
          <p className="small">
            {ja
              ? '選択順のページ番号です。同じ位置で一致するものを優先し、残りは同じ内容のページを順に1回ずつ対応させます。'
              : 'Pages are numbered in selection order. Same-position matches come first. Remaining identical copies are paired once each in order.'}
          </p>
          {result.elsewhere.length > 0 && (
            <>
              <strong>{ja ? '別の位置で一致' : 'Matches at other positions'}</strong>
              <ul>
                {result.elsewhere.map((pair) => (
                  <li key={pair.current}>
                    {ja
                      ? `今回の${pair.current}ページ目と保存時の${pair.saved}ページ目`
                      : `Current page ${pair.current} matches saved page ${pair.saved}`}
                  </li>
                ))}
              </ul>
            </>
          )}
          {result.savedOnly.length > 0 && (
            <p>
              <strong>{ja ? '保存時のみのページ' : 'Unmatched saved pages'}</strong>
              {' · '}
              {result.savedOnly.join(ja ? '、' : ', ')}
            </p>
          )}
          {result.currentOnly.length > 0 && (
            <p>
              <strong>{ja ? '今回のみのページ' : 'Unmatched current pages'}</strong>
              {' · '}
              {result.currentOnly.join(ja ? '、' : ', ')}
            </p>
          )}
        </details>
      )}
    </details>
  );
}

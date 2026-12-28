import { useId } from 'react';
import { reviewCounts } from '../../lib/wallet-search';
import type { Lang } from '../../lib/i18n';

const copy = {
  en: {
    ether: 'Find a transaction hash, counterparty or token contract',
    solana: 'Find a signature, token account or mint (case-sensitive)',
    hint: 'Search filters only this list. Downloads and imports keep their full contents.',
    empty: 'No matches. Check your search and review filter.',
    range: (first: number, last: number, total: number) =>
      'Showing ' + (first === last ? first : first + '–' + last) + ' of ' + total,
  },
  ja: {
    ether: '取引ハッシュ・取引相手・トークンコントラクトで検索',
    solana: '署名・トークン口座・ミントで検索（大文字と小文字を区別）',
    hint: '絞り込みはこの一覧にのみ適用されます。ダウンロードと取り込みの内容は変わりません。',
    empty: '該当する取引がありません。検索語と絞り込み条件を確認してください。',
    range: (first: number, last: number, total: number) =>
      total + '件中 ' + (first === last ? first : first + '～' + last) + '件目',
  },
};

export function WalletSearch({
  lang,
  chain,
  value,
  change,
  offset,
  end,
  count,
}: {
  lang: Lang;
  chain: 'ether' | 'solana';
  value: string;
  change: (value: string) => void;
  offset: number;
  end: number;
  count: number;
}) {
  const tr = copy[lang];
  return (
    <>
      <label>
        {tr[chain]}
        <input
          type="search"
          value={value}
          onChange={(event) => change(event.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={128}
        />
      </label>
      {value.trim() && <p className="small">{tr.hint}</p>}
      <p role="status">{count ? tr.range(offset + 1, end, count) : tr.empty}</p>
    </>
  );
}

export function ReviewReasons<R extends string>({
  lang,
  entries,
  labels,
  reason,
  onChange,
}: {
  lang: Lang;
  entries: readonly { reason?: R }[];
  labels: Record<R, string>;
  reason: string;
  onChange: (reason: string) => void;
}) {
  const group = useId();
  const counts = reviewCounts(entries);
  if (!counts.size) return null;
  const options: { key: string; count: number; label: string }[] = [...counts].map(
    ([key, count]) => ({ key, count, label: labels[key] }),
  );
  const total = options.reduce((sum, item) => sum + item.count, 0);
  if (options.length > 1)
    options.unshift({
      key: '',
      label: lang === 'ja' ? 'すべての理由' : 'All reasons',
      count: total,
    });
  return (
    <fieldset className="wallet-reasons">
      <legend>{lang === 'ja' ? '確認が必要な理由' : 'Reason for review'}</legend>
      {options.map(({ key, label, count }) =>
        options.length === 1 ? (
          <div key={key}>
            {label} ({count})
          </div>
        ) : (
          <label key={key}>
            <input
              type="radio"
              name={group}
              value={key}
              checked={reason === key}
              onChange={() => onChange(key)}
            />
            <span>
              {label} ({count})
            </span>
          </label>
        ),
      )}
      <p className="small">
        {lang === 'ja'
          ? '件数は検索前の合計です。確認用CSVにはすべての要確認取引が含まれます。'
          : 'Counts are before search. The review CSV includes all flagged entries.'}
      </p>
    </fieldset>
  );
}

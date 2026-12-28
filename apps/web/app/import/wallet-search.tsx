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

import { useMemo, useRef, useState } from 'react';
import { selectedFailedFees, type EtherHistory } from '@svdt/importers/ether';
import { selectedSolanaFees, type SolanaHistory } from '@svdt/importers/solana';
import { formatLocalDate, localDate } from '@svdt/domain';
import type { Lang } from '../../lib/i18n';

type Source = { unit: 'ETH'; history: EtherHistory } | { unit: 'SOL'; history: SolanaHistory };
type Props = Source & { timeZone: string; lang: Lang; save: (name: string, csv: string) => void };

export function feeCalendar<T extends { timestamp: string }>(rows: readonly T[], timeZone: string) {
  const byYear = new Map<number, (T & { date: string })[]>();
  try {
    const all = rows.map((row) => {
      const local = localDate(row.timestamp, timeZone);
      const dated = { ...row, date: formatLocalDate(local) };
      const group = byYear.get(local.year);
      if (group) group.push(dated);
      else byYear.set(local.year, [dated]);
      return dated;
    });
    return { all, byYear, years: [...byYear.keys()].sort((a, b) => b - a) };
  } catch (error) {
    // The server can recognize a zone missing in an older browser's Intl data.
    if (error instanceof RangeError) return null;
    throw error;
  }
}

function displayAmount(fixed: string) {
  return fixed.replace(/0+$/, '').replace(/\.$/, '');
}

function labels(lang: Lang, unit: Source['unit']) {
  const eth = unit === 'ETH';
  return lang === 'en'
    ? {
        failedFees: (count: number) =>
          (eth ? 'Gas paid on failed transactions' : 'Fees on failed SOL transfers') +
          ' (' +
          count +
          ')',
        feeHelp: eth
          ? 'Choose the execution fees to import separately. These failures have matching receipts and were sent by this wallet. The attempted ETH transfers stay out. The file contains public transaction hashes.'
          : 'The wallet debit matches the reported fee. Choose fees to import separately. The CSV includes public signatures and omits attempted payments.',
        feeSelection: (count: number, total: string) => count + ' selected · ' + total + ' ' + unit,
        year: 'Fee year',
        yearHelp:
          'Changing the year clears your selection and confirmation. CSV timestamps stay in UTC.',
        yearCount: (year: number | null, count: number) =>
          (year ?? 'All years') + ' (' + count + ')',
        unavailable:
          'This browser cannot display the report time zone. Try another browser to export fees.',
        feeAll: 'Select all fees on all pages',
        feeNone: 'Clear fee selection',
        feeConfirm: eth
          ? 'I checked this mainnet wallet and the selected receipts. I have not already recorded these fees.'
          : 'I checked the mainnet wallet, finality and fees. I have not already recorded these fees.',
        feeSave: 'Download selected fees (.csv)',
        feeSource: (page: number, row: number) => 'Receipt file ' + page + ' · reply ' + row,
        position: (p: number, r: number) =>
          'File ' + p + (eth ? ' · transaction ' : ' · reply ') + r,
        slot: (s: string) => 'Slot ' + s,
        range: (a: number, b: number, n: number) => a + '–' + b + ' of ' + n,
        next: 'Next',
        previous: 'Previous',
      }
    : {
        failedFees: (count: number) =>
          (eth ? '失敗した取引のガス代' : '失敗したSOL送金の手数料') + '（' + count + '件）',
        feeHelp: eth
          ? 'このウォレットから送信し、レシートと一致した失敗取引の実行手数料を選択してください。別途取り込むCSVには公開取引ハッシュが含まれます。失敗した送金額は含まれません。'
          : 'ウォレットの減少額と記録された手数料が一致しています。別途取り込む手数料を選択してください。CSVには公開取引署名が含まれ、失敗した送金額は含まれません。',
        feeSelection: (count: number, total: string) =>
          count + '件を選択中・合計 ' + total + ' ' + unit,
        year: '手数料の対象年',
        yearHelp: '年を変更すると選択と確認が解除されます。CSVの日時はUTCのままです。',
        yearCount: (year: number | null, count: number) =>
          (year ? year + '年' : 'すべての年') + '（' + count + '件）',
        unavailable:
          'このブラウザではレポートのタイムゾーンを表示できません。別のブラウザで手数料を保存してください。',
        feeAll: '全ページの手数料を選択',
        feeNone: '手数料の選択を解除',
        feeConfirm: eth
          ? 'メインネットのウォレットと選択したレシートを確認しました。これらの手数料はまだ記録していません。'
          : 'メインネットのウォレット、確定状況、手数料を確認しました。これらの手数料はまだ記録していません。',
        feeSave: '選択した手数料をCSVで保存',
        feeSource: (page: number, row: number) => 'レシートファイル' + page + '・応答' + row,
        position: (p: number, r: number) => 'ファイル' + p + (eth ? '・取引' : '・応答') + r,
        slot: (s: string) => 'スロット' + s,
        range: (a: number, b: number, n: number) => n + '件中 ' + a + '～' + b + '件',
        next: '次へ',
        previous: '前へ',
      };
}
const pageSize = 10;

export function FailedFees({ lang, save, unit, history, timeZone }: Props) {
  const tr = labels(lang, unit);
  const rows = useMemo(
    () =>
      unit === 'ETH'
        ? history.entries.flatMap((row) =>
            row.failedFeeEth && row.receipt
              ? [
                  {
                    id: row.hash,
                    amount: row.failedFeeEth,
                    timestamp: row.timestamp,
                    page: row.page,
                    row: row.row,
                    receipt: row.receipt,
                  },
                ]
              : [],
          )
        : history.entries.flatMap((row) =>
            row.failedFeeSol
              ? [
                  {
                    id: row.signature,
                    amount: row.failedFeeSol,
                    timestamp: row.timestamp,
                    page: row.page,
                    row: row.row,
                    slot: row.slot,
                  },
                ]
              : [],
          ),
    [unit, history],
  );
  const calendar = useMemo(
    () => feeCalendar<(typeof rows)[number]>(rows, timeZone),
    [rows, timeZone],
  );
  const [year, setYear] = useState('');
  const [selected, setSelected] = useState(new Set<string>());
  const [confirmed, setConfirmed] = useState(false);
  const [offset, setOffset] = useState(0);
  const list = useRef<HTMLOListElement>(null);
  const fees = useMemo(() => {
    if (unit === 'ETH') {
      const { totalEth, ...file } = selectedFailedFees(history.entries, selected);
      return { ...file, total: totalEth };
    }
    const { totalSol, ...file } = selectedSolanaFees(history, selected);
    return { ...file, total: totalSol };
  }, [history, unit, selected]);
  if (!rows.length) return null;
  if (!calendar) return <p role="alert">{tr.unavailable}</p>;
  const eligible = year ? (calendar.byYear.get(Number(year)) ?? []) : calendar.all;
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
      <summary>{tr.failedFees(rows.length)}</summary>
      <p className="small">{tr.feeHelp}</p>
      {calendar.years.length > 1 ? (
        <>
          <label>
            {tr.year} · {timeZone}
            <select
              value={year}
              onChange={(event) => {
                choose(new Set());
                setOffset(0);
                if (list.current) list.current.scrollTop = 0;
                setYear(event.target.value);
              }}
            >
              <option value="">{tr.yearCount(null, rows.length)}</option>
              {calendar.years.map((y) => (
                <option key={y} value={y}>
                  {tr.yearCount(y, calendar.byYear.get(y)!.length)}
                </option>
              ))}
            </select>
          </label>
          <p className="small">{tr.yearHelp}</p>
        </>
      ) : (
        <p className="small">
          {tr.year} · {calendar.years[0]} · {timeZone}
        </p>
      )}
      <button
        type="button"
        className="secondary"
        disabled={selected.size === eligible.length}
        onClick={() => choose(new Set(eligible.map((row) => row.id)))}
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
          <li key={row.id}>
            <label className="confirm">
              <input
                type="checkbox"
                checked={selected.has(row.id)}
                onChange={(event) => {
                  const next = new Set(selected);
                  if (event.target.checked) next.add(row.id);
                  else next.delete(row.id);
                  choose(next);
                }}
              />{' '}
              <span className="small">{tr.position(row.page, row.row)}</span>
              <br />
              <strong>
                {displayAmount(row.amount)} {unit}
              </strong>
              <br />
              <span className="small">
                {row.date} · {timeZone}
                <br />
                {row.timestamp.slice(0, 10)} {row.timestamp.slice(11, 19)} UTC
                <br />
                {'receipt' in row
                  ? tr.feeSource(row.receipt.page, row.receipt.row)
                  : tr.slot(row.slot)}
                <br />
                <code>{row.id}</code>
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
      <p role="status">{tr.feeSelection(fees.count, displayAmount(fees.total))}</p>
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
        onClick={() =>
          save(unit === 'ETH' ? 'ethereum-failed-fees.csv' : 'solana-failed-fees.csv', fees.csv)
        }
      >
        {tr.feeSave}
      </button>
    </details>
  );
}

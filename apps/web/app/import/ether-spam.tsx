import { downloadFile } from '../../lib/download-json';
import { readRules, writeRules, planRules, maxRuleBytes } from '../../lib/ether-token-rules';
import { useMemo, useRef, useState } from 'react';
import type { EtherEntry } from '@svdt/importers/ether';
import type { Lang } from '../../lib/i18n';
import { minimumOthers, tokenEvidence, reviewTokens, type Decision } from '../../lib/ether-spam';

const copy = {
  en: {
    title: 'Review token spam',
    rules: 'Reuse manual decisions',
    privacy:
      'Load only lists you trust. The text file reveals contract IDs and your labels. It contains no wallet address, amounts or transaction hashes. Only matching contracts without a manual decision will change.',
    save: 'Save manual decisions (.txt)',
    load: 'Load a decision list (up to 1 MiB)',
    apply: 'Apply matching decisions',
    cancel: 'Discard list',
    invalid:
      'Cannot read this list. Use an unmodified Ethereum decision list up to 1 MiB with one rule per contract.',
    saveError: 'Could not save this decision list.',
    plan: (p: ReturnType<typeof planRules>) =>
      `Keep ${p.keep} · Mark as spam ${p.spam} · Already decided ${p.decided} · Outside this preview ${p.absent}`,
    done: (n: number) => `Applied ${n} decisions. Choose Auto to undo each one.`,
    help: `Auto marks incoming tokens as possible spam only if others paid, every sender also credited at least ${minimumOthers} other addresses in the same receipt and no outgoing activity was observed. Legitimate distributions can match.`,
    incomplete: 'Some transactions lack receipts. Automatic marking is off.',
    scope:
      'Local labels reset when you start another preview. All token logs stay out of the ETH CSV, pricing and reports. Receipt downloads stay unchanged.',
    count: (total: number, marked: number) => `${marked} of ${total} contracts marked as spam`,
    receipts: (n: number) => `Matched receipts: ${n}`,
    distribution: (n: number) => `Incoming only · at least ${n} other recipients per sender`,
    mixed: 'Not exclusively incoming or the wallet interacted with this contract.',
    all: 'All contracts',
    marked: 'Marked as spam',
    overrides: 'Manual decisions',
    filter: 'Show contracts',
    auto: 'Auto',
    keep: 'Keep',
    spam: 'Mark as spam',
    decision: 'Decision',
    flag: 'Possible spam',
    clear: 'Unmarked',
    inspect: 'Show transactions',
    prev: 'Previous',
    next: 'Next',
    empty: 'No matching contracts.',
  },
  ja: {
    title: 'トークンのスパム確認',
    rules: '手動判定を再利用',
    privacy:
      '信頼できるリストのみ使用してください。保存ファイルにはコントラクトIDと判定が含まれます。ウォレットアドレス、金額、取引ハッシュは含まれません。一致する未判定のコントラクトにのみ適用されます。',
    save: '手動判定を保存（.txt）',
    load: '判定リストを読み込む（1 MiBまで）',
    apply: '一致する判定を適用',
    cancel: 'リストを破棄',
    invalid:
      '読み込めません。1 MiB以下で各コントラクトに判定が1つだけある、保存時のままのイーサリアム判定リストを使用してください。',
    saveError: '判定リストを保存できませんでした。',
    plan: (p: ReturnType<typeof planRules>) =>
      `対象外 ${p.keep}件・スパム ${p.spam}件・判定済み ${p.decided}件・プレビューにないもの ${p.absent}件`,
    done: (n: number) => `${n}件の判定を適用しました。「自動」で個別に取り消せます。`,
    help: `自動判定では、他者が手数料を支払い、各送信元が同じレシート内で他にも${minimumOthers}件以上のアドレスに送り、出金などがない受取専用のトークンのみをスパム候補にします。正規の配布も該当する場合があります。`,
    incomplete: 'レシートが不足しているため自動判定は無効です。',
    scope:
      '判定はこのプレビュー内のみ有効です。トークンのログはすべてETHのCSV、価格計算、レポートの対象外です。レシートの保存内容は変わりません。',
    count: (total: number, marked: number) => `${total}件中${marked}件がスパム候補`,
    receipts: (n: number) => `一致したレシート：${n}件`,
    distribution: (n: number) => `受取のみ・各送信元から他に少なくとも${n}件の宛先`,
    mixed: '受取以外の記録があるか、このコントラクトとの取引があります。',
    all: 'すべて',
    marked: 'スパム候補',
    overrides: '手動判定',
    filter: 'コントラクトの絞り込み',
    auto: '自動',
    keep: 'スパム対象外',
    spam: 'スパムに指定',
    decision: '判定',
    flag: 'スパム候補',
    clear: '対象外',
    inspect: '取引を表示',
    prev: '前へ',
    next: '次へ',
    empty: '該当するコントラクトはありません。',
  },
};
const size = 5;
export function EtherSpam({
  entries,
  validate,
  lang,
  inspect,
}: {
  entries: EtherEntry[];
  validate: () => boolean;
  lang: Lang;
  inspect: (asset: string) => void;
}) {
  const tr = copy[lang];
  const tokens = useMemo(() => tokenEvidence(entries), [entries]);
  const [choices, setChoices] = useState(new Map<string, Decision>());
  const [filter, setFilter] = useState('all');
  const [start, setStart] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const [loaded, setLoaded] = useState<{ file: File; rules: ReturnType<typeof readRules> }>();
  const [invalid, setInvalid] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [applied, setApplied] = useState(0);
  const plan = loaded && planRules(loaded.rules, tokens, choices);
  async function load(file?: File) {
    setInvalid(false);
    setLoaded(undefined);
    setApplied(0);
    if (!file) return;
    try {
      if (file.size > maxRuleBytes) throw new Error('size');
      const rules = readRules(await file.arrayBuffer());
      if (input.current?.files?.[0] === file) setLoaded({ file, rules });
    } catch {
      if (input.current?.files?.[0] === file) setInvalid(true);
    }
  }
  function discard() {
    if (input.current) input.current.value = '';
    setLoaded(undefined);
  }
  function save() {
    setSaveError(false);
    if (!validate()) return;
    try {
      downloadFile(
        'ethereum-token-rules.txt',
        new Blob([writeRules(choices)], { type: 'text/plain;charset=utf-8' }),
      );
    } catch {
      setSaveError(true);
    }
  }
  if (!tokens.length) return null;
  const rows = reviewTokens(tokens, choices);
  const flagged = rows.filter((row) => row.spam);
  const visible =
    filter === 'all'
      ? rows
      : filter === 'marked'
        ? flagged
        : rows.filter((row) => row.decision !== 'auto');
  const offset = Math.min(start, Math.max(0, Math.floor((visible.length - 1) / size) * size));
  return (
    <details className="ether-spam">
      <summary>
        {tr.title} · {tr.count(rows.length, flagged.length)}
      </summary>
      {!tokens[0]?.complete && (
        <p>
          <strong>{tr.incomplete}</strong>
        </p>
      )}
      <p>{tr.help}</p>
      <p className="small">{tr.scope}</p>
      <details>
        <summary>{tr.rules}</summary>
        <p className="small">{tr.privacy}</p>
        <button type="button" className="secondary" disabled={!choices.size} onClick={save}>
          {tr.save}
        </button>
        {saveError && <p role="alert">{tr.saveError}</p>}
        <label>
          {tr.load}
          <input
            type="file"
            accept=".txt"
            ref={input}
            onChange={(e) => void load(e.currentTarget.files?.[0])}
          />
        </label>
        {invalid && <p role="alert">{tr.invalid}</p>}
        {loaded && plan && (
          <>
            <p role="status">{tr.plan(plan)}</p>
            <button
              type="button"
              disabled={!plan.additions.size}
              onClick={() => {
                if (input.current?.files?.[0] !== loaded.file || !validate()) return;
                setChoices(new Map([...choices, ...plan.additions]));
                setStart(0);
                setFilter('overrides');
                setApplied(plan.additions.size);
                discard();
              }}
            >
              {tr.apply}
            </button>
            <button type="button" className="secondary" onClick={discard}>
              {tr.cancel}
            </button>
          </>
        )}
        {applied > 0 && <p role="status">{tr.done(applied)}</p>}
      </details>
      <label>
        {tr.filter}
        <select
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setStart(0);
          }}
        >
          {(['all', 'marked', 'overrides'] as const).map((key) => (
            <option key={key} value={key}>
              {tr[key]}
            </option>
          ))}
        </select>
      </label>
      <p role="status">
        {visible.length
          ? `${offset + 1}–${Math.min(offset + size, visible.length)} / ${visible.length} · ${tr.count(rows.length, flagged.length)}`
          : tr.empty}
      </p>
      {visible.slice(offset, offset + size).map((t) => (
        <div className="movement" key={t.asset}>
          <strong>{t.spam ? tr.flag : tr.clear}</strong> · {tr.receipts(t.receipts)}
          <label>
            <code>{t.asset}</code>
            <br />
            {tr.decision}
            <select
              value={t.decision}
              onChange={(e) => {
                const value = e.target.value as Decision;
                const next = new Map(choices);
                if (value === 'auto') next.delete(t.asset);
                else next.set(t.asset, value);
                setApplied(0);
                setChoices(next);
              }}
            >
              {(['auto', 'keep', 'spam'] as const).map((key) => (
                <option key={key} value={key}>
                  {tr[key]}
                </option>
              ))}
            </select>
          </label>
          <p className="small">{t.incomingOnly ? tr.distribution(t.others) : tr.mixed}</p>
          <button type="button" className="secondary" onClick={() => inspect(t.asset)}>
            {tr.inspect}
          </button>
        </div>
      ))}
      {visible.length > size && (
        <>
          <button type="button" disabled={!offset} onClick={() => setStart(offset - size)}>
            {tr.prev}
          </button>{' '}
          <button
            type="button"
            disabled={offset + size >= visible.length}
            onClick={() => setStart(offset + size)}
          >
            {tr.next}
          </button>
        </>
      )}
    </details>
  );
}

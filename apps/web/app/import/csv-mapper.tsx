'use client';
import { useEffect, useRef, useState } from 'react';
import {
  mappingProgress,
  targets,
  validChoices,
  type MappingInput,
  type MappingResult,
} from '../../lib/csv-mapper';
import { suggestColumns } from '../../lib/csv-column-suggestions';
import { t, type Lang } from '../../lib/i18n';
import { downloadFile } from '../../lib/download-json';

import { GeneratedIdDetails, IssueDetails, IssueDownload } from './preview-check';

const copy = {
  en: {
    suggest: (n: number) => 'Review suggested columns (' + n + ')',
    explain:
      'These matches use headings only. Verify the direction, units and ID before using them. Existing choices stay as they are.',
    apply: 'Apply suggested columns',
    applied: 'Suggestions applied. Review each choice before checking the rows.',
    undo: 'Undo suggested columns',
    progress: (mapped: number, omitted: number, pending: number) =>
      'Mapped ' + mapped + ' · Left out ' + omitted + ' · Unassigned ' + pending,
    missing: 'Required fields still missing',
    jump: 'Go to first unassigned column',
    report:
      'Fix the original CSV or change the mapping, then check again. All line numbers refer to the original file.',
    repeated:
      'Each repeated ID is compared with its first occurrence. Up to five examples are shown per group. Resolve all repeats before converting.',
    widthDownload: (count: number) =>
      'Download rows with the wrong column count (' + count + ', CSV)',
    title: 'Map columns from another CSV',
    about:
      'For files with different headings but the same values as the template. Use a comma-separated CSV with headings first. Only the headings are displayed. This tool runs locally and saves nothing to the ledger.',
    source: 'Original CSV for mapping',
    recipe: 'Load a saved mapping (JSON)',
    instructions:
      'Choose each destination once or explicitly leave out a column. Map timestamp and type. Use the type names in the template guide, such as deposit or trade. Amounts, dates and transaction types are not converted.',
    loaded: 'Mapping loaded. Review every choice before checking.',
    none: 'Choose a field',
    skip: 'Leave out',
    run: 'Check mapped rows',
    busy: 'Checking locally…',
    download: 'Download mapped CSV',
    save: 'Save mapping (JSON)',
    privacy:
      'The CSV contains private transaction data. Keep both the original and the mapped file. To import, choose the mapped CSV in the upload form and check it first. The receipt will refer to the mapped file.',
    reuse:
      'Reuse the mapping with the same headings in the same order. It contains field choices and a heading checksum.',
    noRecipe: 'Mapping downloads need a browser with Web Crypto.',
    close: 'Clear and close mapper',
    summary: 'Mapping checked',
    lineGuide: 'Download line guide (CSV)',
    guideHint:
      'Match each original row to its line in the mapped CSV. A zero count means the row was skipped. Separate withdrawal fees are included in candidate totals.',
    fees: (n: number) => 'Separate withdrawal fees included: ' + n,
    sourceLine: 'Original CSV',
    size: 'Choose a nonempty CSV up to 4 MB.',
    encoding: 'Use valid UTF-8 or Shift_JIS.',
    header:
      'Use up to 64 distinct, nonempty headings of at most 120 characters. Do not map an exported ledger or a previously mapped file.',
    empty: 'Include a heading row and at least one transaction.',
    width:
      'The number of fields differs from the heading row. Check delimiters and missing fields.',
    quotes: 'Check the quotation marks on this row.',
    choices: 'Map timestamp and type once each. Resolve all remaining columns.',
    invalid: 'Review the field choices and source values against the template.',
    repeat: 'Repeated transaction ID. Check the ID column and any separate fee rows.',
    recipeError:
      'This mapping is invalid or belongs to different headings. Check the file and column order.',
    output:
      'The mapped CSV exceeds 4 MB. Split the original file into smaller batches with the same headings.',
    failed: 'Could not finish the local check or download. Try again.',
  },
  ja: {
    suggest: (n: number) => '列の対応候補を確認（' + n + '件）',
    explain:
      '見出しだけを使って候補を選びました。送付と受取の方向、単位、IDをご確認ください。選択済みの列は変更しません。',
    apply: '列の対応候補を適用',
    applied: '候補を適用しました。行の確認に進む前に各列の対応をご確認ください。',
    undo: '候補の適用を取り消す',
    progress: (mapped: number, omitted: number, pending: number) =>
      '対応済み ' + mapped + '列・除外 ' + omitted + '列・未設定 ' + pending + '列',
    missing: '未設定の必須項目',
    jump: '最初の未設定列へ移動',
    report:
      '元のCSVまたは列の対応を修正し、もう一度確認してください。行番号はすべて元のCSVのものです。',
    repeated:
      '重複したIDは初出の行と比較します。各グループの先頭5件まで表示します。変換するにはすべての重複を解消してください。',
    widthDownload: (count: number) => '列数が異なる行の一覧をダウンロード（' + count + '件、CSV）',
    title: '別のCSVの列を対応付ける',
    about:
      '見出しが異なり、値の形式がテンプレートと同じ場合に使えます。先頭行が見出しのカンマ区切りCSVを選びます。表示は見出しのみです。処理は端末内で行い、台帳には保存しません。',
    source: '対応付ける元のCSV',
    recipe: '保存した列の対応を読み込む（JSON）',
    instructions:
      '各列の対応先を重複せずに選ぶか、除外してください。timestamp と type は必須です。type には deposit や trade など、テンプレートの説明にある値を使います。金額・日付・取引種別の値は変換しません。',
    loaded: '列の対応を読み込みました。確認する前に各列を見直してください。',
    none: '対応先を選択',
    skip: '除外する',
    run: '対応付けた行を確認',
    busy: '端末内で確認中…',
    download: '対応付けたCSVをダウンロード',
    save: '列の対応を保存（JSON）',
    privacy:
      'CSVには個人の取引情報が含まれます。元のファイルも保管してください。取り込むには、上のフォームで対応付けたCSVを選んで確認します。取り込み履歴には対応付けたファイルが記録されます。',
    reuse:
      '同じ見出しが同じ順番で並ぶCSVに再利用できます。保存内容は列の対応と見出しのチェックサムです。',
    noRecipe: '列の対応を保存するには Web Crypto が使えるブラウザが必要です。',
    close: '消去して閉じる',
    summary: '対応付けた行の確認結果',
    lineGuide: '行番号の対応表をダウンロード（CSV）',
    guideHint:
      '元の各行と変換後のCSVの行番号を照合できます。取引候補が0件の行はスキップされています。別取引として生成された出庫手数料も取引候補数に含まれます。',
    fees: (n: number) => 'うち別取引として生成された出庫手数料 ' + n + '件',
    sourceLine: '元のCSV',
    size: '空ではない4MB以下のCSVを選んでください。',
    encoding: 'UTF-8 または Shift_JIS のファイルを選んでください。',
    header:
      '見出しは64列以内で、それぞれ120文字以内とし、空欄や重複を避けてください。台帳の出力や変換済みのCSVは対象外です。',
    empty: '見出しと1件以上の取引が必要です。',
    width: '見出しと列数が異なります。区切り文字と欠けた列を確認してください。',
    quotes: 'この行の引用符を確認してください。',
    choices: 'timestamp と type を各1回選び、残りの列も選択してください。',
    invalid: 'テンプレートを参照し、列の対応と元の値を確認してください。',
    repeat: '取引IDが重複しています。ID列と個別の手数料行を確認してください。',
    recipeError: '列の対応が無効か、見出しが一致しません。ファイルと列の順番を確認してください。',
    output: '変換後のCSVが4MBを超えています。同じ見出しで元のCSVを分割してください。',
    failed: '端末内での確認またはダウンロードができませんでした。もう一度お試しください。',
  },
};

export function CsvMapper({ lang }: { lang: Lang }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="import-guide">
      {open ? (
        <Mapper lang={lang} close={() => setOpen(false)} />
      ) : (
        <button type="button" className="secondary" onClick={() => setOpen(true)}>
          {copy[lang].title}
        </button>
      )}
    </div>
  );
}

function Mapper({ lang, close }: { lang: Lang; close: () => void }) {
  const tr = copy[lang],
    imp = t(lang).importPage;
  const source = useRef<HTMLInputElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const worker = useRef<Worker | null>(null);
  const [busy, setBusy] = useState(false);
  const [columns, setColumns] = useState<Extract<MappingResult, { kind: 'columns' }>>();
  const [result, setResult] = useState<Exclude<MappingResult, { kind: 'columns' }>>();
  const progress = columns && mappingProgress(columns.choices);
  const suggestions = columns ? suggestColumns(columns.headings, columns.choices) : [];
  const [beforeSuggestions, setBeforeSuggestions] = useState<string[]>();
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(
    () => () => {
      worker.current?.terminate();
      worker.current = null;
    },
    [],
  );
  function changeChoices(choices: string[], previous?: string[]) {
    if (!columns) return;
    setColumns({ ...columns, choices });
    setBeforeSuggestions(previous);
    setResult(undefined);
    setFailed(false);
    setLoaded(false);
  }

  function run(input: MappingInput) {
    if (input.action !== 'convert') setBeforeSuggestions(undefined);
    worker.current?.terminate();
    setResult(undefined);
    setFailed(false);
    setLoaded(false);
    setBusy(true);
    // Never let a rejected recipe leave a previous mapping ready to submit.
    if (input.action === 'load' && columns)
      setColumns({ ...columns, choices: columns.headings.map(() => '') });
    try {
      const task = new Worker(new URL('./mapper.worker.ts', import.meta.url), { type: 'module' });
      worker.current = task;
      const finish = (value: MappingResult) => {
        if (worker.current !== task) return;
        task.terminate();
        worker.current = null;
        setBusy(false);
        if (value.kind === 'columns') {
          setColumns(value);
          setLoaded(input.action === 'load');
        } else setResult(value);
      };
      task.onmessage = ({ data }: MessageEvent<MappingResult>) => finish(data);
      task.onerror = task.onmessageerror = () => finish({ kind: 'error', reason: 'failed' });
      task.postMessage(input);
    } catch {
      worker.current?.terminate();
      worker.current = null;
      setBusy(false);
      setResult({ kind: 'error', reason: 'failed' });
    }
  }
  function download(name: string, data: Blob) {
    try {
      downloadFile(name, data);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }
  return (
    <section className="card column-mapper" aria-label={tr.title}>
      <h3>{tr.title}</h3>
      <p className="small">{tr.about}</p>
      <label>
        {tr.source}
        <input
          type="file"
          accept=".csv,text/csv"
          ref={source}
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            setColumns(undefined);
            setBeforeSuggestions(undefined);
            setResult(undefined);
            setLoaded(false);
            setFailed(false);
            if (file) run({ file, action: 'inspect' });
          }}
        />
      </label>
      {columns && (
        <>
          <p>
            {imp.rows(columns.rows)} · {columns.encoding}
          </p>
          <label>
            {tr.recipe}
            <input
              type="file"
              disabled={busy}
              accept=".json,application/json"
              onChange={(e) => {
                const recipe = e.target.files?.[0],
                  file = source.current?.files?.[0];
                e.target.value = '';
                if (file && recipe) run({ action: 'load', file, recipe });
              }}
            />
          </label>
          {loaded && <p role="status">{tr.loaded}</p>}
          <p className="small">{tr.instructions}</p>
          <p className="small">{imp.templateId}</p>
          {suggestions.length > 0 && (
            <details className="explain">
              <summary>{tr.suggest(suggestions.length)}</summary>
              <p className="small">{tr.explain}</p>
              <ul>
                {suggestions.map(({ index, target }) => (
                  <li key={index}>
                    <bdi>{columns.headings[index]}</bdi> → <code>{target}</code>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => {
                  const next = columns.choices.slice();
                  for (const { index, target } of suggestions) next[index] = target;
                  changeChoices(next, columns.choices);
                }}
              >
                {tr.apply}
              </button>
            </details>
          )}
          {beforeSuggestions && (
            <>
              <p role="status">{tr.applied}</p>
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => changeChoices(beforeSuggestions)}
              >
                {tr.undo}
              </button>
            </>
          )}
          <div className="mapping-grid" ref={grid}>
            {columns.headings.map((heading, i) => (
              <label key={i}>
                <bdi>{heading}</bdi>
                <select
                  disabled={busy}
                  value={columns.choices[i]}
                  onChange={(e) => {
                    const choices = columns.choices.slice();
                    choices[i] = e.target.value;
                    changeChoices(choices);
                  }}
                >
                  <option value="">{tr.none}</option>
                  <option value="skip">{tr.skip}</option>
                  {targets.map((name) => (
                    <option
                      key={name}
                      value={name}
                      disabled={columns.choices[i] !== name && columns.choices.includes(name)}
                    >
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          {progress && (
            <>
              <p className="small" role="status" aria-atomic="true">
                {tr.progress(progress.mapped, progress.omitted, progress.pending)}
                {progress.missing.length > 0 && (
                  <>
                    <br />
                    {tr.missing} · <strong>{progress.missing.join(', ')}</strong>
                  </>
                )}
              </p>
              {progress.pending > 0 && (
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() =>
                    grid.current?.querySelectorAll('select')[progress.firstPending]?.focus()
                  }
                >
                  {tr.jump}
                </button>
              )}
            </>
          )}
          <button
            type="button"
            disabled={busy || !validChoices(columns.choices, columns.headings.length)}
            onClick={() => {
              const file = source.current?.files?.[0];
              if (file) run({ file, action: 'convert', choices: columns.choices });
            }}
          >
            {tr.run}
          </button>
        </>
      )}
      {busy && <p role="status">{tr.busy}</p>}
      {result?.kind === 'error' && (
        <p className="notice error" role="alert">
          {result.line && (
            <strong>
              {tr.sourceLine} · {imp.line(result.line)}{' '}
            </strong>
          )}
          {result.warning && <>{imp.warningTypeNames[result.warning]} · </>}
          {tr[result.reason === 'recipe' ? 'recipeError' : result.reason]}
        </p>
      )}
      {result?.kind === 'error' && result.widthReport && (
        <IssueDownload
          file={result.widthReport.file}
          lang={lang}
          filename="svdt-column-count.csv"
          label={tr.widthDownload(result.widthReport.count)}
        />
      )}
      {result?.kind === 'error' && result.issues && (
        <>
          <p>{tr.report}</p>
          <IssueDetails result={result.issues} lang={lang} repeatHint={tr.repeated} />
        </>
      )}
      {result?.kind === 'ready' && (
        <div>
          <p role="status">
            <strong>{tr.summary}</strong> · {imp.parsedRows(result.imported)} ·{' '}
            {imp.skipped(result.skipped)} · {imp.previewEvents(result.events)}
          </p>
          <GeneratedIdDetails report={result.generatedIds} lang={lang} />
          <p className="small">{tr.privacy}</p>
          <button type="button" onClick={() => download('svdt-mapped.csv', result.csv)}>
            {tr.download}
          </button>
          <p className="small">{tr.guideHint}</p>
          <p className="small">{tr.fees(result.generatedFees)}</p>
          <button
            className="secondary"
            type="button"
            onClick={() => download('svdt-line-guide.csv', result.lineGuide)}
          >
            {tr.lineGuide}
          </button>
          <p className="small">{result.recipe ? tr.reuse : tr.noRecipe}</p>
          {result.recipe && (
            <button
              className="secondary"
              type="button"
              onClick={() => result.recipe && download('svdt-mapping.json', result.recipe)}
            >
              {tr.save}
            </button>
          )}
        </div>
      )}
      {failed && (
        <p className="notice error" role="alert">
          {tr.failed}
        </p>
      )}
      <button className="secondary" type="button" onClick={close}>
        {tr.close}
      </button>
    </section>
  );
}

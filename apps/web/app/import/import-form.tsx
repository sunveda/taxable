'use client';

import Link from 'next/link';
import { ConflictDownload } from './write-details';
import { useActionState, useEffect, useMemo, useRef, useState } from 'react';
import type { ImportWarning } from '../../lib/api-types';
import { importFile, type ImportState } from '../actions';
import { t, type Lang } from '../../lib/i18n';
import { WarningRows, WARNINGS_PER_PAGE } from './warning-rows';
import { UploadFileInput } from '../upload-file-input';
import { SubmitButton } from '../submit-button';
import { TransferCheck } from './transfer-check';
import { SolanaPreview } from './solana-preview';
import { EtherPreview } from './ether-preview';
import { ReviewedFiles } from './reviewed-csv';
import { BitflyerPreview } from './bitflyer-preview';
import { KrakenPreview } from './kraken-preview';
import { CoinbasePreview } from './coinbase-preview';
import { RobinhoodPreview } from './robinhood-preview';
import { BitcoinPreview } from './bitcoin-preview';
import { GeminiWorkbook } from './gemini-workbook';
import { CsvMapper } from './csv-mapper';
import { SbiFiles } from './sbi-files';
import { PreviewCheck, type PreviewHistory } from './preview-check';

const tradeExample = {
  timestamp: '2025-01-02T10:00:00Z',
  type: 'trade',
  sent_asset: 'USD',
  sent_quantity: '1000',
  received_asset: 'BTC',
  received_quantity: '0.01',
  fee_asset: 'USD',
  fee_quantity: '5',
};

export function ImportForm({
  timeZone,
  lang,
  formats,
  accounts,
  history = null,
}: {
  lang: Lang;
  timeZone: string;
  formats: {
    id: string;
    name: string;
    requiredColumns: readonly string[];
    exactColumns?: boolean;
    verified: boolean;
  }[];
  accounts: string[];
  history?: PreviewHistory;
}) {
  const tr = t(lang).importPage;
  const [wrongSlot, setWrongSlot] = useState(false);
  const [workbookKey, setWorkbookKey] = useState(0);
  const [revision, setRevision] = useState(0);
  const guide = useRef<HTMLDetailsElement>(null);
  const earlier = useRef<HTMLInputElement>(null);
  const [hasEarlier, setHasEarlier] = useState(false);
  const clearPreview = () => setRevision((n) => n + 1);
  const form = useRef<HTMLFormElement>(null);
  const [prepared, setPrepared] = useState<string>();
  const [state, action, pending] = useActionState<ImportState, FormData>(importFile, {
    status: 'idle',
  });
  useEffect(() => {
    if (!prepared) return;
    const input = form.current?.elements.namedItem('file');
    const discard = () => {
      if (input instanceof HTMLInputElement && input.files?.[0]?.name === prepared) {
        input.value = '';
        setPrepared(undefined);
        setRevision((n) => n + 1);
      }
    };
    window.addEventListener('pagehide', discard);
    return () => window.removeEventListener('pagehide', discard);
  }, [prepared]);
  function replaceCsv(file: File, importerId = 'svdt.canonical.v1') {
    const fields = form.current?.elements;
    const target = fields?.namedItem('file');
    const format = fields?.namedItem('importerId');
    const account = fields?.namedItem('account');
    if (
      pending ||
      !(target instanceof HTMLInputElement) ||
      !(format instanceof HTMLSelectElement) ||
      !(account instanceof HTMLInputElement) ||
      !Array.from(format.options).some((o) => o.value === importerId)
    )
      throw new Error('Import form unavailable');
    const transfer = new DataTransfer();
    transfer.items.add(file);
    target.files = transfer.files;
    if (target.files?.length !== 1 || target.files[0] !== file) {
      target.value = '';
      setPrepared(undefined);
      clearPreview();
      throw new Error('File selection unavailable');
    }
    target.setCustomValidity('');
    format.value = importerId;
    setWrongSlot(false);
    setWorkbookKey((key) => key + 1);
    clearPreview();
    setPrepared(file.name);
    account.focus();
    target.scrollIntoView({ block: 'center' });
  }
  const retry = state.status === 'error' ? state : undefined;
  const selectedFormat = formats.find((format) => format.id === retry?.importerId);
  return (
    <>
      <form
        ref={form}
        action={action}
        className="stack"
        onChange={({ target }) => {
          if (
            target instanceof HTMLInputElement &&
            target.type === 'file' &&
            target.name === 'file'
          ) {
            setPrepared(undefined);
            const workbook = target.files?.[0]?.name.toLowerCase().endsWith('.xlsx') ?? false;
            if (workbook) target.value = '';
            setWrongSlot(workbook);
          } else if (target instanceof HTMLInputElement && target.accept === '.xlsx') {
            setPrepared(undefined);
            setWrongSlot(false);
          }
          if (
            (target instanceof HTMLInputElement && target.name === 'file') ||
            (target instanceof HTMLSelectElement && target.name === 'importerId')
          )
            setWorkbookKey((key) => key + 1);
          clearPreview();
        }}
        onSubmit={clearPreview}
        onReset={() => {
          setHasEarlier(false);
          setPrepared(undefined);
          setWrongSlot(false);
          setWorkbookKey((key) => key + 1);
          clearPreview();
        }}
      >
        <label>
          {tr.file}
          <UploadFileInput accept=".csv,text/csv" tooLarge={tr.errors.tooLarge} />
        </label>
        {prepared && (
          <div className="notice prepared-file" role="status">
            <strong>{prepared}</strong>{' '}
            {lang === 'ja'
              ? hasEarlier
                ? 'を選択しました。口座名と比較用ファイルを確認し、送信前にCSVを確認してください。'
                : 'を選択しました。口座名を確認し、送信前にCSVを確認してください。'
              : hasEarlier
                ? 'selected. Check the account and comparison file, then check the CSV before upload.'
                : 'selected. Check the account, then check the CSV before upload.'}
            <button
              type="button"
              className="secondary"
              disabled={pending}
              onClick={() => {
                const input = form.current?.elements.namedItem('file');
                if (input instanceof HTMLInputElement) {
                  input.value = '';
                  input.focus();
                }
                setPrepared(undefined);
                clearPreview();
              }}
            >
              {lang === 'ja' ? 'CSVの選択を解除' : 'Clear selected CSV'}
            </button>
          </div>
        )}
        <label>
          {tr.account} <span className="hint">{tr.accountHint}</span>
          <input
            key={retry?.account ?? ''}
            defaultValue={retry?.account ?? ''}
            name="account"
            required
            pattern="[A-Za-z0-9._\-]{1,64}"
            list="accounts"
            autoComplete="off"
          />
          <datalist id="accounts">
            {accounts.map((a) => (
              <option key={a} value={a} />
            ))}
          </datalist>
        </label>
        <label>
          {tr.format}
          <select
            key={selectedFormat?.id ?? ''}
            name="importerId"
            defaultValue={selectedFormat?.id ?? ''}
          >
            <option value="">{tr.auto}</option>
            {formats.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
                {f.verified ? '' : ` (${tr.unverified})`}
              </option>
            ))}
          </select>
        </label>
        {wrongSlot && <p role="alert">{tr.workbookSlot}</p>}
        <GeminiWorkbook lang={lang} key={'workbook-' + workbookKey} onReady={clearPreview} />
        <details className="explain import-guide">
          <summary>{hasEarlier ? tr.earlierSelected : tr.compareEarlier}</summary>
          <p className="small">{tr.earlierHint}</p>
          <label>
            {tr.earlierFile}
            {/* Deliberately unnamed. Only the local preview worker receives this file. */}
            <input
              ref={earlier}
              type="file"
              accept=".csv,text/csv,.xlsx"
              onChange={(event) => setHasEarlier(!!event.currentTarget.files?.length)}
            />
          </label>
          {hasEarlier && (
            <button
              className="secondary"
              type="button"
              onClick={() => {
                if (earlier.current) {
                  earlier.current.value = '';
                  earlier.current.focus();
                }
                setHasEarlier(false);
                clearPreview();
              }}
            >
              {tr.removeEarlier}
            </button>
          )}
        </details>
        <PreviewCheck
          getEarlierFile={() => earlier.current?.files?.[0]}
          key={'preview-' + revision}
          history={history}
          lang={lang}
          onUnrecognized={() => {
            if (guide.current) guide.current.open = true;
          }}
        />
        <div>
          <SubmitButton pendingLabel={tr.submitting}>{tr.submit}</SubmitButton>
        </div>
      </form>

      {state.status === 'error' ? (
        <p className="notice error" role="alert" style={{ marginTop: 16 }}>
          {state.line ? <strong>{tr.line(state.line)} · </strong> : null}
          {state.error === 'unknownFormat' && selectedFormat
            ? tr.requiredHeader(selectedFormat.name, selectedFormat.requiredColumns) +
              (selectedFormat.exactColumns ? ' ' + tr.exactHeaderHint : '')
            : tr.errors[state.error]}
          {state.detail ? <span className="small"> ({state.detail})</span> : null}
        </p>
      ) : null}

      <TransferCheck lang={lang} formats={formats} />
      <ReviewedFiles.Provider value={{ lang, pending, choose: replaceCsv }}>
        <CsvMapper lang={lang} />
        <CsvMapper lang={lang} staking />
        <SbiFiles lang={lang} />
        <CoinbasePreview lang={lang} />
        <KrakenPreview lang={lang} />
        <BitflyerPreview lang={lang} />
        <RobinhoodPreview lang={lang} />
        <BitcoinPreview lang={lang} />
        <EtherPreview lang={lang} timeZone={timeZone} />
        <SolanaPreview lang={lang} timeZone={timeZone} />
      </ReviewedFiles.Provider>
      <details
        ref={guide}
        className="explain import-guide"
        key={state.status === 'error' ? state.error : 'guide'}
        open={state.status === 'error' && state.error === 'unknownFormat' && !selectedFormat}
      >
        <summary>{tr.templateGuide}</summary>
        <p>
          <a href="/templates/svdt-canonical-v1.csv" download>
            {tr.downloadTemplate}
          </a>
        </p>
        <p>{tr.templateInstructions}</p>
        <p>{tr.templateId}</p>
        <dl>
          {Object.entries(tr.templateTypes).map(([type, description]) => (
            <div key={type}>
              <dt>
                <code>{type}</code>
              </dt>
              <dd>{description}</dd>
            </div>
          ))}
        </dl>
        <div className="table-wrap">
          <table>
            <caption>{tr.tradeExample}</caption>
            <tbody>
              {Object.entries(tradeExample).map(([column, value]) => (
                <tr key={column}>
                  <th scope="row">
                    <code>{column}</code>
                  </th>
                  <td>{value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>{tr.exampleAccount}</p>
      </details>

      {state.status === 'done' ? (
        <div style={{ marginTop: 20 }} role="status">
          <h2>{tr.result}</h2>
          <p>
            <strong>{state.result.importer.name}</strong>{' '}
            {state.result.importer.status === 'verified' ? null : (
              <span className="badge warn">{tr.unverified}</span>
            )}
          </p>
          <p className="row">
            <span className="badge">{tr.rows(state.result.stats.rows)}</span>
            <span className="badge">{tr.parsedRows(state.result.stats.imported)}</span>
            <span className={state.result.upserted ? 'badge good' : 'badge'}>
              {tr.savedTransactions(state.result.upserted)}
            </span>
            <span className="badge">{tr.skipped(state.result.stats.skipped)}</span>
          </p>
          <p>
            <Link
              href={{ pathname: '/transactions', query: { account: state.account } }}
              prefetch={false}
            >
              {tr.accountTransactions(state.account)}
            </Link>
          </p>
          {state.result.importer.status === 'unverified' ? (
            <p className="notice warn small">{tr.unverifiedNote}</p>
          ) : null}
          {state.result.skippedWithdrawalPairs > 0 && (
            <p className="notice warn">
              {tr.skippedWithdrawalPairs(state.result.skippedWithdrawalPairs)}
            </p>
          )}
          {state.result.supersededWithdrawalFees > 0 ? (
            <p>{tr.supersededWithdrawalFees(state.result.supersededWithdrawalFees)}</p>
          ) : null}
          {state.result.hasConflictReport && (
            <p className="small">
              <ConflictDownload importId={state.result.importId} lang={lang} /> {tr.conflictGuide}
            </p>
          )}
          {state.result.conflicts.length ? (
            <ConflictList
              key={state.result.importId}
              conflicts={state.result.conflicts}
              lang={lang}
            />
          ) : null}
          {state.result.warnings.length ? (
            <WarningList
              key={state.result.importId}
              importId={state.result.importId}
              warnings={state.result.warnings}
              account={state.account}
              lang={lang}
            />
          ) : null}
        </div>
      ) : null}
    </>
  );
}

const CONFLICTS_PER_PAGE = 50;

function ConflictList({ conflicts, lang }: { conflicts: string[]; lang: Lang }) {
  const tr = t(lang).importPage;
  const ids = useMemo(() => Array.from(new Set(conflicts)), [conflicts]);
  const [page, setPage] = useState(0);
  const start = page * CONFLICTS_PER_PAGE;
  const end = Math.min(start + CONFLICTS_PER_PAGE, ids.length);
  return (
    <details className="notice warn small">
      <summary>{tr.conflicts(conflicts.length)}</summary>
      <p>{tr.conflictingIds(start + 1, end, ids.length)}</p>
      <ul>
        {ids.slice(start, end).map((eventId) => (
          <li key={eventId} style={{ overflowWrap: 'anywhere' }}>
            <Link href={{ pathname: '/transactions', query: { eventId } }} prefetch={false}>
              {eventId}
            </Link>
          </li>
        ))}
      </ul>
      {ids.length > CONFLICTS_PER_PAGE && (
        <div className="row">
          <button
            type="button"
            className="secondary"
            disabled={page === 0}
            onClick={() => setPage(page - 1)}
          >
            {tr.previousPage}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={end === ids.length}
            onClick={() => setPage(page + 1)}
          >
            {tr.nextPage}
          </button>
        </div>
      )}
    </details>
  );
}

function WarningList({
  importId,
  warnings,
  account,
  lang,
}: {
  importId: string;
  warnings: ImportWarning[];
  account: string;
  lang: Lang;
}) {
  const tr = t(lang).importPage;
  const [page, setPage] = useState(0);
  const [code, setCode] = useState('');
  const [onlyEarlierEntries, setOnlyEarlierEntries] = useState(false);
  const linkedWarnings = useMemo(
    () => warnings.filter((warning) => warning.previousEventIds?.length),
    [warnings],
  );
  const candidates = onlyEarlierEntries ? linkedWarnings : warnings;
  const counts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const warning of candidates) counts.set(warning.code, (counts.get(warning.code) ?? 0) + 1);
    return counts;
  }, [candidates]);
  const visibleWarnings = code ? candidates.filter((warning) => warning.code === code) : candidates;
  const names = new Map<string, string>(Object.entries(tr.warningTypeNames));
  const start = page * WARNINGS_PER_PAGE;
  const end = Math.min(start + WARNINGS_PER_PAGE, visibleWarnings.length);
  const first = visibleWarnings[start];
  const savedCode = names.has(code) ? code : '';
  // Saved receipts can filter by type. Their row numbers also count unlinked warnings.
  const savedWarnings = savedCode
    ? warnings.filter((warning) => warning.code === savedCode)
    : warnings;
  const savedIndex = first ? savedWarnings.indexOf(first) : -1;
  const savedQuery = new URLSearchParams({
    page: String(Math.floor(savedIndex / WARNINGS_PER_PAGE) + 1),
  });
  if (savedCode) savedQuery.set('code', savedCode);
  return (
    <>
      <h3>{tr.warnings}</h3>
      {linkedWarnings.length > 0 && linkedWarnings.length < warnings.length && (
        <label className="row">
          <input
            type="checkbox"
            checked={onlyEarlierEntries}
            onChange={(event) => {
              const linkedOnly = event.target.checked;
              setOnlyEarlierEntries(linkedOnly);
              if (linkedOnly && !linkedWarnings.some((warning) => warning.code === code))
                setCode('');
              setPage(0);
            }}
          />
          {tr.onlyEarlierEntryWarnings(linkedWarnings.length)}
        </label>
      )}
      {(counts.size > 1 || code) && (
        <label>
          {tr.warningType}
          <select
            value={code}
            onChange={(event) => {
              setCode(event.target.value);
              setPage(0);
            }}
          >
            <option value="">{tr.warningTypeCount(tr.allWarningTypes, candidates.length)}</option>
            {Array.from(counts, ([value, count]) => (
              <option key={value} value={value}>
                {tr.warningTypeCount(names.get(value) ?? value, count)}
              </option>
            ))}
          </select>
        </label>
      )}
      {visibleWarnings.length > WARNINGS_PER_PAGE && (
        <div className="row">
          <button
            type="button"
            className="secondary"
            disabled={page === 0}
            onClick={() => setPage(page - 1)}
          >
            {tr.previousWarnings}
          </button>
          <span>{tr.warningRange(start + 1, end, visibleWarnings.length)}</span>
          <button
            type="button"
            className="secondary"
            disabled={end === visibleWarnings.length}
            onClick={() => setPage(page + 1)}
          >
            {tr.nextWarnings}
          </button>
        </div>
      )}
      {first && savedIndex >= 0 && (
        <p>
          <a
            href={`/import/warnings/${encodeURIComponent(importId)}?${savedQuery}#warning-${savedIndex + 1}`}
            target="_blank"
            rel="noopener"
          >
            {tr.openSavedWarning(first.line)}
          </a>
        </p>
      )}
      <WarningRows
        importId={importId}
        warnings={visibleWarnings.slice(start, end)}
        account={account}
        lang={lang}
      />
    </>
  );
}

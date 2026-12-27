'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { readWalletPages } from '../../lib/wallet-pages';
type Issue<Code extends string> = {
  error: Code | 'files' | 'page' | 'failed' | 'changed';
  page?: number;
  row?: number;
};
type Props<History extends object, Code extends string> = {
  tr: {
    title: string;
    lookup?: {
      enable: string;
      offline: string;
      help: string;
      consent: string;
      action: string;
      progress: (current: number, total: number) => string;
    };
    help: string;
    optional?: string;
    privacy: string;
    wallet: string;
    files: string;
    preview: string;
    close: string;
    busy: string;
    position: (page: number, row?: number) => string;
    errors: Record<Issue<Code>['error'], string>;
  };
  className: string;
  createWorker: () => Worker;
  children: (history: History, address: string, validate: () => boolean) => ReactNode;
};
export function WalletPreview<History extends object, Code extends string>(
  props: Props<History, Code>,
) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const clear = () => setOpen(false);
    window.addEventListener('pagehide', clear);
    return () => window.removeEventListener('pagehide', clear);
  }, []);
  return (
    <div className="import-guide">
      {open ? (
        <Panel {...props} close={() => setOpen(false)} />
      ) : (
        <button type="button" className="secondary" onClick={() => setOpen(true)}>
          {props.tr.title}
        </button>
      )}
    </div>
  );
}
function Panel<History extends object, Code extends string>({
  tr,
  close,
  className,
  createWorker,
  children,
}: Props<History, Code> & { close: () => void }) {
  type Result = History | Issue<Code>;
  type Preview = Issue<Code> | { history: History; address: string; files: File[] };
  const owner = useRef<HTMLInputElement>(null),
    files = useRef<HTMLInputElement>(null);
  const task = useRef<Worker | null>(null);
  const [online, setOnline] = useState(false);
  const lookup = online ? tr.lookup : undefined;
  const [consent, setConsent] = useState<string>();
  const [progress, setProgress] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Preview>();
  useEffect(
    () => () => {
      task.current?.terminate();
      task.current = null;
    },
    [],
  );
  function reset() {
    task.current?.terminate();
    task.current = null;
    setConsent(undefined);
    setProgress(undefined);
    setBusy(false);
    setResult(undefined);
  }
  function matches(address: string, selected: File[]) {
    const current = files.current?.files;
    return (
      owner.current?.value === address &&
      (lookup
        ? !current
        : current?.length === selected.length &&
          selected.every((file, index) => current[index] === file))
    );
  }
  async function preview() {
    if (busy) return;
    const address = owner.current?.value ?? '';
    reset();
    if (lookup && (consent !== address || !address.trim())) return;
    const selected = Array.from(files.current?.files ?? []);
    let worker: Worker | undefined;
    try {
      worker = createWorker();
      task.current = worker;
      setBusy(true);
      function finish(value: Result) {
        if (worker !== task.current) return;
        reset();
        if (!matches(address, selected)) return setResult({ error: 'changed' });
        setResult('error' in value ? value : { history: value, address, files: selected });
      }
      worker.onmessage = ({ data }: MessageEvent<Result | { progress: number; total: number }>) => {
        if (worker !== task.current) return;
        if ('progress' in data && 'total' in data) {
          if (!matches(address, selected)) return finish({ error: 'changed' });
          if (lookup) setProgress(lookup.progress(Number(data.progress), Number(data.total)));
          return;
        }
        finish(data);
      };
      worker.onerror = worker.onmessageerror = () => finish({ error: 'failed' });
      if (lookup) {
        worker.postMessage({ owner: address, online: true });
        return;
      }
      const source = await readWalletPages(selected);
      if (worker !== task.current) return;
      if ('error' in source) return finish(source);
      worker.postMessage({ owner: address, pages: source.pages });
    } catch {
      if (worker && task.current !== worker) return;
      reset();
      setResult({ error: 'failed' });
    }
  }
  return (
    <section className={'card column-mapper ' + className} aria-label={tr.title}>
      <h3>{tr.title}</h3>
      {lookup ? (
        <p>{lookup.help}</p>
      ) : (
        <>
          <p>{tr.help}</p>
          {tr.optional && <p>{tr.optional}</p>}
          <p className="small">{tr.privacy}</p>
        </>
      )}
      <label>
        {tr.wallet}
        <input
          ref={owner}
          type="text"
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          onChange={reset}
        />
      </label>
      {lookup ? (
        <label className="confirm">
          <input
            type="checkbox"
            checked={consent !== undefined}
            disabled={busy}
            onChange={(e) => setConsent(e.target.checked ? owner.current?.value : undefined)}
          />{' '}
          {lookup.consent}
        </label>
      ) : (
        <label>
          {tr.files}
          <input
            type="file"
            accept=".json,application/json"
            multiple
            ref={files}
            onChange={reset}
          />
        </label>
      )}
      <button type="button" onClick={preview} disabled={busy || (!!lookup && !consent?.trim())}>
        {busy ? tr.busy : (lookup?.action ?? tr.preview)}
      </button>
      <button type="button" onClick={close} className="secondary">
        {tr.close}
      </button>
      {tr.lookup && (
        <button
          type="button"
          className="secondary"
          onClick={() => {
            reset();
            setOnline(!online);
          }}
        >
          {lookup ? lookup.offline : tr.lookup.enable}
        </button>
      )}
      {progress && <p role="status">{progress}</p>}
      {result &&
        ('error' in result ? (
          <p role="alert" className="notice error">
            {result.page && tr.position(result.page, result.row) + ' — '}
            {tr.errors[result.error]}
          </p>
        ) : (
          children(result.history, result.address.trim(), () => {
            if (matches(result.address, result.files)) return true;
            setResult({ error: 'changed' });
            return false;
          })
        ))}
    </section>
  );
}

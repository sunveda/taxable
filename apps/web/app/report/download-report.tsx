'use client';

import type { Statement } from '../../lib/broker-statements';
import { useEffect, useRef, useState } from 'react';

function save(url: string, filename: string) {
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
}

/** Both files are built from the response already displayed on the page. */
export function DownloadReport({
  json,
  filename,
  demo,
  label,
  packageLabel,
  packageError,
  statement,
}: {
  json: string;
  filename: string;
  demo: boolean;
  label: string;
  packageLabel: string;
  packageError: string;
  statement?: Statement;
}) {
  const files = useRef(new Map<string, string>());
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const current = new Map<string, string>();
    files.current = current;
    setBusy(false);
    setFailed(false);
    return () => {
      for (const url of current.values()) URL.revokeObjectURL(url);
      current.clear();
      files.current = new Map();
    };
  }, [json, demo, statement]);

  function downloadJson() {
    let url = files.current.get('json');
    if (!url) {
      url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      files.current.set('json', url);
    }
    save(url, filename);
  }

  async function downloadPackage() {
    const current = files.current;
    const zipName = filename.replace(/\.json$/, '-accountant.zip');
    const cached = current.get('zip');
    if (cached) return save(cached, zipName);
    setBusy(true);
    setFailed(false);
    try {
      const { accountantPackage } = await import('../../lib/accountant-package');
      const bytes = await accountantPackage(json, demo, statement);
      if (files.current !== current) return;
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
      current.set('zip', url);
      save(url, zipName);
    } catch {
      if (files.current === current) setFailed(true);
    } finally {
      if (files.current === current) setBusy(false);
    }
  }
  return (
    <>
      <div className="row">
        <button type="button" className="secondary" onClick={downloadJson}>
          {label}
        </button>
        <button
          type="button"
          className="secondary"
          disabled={busy}
          aria-busy={busy}
          onClick={downloadPackage}
        >
          {packageLabel}
        </button>
      </div>
      {failed && <p role="alert">{packageError}</p>}
    </>
  );
}

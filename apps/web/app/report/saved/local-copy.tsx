'use client';

import { useEffect, useRef, useState } from 'react';
import { snapshotIdPattern, type Calculation } from '../../../lib/api-types';
import type { t } from '../../../lib/i18n';
import {
  worksheetFiles,
  worksheetSchedules,
  type WorksheetFile,
} from '@svdt/importers/worksheet-schedules';

type Messages = ReturnType<typeof t>['report']['localCopy'];

async function verifiedBytes(id: string, signal: AbortSignal) {
  if (!snapshotIdPattern.test(id)) throw new Error('Invalid saved report ID');
  const response = await fetch('/report/saved/' + id + '/download?verify=1', {
    cache: 'no-store',
    redirect: 'error',
    signal,
  });
  if (
    response.status !== 200 ||
    response.headers.get('content-type')?.split(';')[0] !== 'application/json'
  )
    throw new Error('Saved report unavailable');
  const expected = new Uint8Array(await response.arrayBuffer());
  if (!expected.length) throw new Error('Empty saved report');
  return expected;
}

async function sameBytes(file: Blob, expected: Uint8Array) {
  if (file.size !== expected.length) return false;
  const actual = new Uint8Array(await file.arrayBuffer());
  return actual.length === expected.length && expected.every((byte, i) => byte === actual[i]);
}

export async function compareLocalCopy(id: string, file: Blob, signal: AbortSignal) {
  return sameBytes(file, await verifiedBytes(id, signal));
}

type PackageKind = 'package' | 'originals';

// Compare the container itself. Never inflate or execute anything from a local ZIP.
export async function compareAccountantZip(
  id: string,
  file: Blob,
  kind: PackageKind,
  signal: AbortSignal,
) {
  if (!snapshotIdPattern.test(id)) throw new Error('Invalid saved report ID');
  const originals = kind === 'originals';
  const url = '/report/saved/' + id + '/accountant-package' + (originals ? '?originals=1' : '');
  const filename = 'svdt-' + id + '-accountant' + (originals ? '-with-originals' : '') + '.zip';
  const response = await fetch(url, { cache: 'no-store', redirect: 'error', signal });
  if (
    response.status !== 200 ||
    response.headers.get('content-type')?.split(';')[0] !== 'application/zip' ||
    response.headers.get('content-disposition') !== 'attachment; filename="' + filename + '"'
  )
    throw new Error('Package unavailable');
  const reference = new Uint8Array(await response.arrayBuffer());
  if (!reference.length) throw new Error('Empty package');
  if (file.size !== reference.length) return false;
  // Bound reads of the selected file, even if a very large archive was selected.
  const chunk = 1024 * 1024;
  for (let start = 0; start < reference.length; start += chunk) {
    signal.throwIfAborted();
    if (
      !(await sameBytes(file.slice(start, start + chunk), reference.subarray(start, start + chunk)))
    )
      return false;
  }
  return true;
}

type Check = {
  name: WorksheetFile;
  result: 'same' | 'changed' | 'missing' | 'extra' | 'duplicate';
};
type Result = {
  status:
    | 'pending'
    | 'match'
    | 'different'
    | 'zipMatch'
    | 'zipDifferent'
    | 'failed'
    | 'unsupported'
    | 'unavailable'
    | 'allMatch'
    | 'review';
  checks?: Check[];
};

export async function compareWorksheetCopies(
  id: string,
  selected: File[],
  signal: AbortSignal,
): Promise<Result> {
  if (
    !selected.length ||
    selected.some((file) => !worksheetFiles.some((name) => name === file.name))
  )
    return { status: 'unsupported' };
  const reference = await verifiedBytes(id, signal);
  const report: Calculation = JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(reference),
  );
  if (report.provenance?.reportId !== id) throw new Error('Wrong saved report');
  const { files, complete } = worksheetSchedules(report);
  if (!complete) throw new Error('Incomplete worksheet');
  if (!Object.keys(files).length) return { status: 'unavailable' };
  const checks: Check[] = [];
  for (const name of worksheetFiles) {
    signal.throwIfAborted();
    const copies = selected.filter((file) => file.name === name);
    const expected = files[name];
    if (copies.length > 1) checks.push({ name, result: 'duplicate' });
    else if (expected === undefined) {
      if (copies.length) checks.push({ name, result: 'extra' });
    } else if (!copies[0]) checks.push({ name, result: 'missing' });
    else {
      const same = await sameBytes(copies[0], new TextEncoder().encode(expected));
      checks.push({ name, result: same ? 'same' : 'changed' });
    }
  }
  return {
    status: checks.every((check) => check.result === 'same') ? 'allMatch' : 'review',
    checks,
  };
}

export function LocalCopy({
  id,
  messages,
  kind = 'json',
}: {
  id: string;
  messages: Messages;
  kind?: 'json' | 'worksheets' | PackageKind;
}) {
  const worksheets = kind === 'worksheets';
  const archive = kind === 'package' || kind === 'originals';
  const labels = kind === 'json' ? messages : messages[kind];
  const active = useRef<AbortController | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<Result | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  function clear() {
    active.current?.abort();
    active.current = null;
    if (picker.current) picker.current.value = '';
    setResult(null);
  }

  async function check(files: File[]) {
    if (!files[0]) return clear();
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setResult({ status: 'pending' });
    try {
      let next: Result;
      if (archive) {
        const match = await compareAccountantZip(id, files[0], kind, controller.signal);
        next = { status: match ? 'zipMatch' : 'zipDifferent' };
      } else if (worksheets) {
        next = await compareWorksheetCopies(id, files, controller.signal);
      } else {
        const match = await compareLocalCopy(id, files[0], controller.signal);
        next = { status: match ? 'match' : 'different' };
      }
      if (!controller.signal.aborted) setResult(next);
    } catch {
      if (!controller.signal.aborted) setResult({ status: 'failed' });
    }
  }

  return (
    <details
      onToggle={(e) => {
        if (!e.currentTarget.open) clear();
      }}
    >
      <summary>{labels.title}</summary>
      <p>{labels.hint}</p>
      {worksheets && (
        <ul>
          {worksheetFiles.map((name) => (
            <li key={name}>
              <code>{name}</code>
            </li>
          ))}
        </ul>
      )}
      <label>
        {labels.pick}
        <input
          type="file"
          ref={picker}
          multiple={worksheets}
          accept={
            archive
              ? '.zip,application/zip'
              : worksheets
                ? '.csv,text/csv'
                : '.json,application/json'
          }
          onChange={(e) => void check(Array.from(e.currentTarget.files ?? []))}
        />
      </label>
      <div role="status">
        {result && <p>{messages[result.status]}</p>}
        {result?.checks && (
          <ul>
            {result.checks.map(({ name, result: state }) => (
              <li key={name}>
                <code>{name}</code> · <strong>{messages[state]}</strong>
              </li>
            ))}
          </ul>
        )}
      </div>
      {result && (
        <button
          type="button"
          onClick={() => {
            clear();
            picker.current?.focus();
          }}
        >
          {worksheets ? messages.clearFiles : messages.clear}
        </button>
      )}
    </details>
  );
}

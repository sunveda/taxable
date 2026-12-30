'use client';

import { useEffect, useRef, useState } from 'react';
import { snapshotIdPattern } from '../../../lib/api-types';
import type { t } from '../../../lib/i18n';

type Messages = ReturnType<typeof t>['report']['localCopy'];

export async function compareLocalCopy(id: string, file: Blob, signal: AbortSignal) {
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
  if (file.size !== expected.length) return false;
  const actual = new Uint8Array(await file.arrayBuffer());
  return actual.length === expected.length && expected.every((byte, i) => byte === actual[i]);
}

export function LocalCopy({ id, messages }: { id: string; messages: Messages }) {
  const active = useRef<AbortController | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<'pending' | 'match' | 'different' | 'failed' | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  function clear() {
    active.current?.abort();
    active.current = null;
    if (picker.current) picker.current.value = '';
    setStatus(null);
  }

  async function check(file: File | undefined) {
    if (!file) return clear();
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setStatus('pending');
    try {
      const same = await compareLocalCopy(id, file, controller.signal);
      if (!controller.signal.aborted) setStatus(same ? 'match' : 'different');
    } catch {
      if (!controller.signal.aborted) setStatus('failed');
    }
  }

  return (
    <details
      onToggle={(e) => {
        if (!e.currentTarget.open) clear();
      }}
    >
      <summary>{messages.title}</summary>
      <p>{messages.hint}</p>
      <label>
        {messages.pick}
        <input
          type="file"
          ref={picker}
          accept=".json,application/json"
          onChange={(e) => void check(e.currentTarget.files?.[0])}
        />
      </label>
      <p role="status">{status && messages[status]}</p>
      {status && (
        <button
          type="button"
          onClick={() => {
            clear();
            picker.current?.focus();
          }}
        >
          {messages.clear}
        </button>
      )}
    </details>
  );
}

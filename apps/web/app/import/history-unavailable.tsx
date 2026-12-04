'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { t, type Lang } from '../../lib/i18n';

export function HistoryUnavailable({ lang }: { lang: Lang }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const tr = t(lang).importPage;
  return (
    <>
      <p role="alert">{tr.historyUnavailable}</p>
      <button
        type="button"
        disabled={pending}
        onClick={() => startTransition(() => router.refresh())}
      >
        {pending ? tr.reloadingHistory : tr.retryHistory}
      </button>
    </>
  );
}

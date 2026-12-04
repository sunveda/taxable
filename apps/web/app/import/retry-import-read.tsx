'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';

export function RetryImportRead({
  message,
  retryLabel,
  pendingLabel,
}: {
  message: string;
  retryLabel: string;
  pendingLabel: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <>
      <p role="alert">{message}</p>
      <button
        type="button"
        disabled={pending}
        onClick={() => startTransition(() => router.refresh())}
      >
        {pending ? pendingLabel : retryLabel}
      </button>
    </>
  );
}

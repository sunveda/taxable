'use client';
import { useRouter } from 'next/navigation';
import { useState, useTransition, type ReactNode } from 'react';
export function SnapshotForm({
  children,
  label,
  failureMessage,
  submitAction,
}: {
  children: ReactNode;
  label: string;
  failureMessage: string;
  submitAction: (fields: FormData) => Promise<{ href: string } | { error: string }>;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState('');
  return (
    <form
      method="post"
      onSubmit={(e) => {
        e.preventDefault();
        const fields = new FormData(e.currentTarget);
        setError('');
        start(async () => {
          try {
            const result = await submitAction(fields);
            if ('error' in result) setError(result.error);
            else router.push(result.href);
          } catch {
            setError(failureMessage);
          }
        });
      }}
    >
      <fieldset disabled={pending} style={{ border: 0, padding: 0, minWidth: 0 }} className="stack">
        {children}
        <div>
          <button>{label}</button>
        </div>
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

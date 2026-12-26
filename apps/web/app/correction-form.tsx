'use client';

import { overrideNoteMaxLength } from '@svdt/domain';
import { type ReactNode, useActionState, useId, useState } from 'react';
import { t, type Lang } from '../lib/i18n';
import { addOverride } from './actions';
import { SubmitButton } from './submit-button';

export function CorrectionForm({
  lang,
  children,
  submitLabel,
  secondary,
  className,
}: {
  lang: Lang;
  children: ReactNode;
  submitLabel: string;
  secondary?: boolean;
  className?: string;
}) {
  const noteHintId = useId();
  const copy = t(lang).fixes;
  const [error, submit, pending] = useActionState(addOverride, null);
  const [edited, setEdited] = useState(false);
  return (
    <form
      action={submit}
      className={className}
      onSubmit={() => setEdited(false)}
      onInput={({ target }) => {
        if (
          !error ||
          pending ||
          !(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)
        )
          return;
        if (
          (error === 'acquiredAfterReceipt' && target.name === 'acquiredAt') ||
          ((error === 'invalidAmount' || error === 'wrongCurrency') &&
            ['unitPrice', 'costBasis', 'proceeds'].includes(target.name)) ||
          (error === 'invalidNote' && target.name === 'note')
        )
          setEdited(true);
      }}
      onReset={(event) => {
        if (error) event.preventDefault();
      }}
    >
      {children}
      <details className="correction-note">
        <summary>{copy.addNote}</summary>
        <p id={noteHintId}>{copy.noteSharing}</p>
        <textarea
          aria-label={copy.note}
          aria-describedby={noteHintId}
          name="note"
          rows={3}
          maxLength={overrideNoteMaxLength}
        />
      </details>
      <SubmitButton secondary={secondary ?? false}>{submitLabel}</SubmitButton>
      {error && !pending && !edited && (
        <p className="notice error" role="alert">
          {copy[error]}
          {(error === 'targetUnavailable' ||
            error === 'currencyChanged' ||
            error === 'matchChanged') && (
            <>
              {' '}
              <a
                href={
                  error === 'matchChanged' ? '/report?transferPage=1#matched-transfers' : '/fixes'
                }
              >
                {error === 'matchChanged' ? copy.reviewMatches : copy.openCurrentQueue}
              </a>
            </>
          )}
        </p>
      )}
    </form>
  );
}

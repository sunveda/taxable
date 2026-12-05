'use client';

import { overrideNoteMaxLength } from '@svdt/domain';
import { type ReactNode, useActionState, useId } from 'react';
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
  const [error, submit] = useActionState(addOverride, null);
  return (
    <form
      action={submit}
      className={className}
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
      {error && (
        <p className="notice error" role="alert">
          {copy[error]}
          {error === 'targetUnavailable' && (
            <>
              {' '}
              <a href="/fixes">{copy.openCurrentQueue}</a>
            </>
          )}
        </p>
      )}
    </form>
  );
}

import { overrideNoteMaxLength } from '@svdt/domain';
import { t, type Lang } from '../lib/i18n';

export function CorrectionNote({ lang }: { lang: Lang }) {
  const copy = t(lang).fixes;
  return (
    <details className="correction-note">
      <summary>{copy.addNote}</summary>
      <textarea aria-label={copy.note} name="note" rows={3} maxLength={overrideNoteMaxLength} />
    </details>
  );
}

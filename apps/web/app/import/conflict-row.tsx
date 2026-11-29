import type { ImportConflict } from '@svdt/domain';
import { sourceLabel, t, type Lang } from '../../lib/i18n';

export function ConflictRow({
  eventId,
  detail,
  lang,
}: {
  eventId: string;
  detail: ImportConflict | undefined;
  lang: Lang;
}) {
  return (
    <li>
      <code>{eventId}</code>
      {detail && (
        <>
          {' '}
          · {t(lang).importPage[detail.reason]}
          {detail.sourceRef && <> · {sourceLabel(detail.sourceRef, lang)}</>}
        </>
      )}
    </li>
  );
}

import Link from 'next/link';
import type { ImportWarning } from '../../lib/api-types';
import { t, type Lang } from '../../lib/i18n';

export const WARNINGS_PER_PAGE = 50;

export function WarningRows({
  warnings,
  lang,
  saved = true,
}: {
  warnings: ImportWarning[];
  lang: Lang;
  saved?: boolean;
}) {
  const tr = t(lang).importPage;
  return (
    <ul className="small">
      {warnings.map((warning, i) => (
        <li key={i}>
          <strong>{tr.line(warning.line)}</strong> · <code>{warning.code}</code> ·{' '}
          {lang === 'ja' ? (warning.messageJa ?? warning.message) : warning.message}
          {saved && warning.eventId && (
            <>
              {' '}
              ·{' '}
              <Link
                prefetch={false}
                href={{ pathname: '/transactions', query: { eventId: warning.eventId } }}
              >
                {tr.reviewDeposit}
              </Link>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

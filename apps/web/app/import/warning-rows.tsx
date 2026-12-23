import Link from 'next/link';
import type { ImportWarning } from '../../lib/api-types';
import { t, type Lang } from '../../lib/i18n';

export const WARNINGS_PER_PAGE = 50;

export function WarningRows({
  warnings,
  offset,
  account,
  lang,
}: {
  warnings: ImportWarning[];
  offset?: number;
  account: string;
  lang: Lang;
}) {
  const tr = t(lang).importPage;
  return (
    <ul className="small">
      {warnings.map((warning, i) => (
        <li
          key={i}
          id={offset === undefined ? undefined : `warning-${offset + i + 1}`}
          tabIndex={offset === undefined ? undefined : -1}
        >
          <strong>{tr.line(warning.line)}</strong> · <code>{warning.code}</code> ·{' '}
          {lang === 'ja' ? (warning.messageJa ?? warning.message) : warning.message}
          {warning.previousEventIds?.map((eventId) => (
            <div key={eventId}>
              <Link
                prefetch={false}
                style={{ overflowWrap: 'anywhere' }}
                href={{ pathname: '/transactions', query: { account, eventId } }}
              >
                {tr.previousEntry(eventId)}
              </Link>
            </div>
          ))}
        </li>
      ))}
    </ul>
  );
}

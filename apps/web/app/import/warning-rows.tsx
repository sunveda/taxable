import Link from 'next/link';
import type { ImportWarning } from '../../lib/api-types';
import { t, type Lang } from '../../lib/i18n';

export const WARNINGS_PER_PAGE = 50;

export function WarningRows({
  warnings,
  account,
  lang,
}: {
  warnings: ImportWarning[];
  account: string;
  lang: Lang;
}) {
  const tr = t(lang).importPage;
  return (
    <ul className="small">
      {warnings.map((warning, i) => (
        <li key={i}>
          <strong>{tr.line(warning.line)}</strong> · <code>{warning.code}</code> · {warning.message}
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

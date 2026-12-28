import { warningLinePattern } from '@svdt/importers';
import Link from 'next/link';
import type { ImportWarning } from '../../lib/api-types';
import { t, type Lang } from '../../lib/i18n';

export const WARNINGS_PER_PAGE = 50;

export function WarningLine({
  importId,
  line,
  lang,
  compact = false,
}: {
  importId: string | undefined;
  line: number | null;
  lang: Lang;
  compact?: boolean;
}) {
  const tr = t(lang).importPage;
  const label = compact ? line : tr.line(line);
  if (
    !importId ||
    !/^[A-Za-z0-9-]+$/.test(importId) ||
    line === null ||
    !warningLinePattern.test(String(line))
  )
    return label;
  const description = tr.allAtLine(line);
  return (
    <a
      href={`/import/warnings/${importId}?line=${line}`}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={description}
      title={description}
    >
      {label}
    </a>
  );
}

export function WarningRows({
  importId,
  warnings,
  offset,
  account,
  lang,
}: {
  importId: string | undefined;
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
          <strong>
            <WarningLine importId={importId} line={warning.line} lang={lang} />
          </strong>{' '}
          · <code>{warning.code}</code> ·{' '}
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

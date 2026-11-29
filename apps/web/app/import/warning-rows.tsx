import type { ImportWarning } from '../../lib/api-types';
import { t, type Lang } from '../../lib/i18n';

export const WARNINGS_PER_PAGE = 50;

export function WarningRows({
  warnings,
  lang,
  sourceDetails,
}: {
  warnings: ImportWarning[];
  lang: Lang;
  sourceDetails?: (line: number) => React.ReactNode;
}) {
  const tr = t(lang).importPage;
  return (
    <ul className="small">
      {warnings.map((warning, i) => (
        <li key={i}>
          <strong>{tr.line(warning.line)}</strong> · <code>{warning.code}</code> · {warning.message}
          {warning.line !== null && sourceDetails?.(warning.line)}
        </li>
      ))}
    </ul>
  );
}

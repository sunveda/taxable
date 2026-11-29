import type { ImportWarning } from '../../lib/api-types';
import { t, type Lang } from '../../lib/i18n';

export const WARNINGS_PER_PAGE = 50;

export function WarningRows({ warnings, lang }: { warnings: ImportWarning[]; lang: Lang }) {
  const tr = t(lang).importPage;
  return (
    <ul className="small">
      {warnings.map((warning, i) => (
        <li key={i}>
          <strong>{tr.line(warning.line)}</strong> · <code>{warning.code}</code> · {lang === 'ja' ? (warning.messageJa ?? warning.message) : warning.message}
        </li>
      ))}
    </ul>
  );
}

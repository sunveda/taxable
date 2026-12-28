import type { ImportSummary } from '../../lib/api-types';
import { t, type Lang } from '../../lib/i18n';

export function WriteDetails({
  details,
  lang,
}: {
  details: ImportSummary['writeDetails'];
  lang: Lang;
}) {
  const tr = t(lang).importPage;
  return (
    <div className="small">
      <span className={details?.conflictCount ? 'badge warn' : 'muted'}>
        {tr.conflictTotal} · {details?.conflictCount ?? tr.writeCountUnknown}
      </span>
      {details && details.skippedWithdrawalPairs > 0 && (
        <div>
          {tr.skippedPairTotal} · {details.skippedWithdrawalPairs}
        </div>
      )}
      {details && details.supersededWithdrawalFees > 0 && (
        <div>
          {tr.removedFeeTotal} · {details.supersededWithdrawalFees}
        </div>
      )}
    </div>
  );
}

export function ConflictDownload({ importId, lang }: { importId: string; lang: Lang }) {
  return (
    <a className="small" download href={`/import/conflicts/${encodeURIComponent(importId)}/export`}>
      {t(lang).importPage.downloadRecordedConflicts}
    </a>
  );
}

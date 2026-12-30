import { selectedBrokerSources, type BrokerReportSources } from '@svdt/domain';
import { snapshotIdPattern } from '../../../../../lib/api-types';
import { canBundleOriginals, statementIdPattern } from '../../../../../lib/broker-statements';
import { LocalCopy } from '../../local-copy';
import { t, type Lang } from '../../../../../lib/i18n';
import { brokerCopy } from '../../../../broker-statements/copy';

export function BrokerSources({
  report,
  reportId,
  lang,
}: {
  report: BrokerReportSources;
  reportId: string;
  lang: Lang;
}) {
  const sources = selectedBrokerSources(report);
  if (sources?.size === 0) return null;
  const tr = brokerCopy(lang);
  const withOriginals = canBundleOriginals(sources);
  const downloads = (
    <details className="report-download">
      <summary>{tr.originals}</summary>
      {withOriginals && (
        <p>
          <a href={`/report/saved/${reportId}/accountant-package?originals=1`} download>
            {tr.packageWithOriginals}
          </a>
        </p>
      )}
      {sources ? (
        <ul>
          {Array.from(sources, ([id, source]) => {
            const inconsistent =
              source.conflict ||
              !statementIdPattern.test(id) ||
              (source.sha256 !== undefined && !snapshotIdPattern.test(source.sha256));
            return (
              <li key={id}>
                {source.accountName} · <code>{id}</code>
                {' · '}
                {inconsistent ? (
                  tr.sourceConflict
                ) : source.sha256 ? (
                  <a
                    href={'/broker-statements/' + id + '/source?sha256=' + source.sha256}
                    download
                    aria-label={tr.downloadSource + ' · ' + source.accountName + ' · ' + id}
                  >
                    {tr.downloadSource}
                  </a>
                ) : (
                  tr.noSavedChecksum
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p>{tr.sourceConflict}</p>
      )}
    </details>
  );
  return (
    <>
      {downloads}
      {withOriginals && (
        <LocalCopy
          key={reportId}
          id={reportId}
          messages={t(lang).report.localCopy}
          kind="originals"
        />
      )}
    </>
  );
}

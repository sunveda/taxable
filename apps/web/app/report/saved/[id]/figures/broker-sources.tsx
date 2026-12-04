import { selectedBrokerSources, type BrokerReportSources } from '@svdt/domain';
import { snapshotIdPattern } from '../../../../../lib/api-types';
import { statementIdPattern } from '../../../../../lib/broker-statements';
import type { Lang } from '../../../../../lib/i18n';
import { brokerCopy } from '../../../../broker-statements/copy';

export function BrokerSources({ report, lang }: { report: BrokerReportSources; lang: Lang }) {
  const sources = selectedBrokerSources(report);
  if (sources?.size === 0) return null;
  const tr = brokerCopy(lang);
  return (
    <details className="report-download">
      <summary>{tr.originals}</summary>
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
}

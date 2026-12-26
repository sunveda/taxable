import type { Calculation } from '../../lib/api-types';
import { t, type Lang } from '../../lib/i18n';
import { editableTransfer } from '../../lib/matched-corrections';
import { CorrectionForm } from '../correction-form';
import { BasisFields, SpendFields } from '../movement-fields';

export function MatchedCorrections({
  report,
  pair,
  lang,
}: {
  report: Calculation;
  pair: Calculation['transferMatches'][number];
  lang: Lang;
}) {
  if (!pair.evidence || !editableTransfer(report, pair)) return null;
  const copy = t(lang).fixes;
  const currency = report.reportingCurrency;
  const context = (
    <>
      <input type="hidden" name="matchedReport" value={report.provenance.reportId} />
      <input type="hidden" name="matchedTransfer" value={pair.transferId} />
      <input type="hidden" name="reportCurrency" value={currency} />
    </>
  );
  return (
    <details className="manual match-review" key={report.provenance.reportId}>
      <summary>{copy.separateMovements}</summary>
      <p>{copy.separateHint(currency)}</p>
      <section>
        <h3>{copy.separateSpend}</h3>
        <p className="small">{copy.spendScope(currency)}</p>
        <CorrectionForm lang={lang} submitLabel={copy.spent} secondary className="row">
          {context}
          <input type="hidden" name="eventId" value={pair.withdrawalId} />
          <SpendFields lang={lang} currency={currency} />
        </CorrectionForm>
      </section>
      <section>
        <h3>{copy.separateDeposit}</h3>
        <CorrectionForm lang={lang} submitLabel={copy.saveBasis} secondary className="row">
          {context}
          <input type="hidden" name="eventId" value={pair.depositId} />
          <BasisFields
            lang={lang}
            currency={currency}
            timeZone={report.timeZone}
            receivedAt={pair.evidence.depositedAt}
          />
        </CorrectionForm>
      </section>
    </details>
  );
}

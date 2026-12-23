import Link from 'next/link';
import { getBackend } from '../../../lib/backend';
import { getCalculation } from '../../../lib/data';
import { lotOptions } from './options';
import { LotForm } from './form';
import { copy } from './copy';

export default async function IdentifyLots() {
  const { session, calc } = await getCalculation();
  const tr = copy(session.lang);
  const backend = getBackend();
  return (
    <>
      <Link href="/report">← {tr.back}</Link>
      <h1>{tr.title}</h1>
      {backend.mode === 'api' &&
      !backend.readOnly &&
      calc?.provenance &&
      calc.summary.model === 'us_capital_gains' ? (
        <LotForm
          key={calc.provenance.reportId}
          lang={session.lang}
          baseline={calc.provenance.reportId}
          timeZone={calc.timeZone}
          year={calc.taxYear}
          original={[calc.summary.shortTerm.gain, calc.summary.longTerm.gain]}
          {...lotOptions(calc)}
        />
      ) : (
        <p className="notice">{tr.unavailable}</p>
      )}
    </>
  );
}

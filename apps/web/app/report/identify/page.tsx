import Link from 'next/link';
import { getBackend } from '../../../lib/backend';
import { getCalculation } from '../../../lib/data';
import { lotOptions } from './options';
import { LotForm } from './form';
import { copy } from './copy';
import { readPrior } from './prior';

export default async function IdentifyLots({
  searchParams,
}: {
  searchParams: Promise<{ from?: string | string[] }>;
}) {
  const { session, calc } = await getCalculation();
  const tr = copy(session.lang);
  const backend = getBackend();
  const { from } = await searchParams;
  const prior =
    from !== undefined && calc?.provenance
      ? await readPrior(backend, session.userId, calc, from)
      : null;
  return (
    <>
      <Link href="/report">← {tr.back}</Link>
      <h1>{tr.title}</h1>
      {backend.mode === 'api' &&
      !backend.readOnly &&
      calc?.provenance &&
      calc.summary.model === 'us_capital_gains' ? (
        <>
          {!prior && (
            <section className="card">
              <h2>{tr.reuse}</h2>
              {from !== undefined && <p role="alert">{tr.source}</p>}
              <p>{tr.how}</p>
              <Link href="/report/saved">{tr.history}</Link>
              {from !== undefined && (
                <p>
                  <Link href="/report/identify">{tr.without}</Link>
                </p>
              )}
            </section>
          )}
          {(from === undefined || prior) && (
            <LotForm
              key={calc.provenance.reportId + (prior?.id ?? '')}
              prior={prior}
              holdings={calc.holdings}
              lang={session.lang}
              baseline={calc.provenance.reportId}
              timeZone={calc.timeZone}
              year={calc.taxYear}
              original={[calc.summary.shortTerm.gain, calc.summary.longTerm.gain]}
              {...lotOptions(calc)}
            />
          )}
        </>
      ) : (
        <p className="notice">{tr.unavailable}</p>
      )}
    </>
  );
}

import Link from 'next/link';
import { sameYearChoices } from '../report/identify/prior';
import { isFiat } from '@svdt/domain';
import { getBackend } from '../../lib/backend';
import { saleInputLabel, saleSettings } from './settings';
import { t } from '../../lib/i18n';
import { getSession } from '../../lib/session';
import { saleCopy } from './copy';
import { CalculationInputLinks } from '../calculation-input-links';
import { SaleForm } from './form';

export default async function PreviewSale({
  searchParams,
}: {
  searchParams: Promise<{
    from?: string | string[];
    account?: string | string[];
    asset?: string | string[];
  }>;
}) {
  const params = await searchParams;
  const account = saleInputLabel(params.account);
  const asset = saleInputLabel(params.asset);
  const cryptoAsset = isFiat(asset) ? '' : asset;
  const session = await getSession();
  const tr = saleCopy(session.lang);
  const backend = getBackend();
  const { mode } = backend;
  const from = typeof params.from === 'string' ? params.from : undefined;
  const choices = from ? await sameYearChoices(backend, session, from) : null;
  const standard = (
    <p>
      <Link href="/preview-sale">{tr.standard}</Link>
    </p>
  );
  if (params.from !== undefined && !choices)
    return (
      <>
        <h1>{tr.title}</h1>
        <p role="alert">{tr.unavailableSchedule}</p>
        {standard}
      </>
    );
  const { inputs, revision } = saleSettings(session, mode, from);
  return (
    <>
      <h1>{tr.title}</h1>
      <p>{tr.intro}</p>
      <p className="muted">
        {t(session.lang).jurisdiction[session.jurisdiction]} ·{' '}
        {t(session.lang).method[session.method]}
      </p>
      {session.method === 'TOTAL_AVERAGE' && <p>{tr.average}</p>}
      {mode === 'api' && (
        <CalculationInputLinks session={session} currency={inputs.currency} selectedOnly />
      )}
      {choices && (
        <section className="card">
          <h2>{tr.useSchedule}</h2>
          <p>{tr.schedule(session.taxYear, choices.length)}</p>
          <Link className="figure-id" prefetch={false} href={'/report/saved/' + from + '/figures'}>
            {from}
          </Link>
          {standard}
        </section>
      )}
      <SaleForm
        reportId={from}
        key={JSON.stringify([revision, account, cryptoAsset])}
        initialAccount={account}
        initialAsset={cryptoAsset}
        revision={revision}
        lang={session.lang}
        currency={inputs.currency}
        initialTime={from ? '' : new Date().toISOString().slice(0, -1)}
      />
    </>
  );
}

import { isFiat } from '@svdt/domain';
import { getBackend } from '../../lib/backend';
import { saleInputLabel, saleSettings } from './settings';
import { t } from '../../lib/i18n';
import { getSession } from '../../lib/session';
import { saleCopy } from './copy';
import { SaleForm } from './form';

export default async function PreviewSale({
  searchParams,
}: {
  searchParams: Promise<{ account?: string | string[]; asset?: string | string[] }>;
}) {
  const params = await searchParams;
  const account = saleInputLabel(params.account);
  const asset = saleInputLabel(params.asset);
  const cryptoAsset = isFiat(asset) ? '' : asset;
  const session = await getSession();
  const tr = saleCopy(session.lang);
  const { inputs, revision } = saleSettings(session, getBackend().mode);
  return (
    <>
      <h1>{tr.title}</h1>
      <p>{tr.intro}</p>
      <p className="muted">
        {t(session.lang).jurisdiction[session.jurisdiction]} ·{' '}
        {t(session.lang).method[session.method]}
      </p>
      {session.method === 'TOTAL_AVERAGE' && <p>{tr.average}</p>}
      <SaleForm
        key={JSON.stringify([revision, account, cryptoAsset])}
        initialAccount={account}
        initialAsset={cryptoAsset}
        revision={revision}
        lang={session.lang}
        currency={inputs.currency}
        initialTime={new Date().toISOString().slice(0, -1)}
      />
    </>
  );
}

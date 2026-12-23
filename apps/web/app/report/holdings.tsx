import Link from 'next/link';
import type { Calculation } from '../../lib/api-types';
import { asset, money, qty } from '../../lib/format';
import { t, type Lang } from '../../lib/i18n';

export function Holdings({
  calc,
  lang,
}: {
  calc: Pick<Calculation, 'holdings' | 'reportingCurrency' | 'taxYear' | 'timeZone'>;
  lang: Lang;
}) {
  const { report: tr, tx } = t(lang);
  const cur = calc.reportingCurrency;
  return (
    <section className="card">
      <h2>{tr.holdings}</h2>
      {calc.holdings.length === 0 ? (
        <p className="empty">{tr.none}</p>
      ) : (
        <>
          <p className="small muted">{tr.holdingsHistory}</p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{tr.asset}</th>
                  <th>{tr.account}</th>
                  <th className="num">{tr.quantity}</th>
                  <th className="num">{tr.costBasis}</th>
                </tr>
              </thead>
              <tbody>
                {calc.holdings.map((h) => (
                  <tr key={JSON.stringify([h.asset, h.accountId])}>
                    <td>
                      <Link
                        prefetch={false}
                        href={{
                          pathname: '/transactions',
                          query: {
                            asset: h.asset,
                            ...(h.accountId && { wallet: h.accountId }),
                            throughYear: String(calc.taxYear),
                            timeZone: calc.timeZone,
                          },
                        }}
                        aria-label={tx.assetHistory(h.asset, h.accountId ?? undefined)}
                      >
                        {asset(h.asset)}
                      </Link>
                    </td>
                    <td>{h.accountId ?? tr.allWallets}</td>
                    <td className="num">{qty(h.quantity)}</td>
                    <td className="num">{money(h.costBasis, cur)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

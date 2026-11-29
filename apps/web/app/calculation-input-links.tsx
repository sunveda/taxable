import Link from 'next/link';
import { openingCopy, type BasisCurrency } from '../lib/opening-balances';
import { priceCopy } from '../lib/price-snapshots';
import type { Session } from '../lib/session';

export function CalculationInputLinks({
  session,
  currency,
  selectedOnly = false,
}: {
  session: Session;
  currency: BasisCurrency;
  selectedOnly?: boolean;
}) {
  const inputs = [
    {
      path: '/opening-balances',
      title: openingCopy(session.lang).title,
      id: session.openingIds[currency],
    },
    { path: '/price-snapshots', title: priceCopy(session.lang).title, id: session.priceId },
  ];
  return (
    <>
      {inputs
        .filter((input) => !selectedOnly || input.id)
        .map(({ path, title, id }) => (
          <p key={path} className="report-download">
            <Link href={path}>{title}</Link>
            {id && (
              <>
                {' '}
                ·{' '}
                <Link href={path + '/' + encodeURIComponent(id)}>
                  <code>{id}</code>
                </Link>
              </>
            )}
          </p>
        ))}
    </>
  );
}

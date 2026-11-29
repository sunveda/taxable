import Link from 'next/link';
import type { Lang } from '../../lib/i18n';
import { openingCopy } from '../../lib/opening-balances';

export function OpeningLink({ lang, id }: { lang: Lang; id: string | null }) {
  return (
    <p className="report-download">
      <Link href="/opening-balances">{openingCopy(lang).title}</Link>
      {id && (
        <>
          {' '}
          ·{' '}
          <Link href={'/opening-balances/' + encodeURIComponent(id)}>
            <code>{id}</code>
          </Link>
        </>
      )}
    </p>
  );
}

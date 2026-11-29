import Link from 'next/link';
import type { Calculation } from '../lib/api-types';

export function SourceLinks({
  id,
  match,
}: {
  id: string;
  match?: Calculation['transferMatches'][number] | undefined;
}) {
  const ids = match ? [match.withdrawalId, match.depositId] : [id];
  return ids.map((sourceId, i) => (
    <span key={sourceId}>
      {i > 0 && ' → '}
      <Link href={{ pathname: '/transactions', query: { eventId: sourceId } }} prefetch={false}>
        <code>{sourceId}</code>
      </Link>
    </span>
  ));
}

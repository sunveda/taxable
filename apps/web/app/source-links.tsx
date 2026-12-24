import Link from 'next/link';
import type { Calculation } from '../lib/api-types';

// Native GET forms normalize line breaks. Never silently switch to a different ID.
export function canFilterFixes(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    id.length > 0 &&
    !id.includes('\0') &&
    !id.includes('\r') &&
    !id.includes('\n')
  );
}

export function indexTransferMatches(matches: Calculation['transferMatches']) {
  const byTransfer = new Map<string, Calculation['transferMatches'][number]>();
  const bySource = new Map<string, Calculation['transferMatches'][number]>();
  for (const match of matches) {
    byTransfer.set(match.transferId, match);
    bySource.set(match.withdrawalId, match);
    bySource.set(match.depositId, match);
  }
  return { byTransfer, bySource };
}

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

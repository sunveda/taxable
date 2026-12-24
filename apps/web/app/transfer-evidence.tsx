import type { Calculation } from '../lib/api-types';
import { asset, qty } from '../lib/format';
import { t, type Lang } from '../lib/i18n';
import { SourceLinks } from './source-links';

type Match = Calculation['transferMatches'][number];

export function TransferLeg({ match, leg }: { match: Match; leg: 'withdrawal' | 'deposit' }) {
  const { evidence } = match;
  const sending = leg === 'withdrawal';
  const at = sending ? evidence?.withdrawnAt : evidence?.depositedAt;
  return (
    <>
      {evidence && (
        <>
          <div>
            {qty(sending ? evidence.sentQuantity : evidence.receivedQuantity)}{' '}
            {asset(evidence.asset)} · {sending ? evidence.fromAccountId : evidence.toAccountId}
          </div>
          <time dateTime={at}>{at}</time>
          <br />
        </>
      )}
      <SourceLinks id={sending ? match.withdrawalId : match.depositId} />
    </>
  );
}

export function TransferFee({ match: { evidence }, lang }: { match: Match; lang: Lang }) {
  if (evidence) return qty(evidence.feeQuantity) + ' ' + asset(evidence.asset);
  const tr = t(lang).report;
  return evidence === null ? tr.outsideMatchYear : tr.missingMatchEvidence;
}

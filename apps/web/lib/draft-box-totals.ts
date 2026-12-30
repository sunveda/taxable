import type { UnreportedWorksheet } from './broker-statements';

// Sum the displayed draft columns independently, without rounding again or
// reconstructing a reported gain from the proceeds and basis columns.
function cents(amount: string) {
  if (typeof amount !== 'string' || !/^-?[0-9]+(?:\.[0-9]{1,2})?$/.test(amount)) return null;
  const [whole, fraction = ''] = amount.split('.');
  return BigInt(whole + fraction.padEnd(2, '0'));
}

function usd(amount: bigint) {
  const digits = (amount < 0n ? -amount : amount).toString().padStart(3, '0');
  return (amount < 0n ? '-' : '') + digits.slice(0, -2) + '.' + digits.slice(-2);
}

export function draftBoxTotals(entries: UnreportedWorksheet['entries']) {
  const empty = () => ({ rows: 0, proceeds: 0n, costBasis: 0n, gain: 0n });
  const groups = { I: empty(), L: empty() };
  for (const entry of entries) {
    if (entry.status !== 'draft') continue;
    const c = entry.columns;
    if (!c || (c.box !== 'I' && c.box !== 'L')) return null;
    const proceeds = cents(c.proceeds),
      basis = cents(c.costBasis),
      gain = cents(c.gain);
    if (proceeds === null || basis === null || gain === null) return null;
    const group = groups[c.box];
    group.rows++;
    group.proceeds += proceeds;
    group.costBasis += basis;
    group.gain += gain;
  }
  return (['I', 'L'] as const).flatMap((box) => {
    const { rows, proceeds, costBasis, gain } = groups[box];
    return rows
      ? [{ box, rows, proceeds: usd(proceeds), costBasis: usd(costBasis), gain: usd(gain) }]
      : [];
  });
}

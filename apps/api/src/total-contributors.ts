import { contributorPageSize } from '@svdt/tax-engine/figure-path';
import { dec, ZERO } from '@svdt/domain';

export function totalContributors<T extends { value: string }>(
  recorded: string,
  contributors: Iterable<T>,
  offset: number,
) {
  const lines: T[] = [];
  let totalLines = 0;
  let sum = ZERO;
  for (const line of contributors) {
    if (totalLines >= offset && lines.length < contributorPageSize) lines.push(line);
    sum = sum.plus(dec(line.value));
    totalLines++;
  }
  return {
    lineSum: sum.toFixed(),
    matchesRecordedLines: sum.eq(dec(recorded)),
    offset,
    totalLines,
    lines,
    nextOffset: offset + lines.length < totalLines ? offset + lines.length : null,
  };
}

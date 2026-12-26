import { formatLocalDate, localDate } from '@svdt/domain';
import { t, type Lang } from '../lib/i18n';

function receiptDay(timestamp: string | undefined, zone: string) {
  if (!timestamp) return undefined;
  try {
    return formatLocalDate(localDate(timestamp, zone));
  } catch {
    // An older response may lack a usable instant. Saving still checks the ledger.
    return undefined;
  }
}

type Fields = { lang: Lang; currency: string };
export function BasisFields({
  lang,
  currency,
  receivedAt,
  timeZone,
  dateOnly = false,
  knownBasis,
}: Fields & {
  receivedAt: string | undefined;
  timeZone: string;
  dateOnly?: boolean;
  knownBasis?: string | undefined;
}) {
  const tr = t(lang);
  const lastDay = receiptDay(receivedAt, timeZone);
  return (
    <>
      <input type="hidden" name="type" value="set_cost_basis" />
      <label>
        {tr.fixes.costBasis} ({currency})
        <input
          name="costBasis"
          inputMode="decimal"
          required
          placeholder="0"
          defaultValue={dateOnly ? knownBasis : undefined}
        />
      </label>
      <label>
        {dateOnly ? tr.fixes.acquiredAtRequired : tr.fixes.acquiredAt}
        <input name="acquiredAt" type="date" required={dateOnly} max={lastDay} />
        {lastDay && <span className="hint">{tr.fixes.receivedOn(lastDay, timeZone)}</span>}
      </label>
    </>
  );
}

export function SpendFields({ lang, currency }: Fields) {
  const tr = t(lang);
  return (
    <>
      <input type="hidden" name="type" value="classify_withdrawal" />
      <input type="hidden" name="as" value="spent" />
      <label>
        {tr.fixes.proceeds} ({currency})
        <input name="proceeds" inputMode="decimal" placeholder="0" />
      </label>
    </>
  );
}

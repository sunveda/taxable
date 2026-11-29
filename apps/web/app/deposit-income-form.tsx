import { incomeTypes, type IncomeType } from '@svdt/domain';
import { t, type Lang } from '../lib/i18n';
import { addOverride } from './actions';
import { SubmitButton } from './submit-button';

export function DepositIncomeForm({
  eventId,
  lang,
  current,
}: {
  eventId: string;
  lang: Lang;
  current?: IncomeType | undefined;
}) {
  const tr = t(lang).fixes;
  return (
    <details className="manual">
      <summary>
        {current
          ? tr.action({ type: 'classify_deposit_income', incomeType: current }, '')
          : tr.recordIncome}
      </summary>
      <form action={addOverride} className="row">
        <input type="hidden" name="eventId" value={eventId} />
        <input type="hidden" name="type" value="classify_deposit_income" />
        <label>
          {tr.incomeCategory}
          <select name="incomeType" required defaultValue={current ?? ''}>
            <option value="" disabled>
              {tr.chooseCategory}
            </option>
            {incomeTypes.map((type) => (
              <option key={type} value={type}>
                {t(lang).incomeLabels[type]}
              </option>
            ))}
          </select>
        </label>
        <SubmitButton secondary>{tr.save}</SubmitButton>
      </form>
    </details>
  );
}

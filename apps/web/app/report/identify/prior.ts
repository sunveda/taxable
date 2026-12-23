import { snapshotIdPattern, type Calculation } from '../../../lib/api-types';
import type { Backend } from '../../../lib/backend';
import type { Session } from '../../../lib/session';
import { resolveTimeZone, us } from '@svdt/rule-packs';

export type Choices = NonNullable<Calculation['specificIdentifications']>;
export type Prior = { id: string; year: number; choices: Choices };

function validChoices(choices: Choices | undefined): choices is Choices {
  const text = (v: unknown) => typeof v === 'string' && !!v.trim();
  return (
    Array.isArray(choices) &&
    choices.length > 0 &&
    choices.length <= 10000 &&
    choices.every(
      (c: Choices[number]) =>
        text(c?.eventId) &&
        text(c.accountId) &&
        text(c.asset) &&
        text(c.reference) &&
        Array.isArray(c.lots) &&
        c.lots.length > 0 &&
        c.lots.length <= 10000 &&
        c.lots.every(
          (lot: Choices[number]['lots'][number]) =>
            text(lot?.lotId) &&
            typeof lot.quantity === 'string' &&
            lot.quantity.length <= 128 &&
            /^\d+(?:\.\d+)?$/.test(lot.quantity) &&
            /[1-9]/.test(lot.quantity),
        ),
    )
  );
}

async function readSchedule(
  backend: Backend,
  userId: string,
  id: unknown,
): Promise<(Prior & { timeZone: string }) | null> {
  if (
    typeof id !== 'string' ||
    !snapshotIdPattern.test(id) ||
    backend.mode !== 'api' ||
    backend.readOnly
  )
    return null;
  try {
    const response = await backend.downloadSavedCalculation(userId, id, true);
    if (!response.ok) return null;
    const saved: Calculation = await response.json();
    if (
      saved?.provenance?.reportId !== id ||
      saved.rulePack?.id !== 'us' ||
      saved.summary?.model !== 'us_capital_gains' ||
      !Number.isInteger(saved.taxYear) ||
      typeof saved.timeZone !== 'string' ||
      !validChoices(saved.specificIdentifications)
    )
      return null;
    return {
      id,
      year: saved.taxYear,
      timeZone: saved.timeZone,
      choices: saved.specificIdentifications,
    };
  } catch {
    return null;
  }
}

export async function sameYearChoices(backend: Backend, session: Session, id: unknown) {
  if (session.jurisdiction !== 'us') return null;
  const source = await readSchedule(backend, session.userId, id);
  if (
    !source ||
    source.year !== session.taxYear ||
    source.timeZone !== resolveTimeZone(us, session.timeZone)
  )
    return null;
  return source.choices;
}

// Carry only explicit selections. The engine replays them on today's ledger and checks availability.
export async function readPrior(
  backend: Backend,
  userId: string,
  current: Calculation,
  id: unknown,
): Promise<Prior | null> {
  if (current.rulePack.id !== 'us' || current.summary.model !== 'us_capital_gains') return null;
  const source = await readSchedule(backend, userId, id);
  if (!source || source.year >= current.taxYear || source.timeZone !== current.timeZone)
    return null;
  // A correction can move an earlier sale into this year. Never hide it among prior trades.
  const thisYear = new Set(current.disposals.map((d) => d.eventId));
  if (source.choices.some((c) => thisYear.has(c.eventId))) return null;
  return source;
}

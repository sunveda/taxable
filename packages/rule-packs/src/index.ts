import { jp } from './jp';
import type { JurisdictionId, RulePack } from './types';
import { us } from './us';

export * from './types';
export { jp, us };

export const rulePacks: Readonly<Record<JurisdictionId, RulePack>> = { us, jp };

export function getRulePack(id: JurisdictionId): RulePack {
  return rulePacks[id];
}

/** Calendar used for reporting dates, including jurisdictions with a fixed time zone. */
export function reportingTimeZone(pack: RulePack, preference?: string | null): string {
  return pack.timeZoneFromUser && preference ? preference : pack.defaultTimeZone;
}

import 'server-only';
import { hash } from 'node:crypto';
import type { Session } from '../../lib/session';
import type { Backend } from '../../lib/backend';
import { selectedSnapshots } from '../../lib/calculation-inputs';

export function saleSettings(session: Session, mode: Backend['mode']) {
  const inputs = {
    jurisdiction: session.jurisdiction,
    methods: { default: session.method },
    ...(session.timeZone && { timeZone: session.timeZone }),
    ...selectedSnapshots(session, session.jurisdiction, mode),
    currency: session.jurisdiction === 'us' ? 'USD' : 'JPY',
  };
  const revision = hash('sha256', JSON.stringify([mode, session.userId, inputs]));
  return { inputs, revision };
}

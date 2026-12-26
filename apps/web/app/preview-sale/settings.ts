import 'server-only';
import { hash } from 'node:crypto';
import type { Session } from '../../lib/session';
import type { Backend } from '../../lib/backend';
import type { BasisCurrency } from '../../lib/opening-balances';
import { selectedSnapshots } from '../../lib/calculation-inputs';

export function saleInputLabel(value: unknown): string {
  const label = typeof value === 'string' ? value.trim() : '';
  return label.length <= 256 && /^[^\p{Cc}\p{Cs}]+$/u.test(label) ? label : '';
}

export function saleSettings(session: Session, mode: Backend['mode'], reportId?: string) {
  const currency: BasisCurrency = session.jurisdiction === 'us' ? 'USD' : 'JPY';
  const inputs = {
    jurisdiction: session.jurisdiction,
    methods: { default: session.method },
    ...(session.timeZone && { timeZone: session.timeZone }),
    ...selectedSnapshots(session, session.jurisdiction, mode),
    currency,
  };
  const revision = hash(
    'sha256',
    JSON.stringify([mode, session.userId, inputs, reportId, reportId ? session.taxYear : null]),
  );
  return { inputs, revision };
}

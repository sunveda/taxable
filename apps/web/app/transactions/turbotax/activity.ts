import { ledgerSelectionFormat, type LedgerExportRow } from '@svdt/importers';
import type { AssetAmount, LedgerEvent } from '@svdt/domain';

// Intuit's Custom_CSV_Template.csv. Only controlled text and validated numbers reach the file.
const header =
  'Date,Type,Sent Asset,Sent Amount,Received Asset,Received Amount,Fee Asset,Fee Amount,Market Value Currency,Market Value,Description,Transaction Hash,Transaction ID';
type Problem = 'time' | 'amount' | 'symbol' | 'kind' | 'wallet';
type Legs = { type: string; sent?: AssetAmount; received?: AssetAmount; fee?: AssetAmount };

function legs(e: LedgerEvent): Legs | undefined {
  switch (e.kind) {
    case 'trade': {
      if (!e.sent || !e.received || e.sent.asset === e.received.asset) return;
      const type =
        e.sent.asset === 'fiat:USD' ? 'Buy' : e.received.asset === 'fiat:USD' ? 'Sale' : 'Convert';
      return { type, sent: e.sent, received: e.received, ...(e.fee && { fee: e.fee }) };
    }
    case 'external_deposit':
      if (e.received && e.received.asset !== 'fiat:USD')
        return { type: 'Deposit', received: e.received };
      return;
    case 'external_withdrawal':
      if (e.sent) return { type: 'Withdrawal', sent: e.sent };
      return;
    case 'fee':
      if (e.fee) return { type: 'Expense', sent: e.fee };
      return;
    case 'income': {
      if (!e.received || e.received.asset === 'fiat:USD') return;
      switch (e.incomeType) {
        case 'staking':
          return { type: 'Staking', received: e.received };
        case 'mining':
          return { type: 'Mining', received: e.received };
        case 'airdrop':
          return { type: 'Airdrop', received: e.received };
        case 'other':
          return { type: 'Income', received: e.received };
        default:
          return;
      }
    }
    default:
      return;
  }
}

function utc(timestamp: string) {
  if (
    typeof timestamp !== 'string' ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.0+)?(?:Z|[+-]\d\d:\d\d)$/.test(timestamp)
  )
    return;
  const ms = Date.parse(timestamp);
  if (!Number.isFinite(ms)) return;
  const wall = timestamp.slice(0, 19);
  if (new Date(wall + 'Z').toISOString().slice(0, 19) !== wall) return;
  const iso = new Date(ms).toISOString();
  if (iso.length === 24) return iso.slice(0, 19).replace('T', ' ');
}

function quantity(raw: string) {
  if (typeof raw !== 'string' || !/^\d+(?:\.\d+)?$/.test(raw) || !/[1-9]/.test(raw)) return;
  const [whole, part = ''] = raw.split('.');
  const fraction = part.replace(/0+$/, '');
  if (fraction.length <= 8)
    return whole!.replace(/^0+(?=\d)/, '') + (fraction ? '.' + fraction : '');
}

// Work in units of 10^-8 after validation, preserving even very large USD legs.
function units(amount: string) {
  const [whole, part = ''] = amount.split('.');
  return BigInt(whole + part.padEnd(8, '0'));
}

function activity(event: LedgerEvent): string[] | Problem {
  const date = utc(event.timestamp);
  if (!date) return 'time';
  const trade = legs(event);
  if (!trade) return 'kind';
  const cells = [date, trade.type];
  for (const leg of [trade.sent, trade.received, trade.fee]) {
    if (leg === undefined) {
      cells.push('', '');
      continue;
    }
    if (
      !leg ||
      typeof leg.asset !== 'string' ||
      (leg.asset !== 'fiat:USD' && (!/^[A-Z][A-Z0-9]*$/.test(leg.asset) || leg.asset === 'USD'))
    )
      return 'symbol';
    const amount = quantity(leg.quantity);
    if (!amount) return 'amount';
    cells.push(leg.asset === 'fiat:USD' ? 'USD' : leg.asset, amount);
  }
  let market = '';
  if (
    (trade.type === 'Buy' || trade.type === 'Sale') &&
    (!trade.fee || trade.fee.asset === 'fiat:USD')
  ) {
    const fee = units(cells[7] || '0');
    const value = trade.type === 'Buy' ? units(cells[3]!) + fee : units(cells[5]!) - fee;
    if (value <= 0n) return 'amount';
    const digits = value.toString().padStart(9, '0');
    market = quantity(digits.slice(0, -8) + '.' + digits.slice(-8))!;
  }
  // No inferred crypto prices, tax values, identifiers or free text.
  return [...cells, market ? 'USD' : '', market, '', '', ''];
}

export function previewActivity(selection: unknown, account: string) {
  const data = selection as {
    format?: unknown;
    filters?: { account?: unknown };
    events?: LedgerExportRow[];
  } | null;
  if (
    !account ||
    data?.format !== ledgerSelectionFormat ||
    data.filters?.account !== account ||
    Object.keys(data.filters).length !== 1 ||
    !Array.isArray(data.events)
  )
    return null;
  const seen = new Set<string>();
  const issues: { id: string; reason: Problem }[] = [];
  const rows: string[][] = [];
  let wallet: string | undefined;
  for (const row of data.events) {
    if (
      row?.accountName !== account ||
      typeof row.id !== 'string' ||
      !row.id ||
      seen.has(row.id) ||
      !row.event
    )
      return null;
    seen.add(row.id);
    const event = row.event;
    if (event.kind !== 'transfer') {
      if (typeof event.accountId !== 'string' || !event.accountId) return null;
      wallet ??= event.accountId;
      if (wallet !== event.accountId) {
        issues.push({ id: row.id, reason: 'wallet' });
        continue;
      }
    }
    const line = activity(event);
    if (typeof line === 'string') issues.push({ id: row.id, reason: line });
    else rows.push(line);
  }
  return {
    count: data.events.length,
    issues,
    sample: rows.slice(0, 5),
    csv:
      issues.length || !rows.length
        ? null
        : [header, ...rows.map((row) => row.join(',')), ''].join('\r\n'),
  };
}

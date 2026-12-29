import type { Decision } from './ether-spam';

const header = 'ethereum-token-rules-v1';
export const maxRuleBytes = 1024 * 1024;
type Manual = Exclude<Decision, 'auto'>;
const assetPattern = /^1:0x[0-9a-f]{40}$/;

export function readRules(data: ArrayBuffer) {
  if (data.byteLength > maxRuleBytes) throw new Error('size');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(data);
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines.pop() !== '' || lines.shift() !== header || !lines.length) throw new Error('format');
  const rules = new Map<string, Manual>();
  for (const line of lines) {
    const [choice, asset, ...extra] = line.split(' ');
    if (
      extra.length ||
      (choice !== 'keep' && choice !== 'spam') ||
      !asset ||
      !assetPattern.test(asset) ||
      rules.has(asset)
    )
      throw new Error('rule');
    rules.set(asset, choice);
  }
  return rules;
}

export function writeRules(choices: ReadonlyMap<string, Decision>) {
  const lines = [header];
  for (const [asset, decision] of [...choices].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (decision === 'auto') continue;
    if (!assetPattern.test(asset)) throw new Error('asset');
    lines.push(decision + ' ' + asset);
  }
  const text = lines.join('\n') + '\n';
  if (lines.length === 1 || text.length > maxRuleBytes) throw new Error('size');
  return text;
}

export function planRules(
  rules: ReadonlyMap<string, Manual>,
  tokens: readonly { asset: string }[],
  choices: ReadonlyMap<string, Decision>,
) {
  const present = new Set(tokens.map((t) => t.asset));
  const additions = new Map<string, Manual>();
  let keep = 0,
    spam = 0,
    absent = 0,
    decided = 0;
  for (const [asset, decision] of rules) {
    if (!present.has(asset)) absent++;
    else if ((choices.get(asset) ?? 'auto') !== 'auto') decided++;
    else {
      additions.set(asset, decision);
      if (decision === 'keep') keep++;
      else spam++;
    }
  }
  return { keep, spam, absent, decided, additions };
}

// Saving a combined copy is independent of applying rules to this wallet.
export function combineRules(
  rules: ReadonlyMap<string, Manual>,
  choices: ReadonlyMap<string, Decision>,
  replacements: ReadonlySet<string>,
) {
  const combined = new Map(rules);
  const conflicts: { asset: string; file: Manual; preview: Manual }[] = [];
  let replaced = 0;
  for (const [asset, preview] of choices) {
    if (preview === 'auto') continue;
    const file = rules.get(asset);
    if (file && file !== preview) {
      conflicts.push({ asset, file, preview });
      if (!replacements.has(asset)) continue;
      replaced++;
    }
    combined.set(asset, preview);
  }
  // Both v1 labels are four ASCII bytes and contract IDs have a fixed width.
  const bytes = header.length + 1 + combined.size * ('keep '.length + '1:0x'.length + 40 + 1);
  return {
    combined,
    conflicts,
    added: combined.size - rules.size,
    replaced,
    tooLarge: bytes > maxRuleBytes,
  };
}

import { targets } from './csv-mapper';

type Target = (typeof targets)[number];
type Suggestion = { index: number; target: Target };

// Only explicit labels. Never infer direction, amounts or identifiers from row contents.
const aliases: Partial<Record<Target, string[]>> = {
  timestamp: ['when', 'transaction timestamp', 'transaction date time', '取引日時', '日時'],
  type: ['transaction type', 'action', '取引種別', '取引種類'],
  account: ['account name', '口座名'],
  sent_asset: ['asset out', 'asset sent', '送付資産', '送付通貨'],
  sent_quantity: ['amount out', 'amount sent', 'sent amount', '送付数量'],
  received_asset: ['asset in', 'asset received', '受取資産', '受取通貨'],
  received_quantity: ['amount in', 'amount received', 'received amount', '受取数量'],
  fee_asset: ['fee coin', 'fee currency', '手数料通貨'],
  fee_quantity: ['fee amount', '手数料数量'],
  to_account: ['destination account', '振替先口座'],
  id: ['transaction id', '取引id'],
};

function key(heading: string) {
  return heading
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ');
}

const dictionary = new Map<string, Target>();
for (const target of targets) {
  for (const label of [target, ...(aliases[target] ?? [])]) {
    dictionary.set(key(label), target);
  }
}

export function suggestColumns(
  headings: readonly string[],
  choices: readonly string[],
): Suggestion[] {
  if (headings.length !== choices.length) return [];
  const taken = new Set(choices);
  const candidates: Suggestion[] = [];
  const counts = new Map<Target, number>();
  headings.forEach((heading, index) => {
    const target = dictionary.get(key(heading));
    if (!target || taken.has(target) || choices[index] !== '') return;
    candidates.push({ index, target });
    counts.set(target, (counts.get(target) ?? 0) + 1);
  });
  return candidates.filter(({ target }) => counts.get(target) === 1);
}

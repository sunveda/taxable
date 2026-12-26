export const fieldsByCollection = {
  disposals: ['proceeds', 'costBasis', 'gain', 'sellingCosts', 'quantity'],
  'summary/form8949': ['proceeds', 'costBasis', 'gain'],
  income: ['value', 'quantity'],
  expenses: ['value', 'quantity'],
  lots: ['costBasis', 'quantity'],
} as const;

export type FigureField = (typeof fieldsByCollection)[keyof typeof fieldsByCollection][number];

export function selectFigure(path: string) {
  const parsed = /^\/(.+)\/(0|[1-9]\d*)\/(yearEnd\/)?([a-zA-Z]+)$/.exec(path);
  if (!parsed || !Object.hasOwn(fieldsByCollection, parsed[1]!)) return null;
  const collection = parsed[1] as keyof typeof fieldsByCollection;
  const index = Number(parsed[2]);
  if (!Number.isSafeInteger(index)) return null;
  const field = parsed[4]!;
  if (parsed[3] !== undefined)
    return collection === 'lots' && (field === 'costBasis' || field === 'quantity')
      ? ({ collection, index, field, yearEnd: true } as const)
      : null;
  const fields: readonly string[] = fieldsByCollection[collection];
  return fields.includes(field)
    ? { collection, index, field: field as FigureField, yearEnd: false as const }
    : null;
}

export const contributorPageSize = 50;

export function selectFormTotal(path: string) {
  const parts = path.split('/');
  if (
    parts.length !== 5 ||
    parts[0] !== '' ||
    parts[1] !== 'summary' ||
    parts[2] !== 'form8949Totals'
  )
    return null;
  const [, , , part, field] = parts;
  if (
    (part !== 'partI' && part !== 'partII') ||
    (field !== 'proceeds' && field !== 'costBasis' && field !== 'gain')
  )
    return null;
  return { part, field } as const;
}

const incomeCategories = [
  'staking',
  'mining',
  'airdrop',
  'interest',
  'hard_fork',
  'other',
] as const;

export function selectIncomeCategory(path: string) {
  return incomeCategories.find((category) => path === '/summary/income/' + category) ?? null;
}

export function selectJapaneseTotal(path: string) {
  if (path === '/summary/incomeTotal' || selectIncomeCategory(path)) return 'income';
  if (path === '/summary/expenses') return 'expenses';
  return null;
}

export const disposalTotalFields = ['proceeds', 'sellingCosts', 'costBasis', 'gain'] as const;

export const usTermBuckets = ['shortTerm', 'longTerm'] as const;

export function selectRecordTotal(path: string) {
  for (const bucket of usTermBuckets) {
    const field = disposalTotalFields.find((name) => path === '/summary/' + bucket + '/' + name);
    if (field) return { kind: 'us_term_total', collection: 'disposals', bucket, field } as const;
  }
  const field = disposalTotalFields.find((name) => path === '/summary/disposals/' + name);
  if (field) return { kind: 'jp_record_total', collection: 'disposals', field } as const;
  if (path === '/summary/ordinaryIncome')
    return { kind: 'us_ordinary_income', collection: 'income' } as const;
  const collection = selectJapaneseTotal(path);
  return collection ? ({ kind: 'jp_record_total', collection } as const) : null;
}

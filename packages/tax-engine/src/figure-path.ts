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

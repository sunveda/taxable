import { UploadVerification } from './schemas';

function summary(input: unknown, side: 'Before' | 'After') {
  const result = UploadVerification.safeParse(input);
  if (!result.success) throw new Error(`${side} must be a complete svdt-uploads-v1 summary.`);
  return result.data;
}

export function compareUploadSummaries(beforeInput: unknown, afterInput: unknown) {
  const before = summary(beforeInput, 'Before');
  const after = summary(afterInput, 'After');
  if (!before.imports.count && !before.brokerStatements.count)
    throw new Error('Before must contain at least one upload.');
  function compare(key: 'imports' | 'brokerStatements') {
    const a = before[key];
    const b = after[key];
    return { before: a.count, after: b.count, match: a.count === b.count && a.sha256 === b.sha256 };
  }
  const imports = compare('imports');
  const brokerStatements = compare('brokerStatements');
  return { match: imports.match && brokerStatements.match, imports, brokerStatements };
}

import { inventoryTables } from '@svdt/db';
import { z } from '@hono/zod-openapi';
import { ArchiveVerification, UploadVerification, VerificationGroup } from './schemas';

function parse<T extends z.ZodType>(
  schema: T,
  input: unknown,
  side: 'Before' | 'After',
  format: string,
): z.infer<T> {
  const result = schema.safeParse(input);
  if (!result.success) throw new Error(`${side} must be a complete ${format} summary.`);
  return result.data;
}

type Group = { count: number; sha256: string };
function compare(a: Group, b: Group) {
  return { before: a.count, after: b.count, match: a.count === b.count && a.sha256 === b.sha256 };
}

export function compareUploadSummaries(beforeInput: unknown, afterInput: unknown) {
  const before = parse(
    UploadVerification,
    beforeInput,
    'Before',
    UploadVerification.shape.format.value,
  );
  const after = parse(
    UploadVerification,
    afterInput,
    'After',
    UploadVerification.shape.format.value,
  );
  if (!before.imports.count && !before.brokerStatements.count)
    throw new Error('Before must contain at least one upload.');
  const imports = compare(before.imports, after.imports);
  const brokerStatements = compare(before.brokerStatements, after.brokerStatements);
  return { match: imports.match && brokerStatements.match, imports, brokerStatements };
}

export function compareArchiveSummaries(beforeInput: unknown, afterInput: unknown) {
  const before = parse(
    ArchiveVerification,
    beforeInput,
    'Before',
    ArchiveVerification.shape.format.value,
  );
  const after = parse(
    ArchiveVerification,
    afterInput,
    'After',
    ArchiveVerification.shape.format.value,
  );
  if (!before.priceSnapshots.count && !before.openingBalances.count && !before.calculations.count)
    throw new Error('Before must contain at least one saved archive record.');
  const priceSnapshots = compare(before.priceSnapshots, after.priceSnapshots);
  const openingBalances = compare(before.openingBalances, after.openingBalances);
  const calculations = compare(before.calculations, after.calculations);
  return {
    match: priceSnapshots.match && openingBalances.match && calculations.match,
    priceSnapshots,
    openingBalances,
    calculations,
  };
}

const groups = z.record(z.enum(inventoryTables), VerificationGroup);
const inventory = z.strictObject({
  format: z.literal('svdt-tenant-v1'),
  tables: groups.refine((t) => t.tenants.count === 1),
});
export function compareTenantInventories(beforeInput: unknown, afterInput: unknown) {
  const before = parse(inventory, beforeInput, 'Before', inventory.shape.format.value);
  const after = parse(inventory, afterInput, 'After', inventory.shape.format.value);
  return compareTables(before, after);
}

const database = z.strictObject({
  format: z.literal('svdt-database-v1'),
  tables: groups.refine((t) => t.tenants.count > 0),
});
export function compareDatabaseInventories(beforeInput: unknown, afterInput: unknown) {
  return compareTables(
    parse(database, beforeInput, 'Before', database.shape.format.value),
    parse(database, afterInput, 'After', database.shape.format.value),
  );
}
function compareTables(
  before: { tables: z.infer<typeof groups> },
  after: { tables: z.infer<typeof groups> },
) {
  if (!before.tables.users.count) throw new Error('Before must contain at least one user.');
  const tables = Object.fromEntries(
    inventoryTables.map((name) => [name, compare(before.tables[name], after.tables[name])]),
  );
  return { match: Object.values(tables).every((group) => group.match), tables };
}

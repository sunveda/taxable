import {
  createApiKey,
  databaseInventory,
  databaseReadiness,
  maxInventoryDetails,
  migrate,
  tenantInventory,
  type Database,
} from '@svdt/db';
import { z } from 'zod';

export const databaseInventoryAction = z
  .strictObject({
    svdt: z.literal('database-inventory'),
    detail: z.literal(true).optional(),
    tenantIds: z
      .array(z.uuid().toLowerCase())
      .nonempty()
      .refine((ids) => new Set(ids).size === ids.length),
  })
  .refine(({ detail, tenantIds }) => !detail || tenantIds.length <= maxInventoryDetails);

const tenantInventoryAction = z.strictObject({
  svdt: z.literal('tenant-inventory'),
  tenantId: z.uuid(),
});
export const inventoryAction = z.discriminatedUnion('svdt', [
  databaseInventoryAction,
  tenantInventoryAction,
]);

const actionSchema = z.discriminatedUnion('svdt', [
  z.object({ svdt: z.literal('bootstrap') }),
  z.object({ svdt: z.literal('migrate') }),
  z.object({ svdt: z.literal('readiness') }),
  databaseInventoryAction,
  tenantInventoryAction,
  z.object({
    svdt: z.literal('create-key'),
    name: z.string().trim().min(1),
    tenant: z.string().trim().min(1).optional(),
  }),
]);
type OperatorAction = z.infer<typeof actionSchema>;

/** Direct IAM invocation only. The Function URL always wraps HTTP input in a request context. */
export function operatorAction(event: unknown): OperatorAction | null {
  if (
    typeof event !== 'object' ||
    event === null ||
    'requestContext' in event ||
    !('svdt' in event)
  )
    return null;
  const action = actionSchema.safeParse(event);
  // Reject unknown or malformed commands before performing any database operation.
  if (!action.success) throw new Error('Invalid operator action');
  return action.data;
}

export async function runOperatorAction(
  action: OperatorAction,
  database: Database,
  migrations: URL,
  bootstrap: () => Promise<Record<string, unknown>>,
) {
  switch (action.svdt) {
    case 'database-inventory':
      return databaseInventory(database, action.tenantIds, action.detail, migrations);
    case 'tenant-inventory':
      return tenantInventory(database, action.tenantId);
    case 'readiness':
      return databaseReadiness(database, migrations);
    case 'bootstrap':
      return bootstrap();
    case 'migrate':
      return { applied: await migrate(database, migrations) };
    case 'create-key': {
      const applied = await migrate(database, migrations);
      const { key } = await createApiKey(database, action.tenant ?? 'direct', action.name);
      return { applied, key };
    }
  }
}

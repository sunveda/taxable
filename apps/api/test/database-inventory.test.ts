import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  createDatabase,
  createTenant,
  createUser,
  databaseInventory,
  migrate,
  schema,
  withTenant,
} from '@svdt/db';
import { expect, it, vi } from 'vitest';
import { operatorAction, runOperatorAction } from '../src/operator';
import {
  compareDatabaseDetails,
  compareDatabaseInventories,
  compareTenantInventories,
} from '../src/verification-comparison';

const missing = 'aaaaaaaa-0000-4000-8000-000000000000';
const command = (tenantIds: string[]) => ({ svdt: 'database-inventory', tenantIds });

it('requires a private operator request with an explicit, unique roster', () => {
  const valid = command([missing]);
  expect(operatorAction({ ...valid, requestContext: {} })).toBeNull();
  expect(operatorAction({ requestContext: {}, body: JSON.stringify(valid) })).toBeNull();
  for (const invalid of [
    { svdt: valid.svdt },
    command([]),
    command([missing, 'bad']),
    command([missing, missing.toUpperCase()]),
    { ...valid, detail: 'true' },
    {
      ...valid,
      detail: true,
      tenantIds: Array.from(
        { length: 1001 },
        (_, i) => missing.slice(0, -4) + String(i).padStart(4, '0'),
      ),
    },
    { ...valid, tenantId: missing },
  ]) {
    expect(() => operatorAction(invalid)).toThrow('Invalid operator action');
  }
});

it('locates differences by private roster position in the same snapshot without disclosing ids', async () => {
  const db = await createDatabase();
  try {
    await migrate(db);
    const [empty] = await db.db.select({ id: schema.tenants.id }).from(schema.tenants);
    const a = await createTenant(db, 'a', 'private first');
    const b = await createTenant(db, 'b', 'private second');
    await withTenant(db, a, (tx) => createUser(tx, a, 'private-user'));
    const ids = [b, empty!.id, a];
    const roster = { ...command(ids), detail: true };
    const capture = (tenantIds: string[]) =>
      runOperatorAction(
        operatorAction({ ...roster, tenantIds })!,
        db,
        new URL('../../../packages/db/migrations/', import.meta.url),
        vi.fn(),
      );
    expect(operatorAction({ ...roster, requestContext: {} })).toBeNull();
    const before = await databaseInventory(db, ids, true);
    if (before.format !== 'svdt-database-detail-v1') throw new Error('Expected details');
    const plain = await databaseInventory(db, ids);
    expect(before.tables).toEqual(plain.tables);
    expect(before.byTenant).toHaveLength(3);
    const again = await capture(ids.map((id) => id.toUpperCase()).reverse());
    expect(again).toEqual(before);
    expect(compareDatabaseDetails(roster, before, again)).toMatchObject({
      match: true,
      differences: [],
    });
    await db.exec("UPDATE svdt.users SET external_ref='private-edited'");
    await withTenant(db, b, (tx) => createUser(tx, b, 'private-new'));
    const after = await capture(ids);
    const result = compareDatabaseDetails(roster, before, after);
    expect(result.match).toBe(false);
    expect(result.differences).toEqual([
      { rosterPosition: 1, table: 'users', before: 0, after: 1 },
      { rosterPosition: 3, table: 'users', before: 1, after: 1 },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/sha256|[a-f0-9]{64}/);
    const output = JSON.stringify([before, after, result]);
    for (const id of [...ids, 'private']) expect(output).not.toContain(id);
    expect(() =>
      compareDatabaseDetails({ ...roster, tenantIds: [b, missing, a] }, before, after),
    ).toThrow(/roster/i);
    expect(() => compareDatabaseDetails(roster, plain, after)).toThrow(/complete/);
    expect(() =>
      compareDatabaseDetails(roster, before, { ...before, byTenant: before.byTenant.slice(1) }),
    ).toThrow();
    const modified = structuredClone(before);
    modified.byTenant[0]!.users.sha256 = '1'.repeat(64);
    expect(() => compareDatabaseDetails(roster, modified, after)).toThrow(/Before/);
    expect(() => compareDatabaseDetails(roster, before, modified)).toThrow(/After/);
    expect(() => compareDatabaseInventories(before, before)).toThrow();
    const dir = mkdtempSync(join(tmpdir(), 'svdt-private-details-'));
    try {
      const cli = fileURLToPath(new URL('../src/report-cli.ts', import.meta.url));
      writeFileSync(join(dir, 'before.json'), JSON.stringify(before));
      writeFileSync(join(dir, 'after.json'), JSON.stringify(after));
      writeFileSync(join(dir, 'private.json'), JSON.stringify(roster));
      const run = (file: string) =>
        spawnSync(
          process.execPath,
          ['--import', 'tsx', cli, 'compare-database-details', 'private.json', 'before.json', file],
          { encoding: 'utf8', env: { ...process.env, INIT_CWD: dir } },
        );
      const diff = run('after.json');
      expect(diff.status).toBe(2);
      expect(JSON.parse(diff.stdout)).toEqual(result);
      expect(diff.stderr).toBe('');
      expect(run('before.json')).toMatchObject({
        status: 1,
        stdout: '',
        stderr: expect.stringMatching(/distinct/),
      });
      writeFileSync(
        join(dir, 'private.json'),
        JSON.stringify({ ...roster, tenantIds: [a, b, missing] }),
      );
      const wrong = run('after.json');
      expect(wrong).toMatchObject({
        status: 1,
        stdout: '',
        stderr: expect.stringMatching(/roster/),
      });
      for (const value of [...ids, missing, dir]) expect(wrong.stderr).not.toContain(value);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    await db.exec('ALTER TABLE svdt.users DISABLE ROW LEVEL SECURITY');
    await expect(capture(ids)).rejects.toThrow('Database inventory unavailable');
  } finally {
    await db.close();
  }
}, 30000);

it('reconciles the whole database with every tenant and fails on hidden rows', async () => {
  const db = await createDatabase();
  const dir = mkdtempSync(join(tmpdir(), 'svdt database '));
  try {
    await migrate(db);
    const [direct] = await db.db.select({ id: schema.tenants.id }).from(schema.tenants);
    const a = await createTenant(db, 'alpha', 'private firm');
    const b = await createTenant(db, 'beta', 'second private firm');
    const ids = [a, b, direct!.id];
    const bootstrap = vi.fn(async () => ({}));
    const execute = vi.spyOn(db, 'exec');
    const capture = (ids: string[]) =>
      runOperatorAction(
        operatorAction(command(ids))!,
        db,
        new URL('../../../packages/db/migrations/', import.meta.url),
        bootstrap,
      );
    const empty = await capture(ids);
    expect(() => compareDatabaseInventories(empty, empty)).toThrow('at least one user');
    await withTenant(db, a, (tx) => createUser(tx, a, 'private-one'));
    await withTenant(db, b, (tx) => createUser(tx, b, 'private-two'));
    for (const wrong of [[a, b], [a, b, missing], [...ids, missing], [a, a, b], []]) {
      await expect(databaseInventory(db, wrong)).rejects.toThrow('Database inventory unavailable');
    }
    const before = await databaseInventory(db, ids);
    expect(before).toMatchObject({
      format: 'svdt-database-v1',
      tables: { tenants: { count: 3 }, users: { count: 2 } },
    });
    expect(Object.keys(before.tables).sort()).toEqual(Object.keys(schema).sort());
    expect(JSON.stringify(before)).not.toMatch(/private|alpha|beta/);
    for (const id of ids) expect(JSON.stringify(before)).not.toContain(id);
    const again = await capture(ids.map((s) => s.toUpperCase()).reverse());
    expect(again).toEqual(before);
    expect(bootstrap).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    expect(() => compareTenantInventories(before, again)).toThrow();
    expect(() =>
      compareDatabaseInventories(before, {
        ...before,
        tables: { ...before.tables, users: undefined },
      }),
    ).toThrow(/complete/);
    expect(() => compareDatabaseInventories({ ...before, extra: true }, before)).toThrow(
      /complete/,
    );
    await db.exec(
      "UPDATE svdt.users SET external_ref='private-edited' WHERE external_ref='private-two'",
    );
    const changed = await capture(ids);
    const result = compareDatabaseInventories(before, changed);
    expect(result.match).toBe(false);
    expect(result.tables.users).toEqual({ before: 2, after: 2, match: false });
    expect(Object.values(result.tables).filter((g) => !g.match)).toHaveLength(1);
    const cli = fileURLToPath(new URL('../src/report-cli.ts', import.meta.url));
    writeFileSync(join(dir, 'original.json'), JSON.stringify(before));
    const compare = (data: unknown, file = 'restored.json') => {
      writeFileSync(join(dir, 'restored.json'), JSON.stringify(data));
      return spawnSync(
        process.execPath,
        ['--import', 'tsx', cli, 'compare-databases', 'original.json', file],
        {
          encoding: 'utf8',
          env: { ...process.env, INIT_CWD: dir },
        },
      );
    };
    expect(compare(again).status).toBe(0);
    const failure = compare(changed);
    expect(failure.status).toBe(2);
    expect(JSON.parse(failure.stdout)).toEqual(result);
    expect(failure.stdout).not.toMatch(/private|[0-9a-f]{64}/);
    expect(compare(again, 'original.json')).toMatchObject({ status: 1, stdout: '' });
    expect(compare({})).toMatchObject({ status: 1, stdout: '' });
    await db.exec(
      "CREATE POLICY hide_rows ON svdt.users AS RESTRICTIVE FOR SELECT TO svdt_app USING (external_ref <> 'private-edited')",
    );
    await expect(capture(ids)).rejects.toThrow('Database inventory unavailable');
    await db.exec(
      'DROP POLICY hide_rows ON svdt.users; ALTER TABLE svdt.users DISABLE ROW LEVEL SECURITY',
    );
    await expect(capture(ids)).rejects.toThrow('Database inventory unavailable');
  } finally {
    await db.close();
    rmSync(dir, { force: true, recursive: true });
  }
}, 30000);

it('refuses to certify unrepresented tables, columns and empty-table schema drift', async () => {
  const db = await createDatabase();
  try {
    await migrate(db);
    const [tenant] = await db.db.select({ id: schema.tenants.id }).from(schema.tenants);
    const id = tenant!.id;
    await withTenant(db, id, (tx) => createUser(tx, id, 'synthetic'));
    const original = await databaseInventory(db, [id]);
    const invalid = async () => {
      for (const detail of [false, true]) {
        await expect(databaseInventory(db, [id], detail)).rejects.toThrow(
          /^Database inventory unavailable$/,
        );
      }
    };
    await db.exec(
      "CREATE TABLE svdt.unmapped_private_table (unmapped text); INSERT INTO svdt.unmapped_private_table VALUES ('private')",
    );
    await invalid();
    await db.exec(
      "DROP TABLE svdt.unmapped_private_table; ALTER TABLE svdt.users ADD COLUMN private_note text DEFAULT 'private'",
    );
    await invalid();
    await db.exec('ALTER TABLE svdt.users DROP COLUMN private_note');
    expect(await databaseInventory(db, [id])).toEqual(original);
    await db.exec('ALTER TABLE svdt.raw_blobs ALTER COLUMN size_bytes DROP NOT NULL');
    await invalid();
    await db.exec(
      'ALTER TABLE svdt.raw_blobs ALTER COLUMN size_bytes SET NOT NULL; ALTER TABLE svdt.raw_blobs ALTER COLUMN size_bytes TYPE bigint',
    );
    await invalid();
  } finally {
    await db.close();
  }
}, 30000);

it('rejects unlogged storage even when the rows match and accepts the logged repair', async () => {
  const db = await createDatabase();
  try {
    await migrate(db);
    const [tenant] = await db.db.select({ id: schema.tenants.id }).from(schema.tenants);
    const ids = [tenant!.id];
    const original = await databaseInventory(db, ids);
    for (const table of ['overrides', 'api_keys', 'schema_migrations']) {
      await db.exec(`ALTER TABLE svdt.${table} SET UNLOGGED`);
      for (const detail of [false, true]) {
        await expect(databaseInventory(db, ids, detail)).rejects.toThrow(
          /^Database inventory unavailable$/,
        );
      }
      await db.exec(`ALTER TABLE svdt.${table} SET LOGGED`);
      expect(await databaseInventory(db, ids)).toEqual(original);
    }
  } finally {
    await db.close();
  }
}, 30000);

it('checks the generated report zone expression and rejects a writable replacement', async () => {
  const db = await createDatabase();
  try {
    await migrate(db);
    const [tenant] = await db.db.select({ id: schema.tenants.id }).from(schema.tenants);
    const ids = [tenant!.id];
    const original = await databaseInventory(db, ids, true);
    for (const definition of [
      'text',
      'text GENERATED ALWAYS AS (svdt.saved_report_zone(id)) STORED',
    ]) {
      await db.exec(
        'ALTER TABLE svdt.saved_calculations DROP COLUMN recorded_zone, ADD COLUMN recorded_zone ' +
          definition,
      );
      for (const detail of [false, true]) {
        await expect(databaseInventory(db, ids, detail)).rejects.toThrow(
          /^Database inventory unavailable$/,
        );
      }
    }
    await db.exec(
      'ALTER TABLE svdt.saved_calculations DROP COLUMN recorded_zone, ADD COLUMN recorded_zone text GENERATED ALWAYS AS (svdt.saved_report_zone(report_json)) STORED',
    );
    expect(await databaseInventory(db, ids, true)).toEqual(original);
  } finally {
    await db.close();
  }
}, 30000);

it('checks defaults on empty tables without evaluating them or returning their SQL', async () => {
  const db = await createDatabase();
  try {
    await migrate(db);
    const [tenant] = await db.db.select({ id: schema.tenants.id }).from(schema.tenants);
    const ids = [tenant!.id];
    const original = await databaseInventory(db, ids, true);
    await db.exec(`CREATE SEQUENCE svdt.unused;
      CREATE FUNCTION svdt.now() RETURNS timestamptz LANGUAGE sql AS
        $$ SELECT to_timestamp(nextval('svdt.unused')) $$`);
    for (const [column, changed, correct] of [
      ['imports ALTER COLUMN id', 'DROP DEFAULT', 'SET DEFAULT gen_random_uuid()'],
      ['overrides ALTER COLUMN created_at', 'SET DEFAULT now()', 'SET DEFAULT clock_timestamp()'],
      ['events ALTER COLUMN updated_at', 'SET DEFAULT svdt.now()', 'SET DEFAULT now()'],
      ['accounts ALTER COLUMN name', "SET DEFAULT 'private'", 'DROP DEFAULT'],
    ]) {
      await db.exec(`ALTER TABLE svdt.${column} ${changed}`);
      for (const detail of [false, true]) {
        await expect(databaseInventory(db, ids, detail)).rejects.toThrow(
          /^Database inventory unavailable$/,
        );
      }
      await db.exec(`ALTER TABLE svdt.${column} ${correct}`);
      expect(await databaseInventory(db, ids, true)).toEqual(original);
    }
    await db.exec(`DO $$ BEGIN
      IF (SELECT is_called FROM svdt.unused) THEN RAISE EXCEPTION 'default evaluated'; END IF;
    END $$`);
  } finally {
    await db.close();
  }
}, 30000);

it('matches the deployment migration bundle exactly without applying or exposing versions', async () => {
  const db = await createDatabase();
  const dir = mkdtempSync(join(tmpdir(), 'svdt-inventory-bundle-'));
  const source = new URL('../../../packages/db/migrations/', import.meta.url);
  const bootstrap = vi.fn();
  try {
    await migrate(db);
    const [tenant] = await db.db.select({ id: schema.tenants.id }).from(schema.tenants);
    const ids = [tenant!.id];
    await withTenant(db, ids[0]!, (tx) => createUser(tx, ids[0]!, 'synthetic'));
    const original = await databaseInventory(db, ids);
    const reject = async (bundle = source) => {
      for (const detail of [false, true]) {
        const action = operatorAction(detail ? { ...command(ids), detail } : command(ids))!;
        await expect(runOperatorAction(action, db, bundle, bootstrap)).rejects.toThrow(
          /^Database inventory unavailable$/,
        );
      }
    };
    const empty = pathToFileURL(dir + '/');
    await reject(empty);
    writeFileSync(join(dir, '0001_init.sql'), 'select 1;');
    await reject(empty);
    await db.exec("DELETE FROM svdt.schema_migrations WHERE version = '0003_broker_statements'");
    await reject();
    await db.exec(
      "INSERT INTO svdt.schema_migrations(version) VALUES ('0003_broker_statements'), ('private-extra-version')",
    );
    await reject();
    await db.exec("DELETE FROM svdt.schema_migrations WHERE version = 'private-extra-version'");
    expect(await databaseInventory(db, ids)).toEqual(original);
    await db.exec(
      "ALTER TABLE svdt.schema_migrations DROP CONSTRAINT schema_migrations_pkey; INSERT INTO svdt.schema_migrations(version) VALUES ('0001_init')",
    );
    await reject();
    expect(bootstrap).not.toHaveBeenCalled();
  } finally {
    await db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);

it('rejects a readable restore with changed tenant policies or application grants', async () => {
  const db = await createDatabase();
  try {
    await migrate(db);
    const [tenant] = await db.db.select({ id: schema.tenants.id }).from(schema.tenants);
    const ids = [tenant!.id];
    const original = await databaseInventory(db, ids);
    for (const [change, repair] of [
      [
        'ALTER POLICY tenant_isolation ON svdt.tenants USING (true)',
        'ALTER POLICY tenant_isolation ON svdt.tenants USING (id = svdt.current_tenant())',
      ],
      [
        'ALTER POLICY tenant_isolation ON svdt.imports WITH CHECK (true)',
        'ALTER POLICY tenant_isolation ON svdt.imports WITH CHECK (tenant_id = svdt.current_tenant())',
      ],
      [
        'CREATE POLICY additional ON svdt.saved_calculations FOR SELECT USING (true)',
        'DROP POLICY additional ON svdt.saved_calculations',
      ],
      ['REVOKE INSERT ON svdt.imports FROM svdt_app', 'GRANT INSERT ON svdt.imports TO svdt_app'],
      [
        'GRANT UPDATE (content) ON svdt.raw_blobs TO PUBLIC',
        'REVOKE UPDATE (content) ON svdt.raw_blobs FROM PUBLIC',
      ],
      ['GRANT SELECT ON svdt.api_keys TO svdt_app', 'REVOKE SELECT ON svdt.api_keys FROM svdt_app'],
      [
        'REVOKE EXECUTE ON FUNCTION svdt.authenticate(text) FROM svdt_app',
        'GRANT EXECUTE ON FUNCTION svdt.authenticate(text) TO svdt_app',
      ],
      [
        'GRANT EXECUTE ON FUNCTION svdt.purge_user(uuid) TO PUBLIC',
        'REVOKE EXECUTE ON FUNCTION svdt.purge_user(uuid) FROM PUBLIC',
      ],
    ] as const) {
      await db.exec(change);
      for (const detail of [false, true]) {
        await expect(databaseInventory(db, ids, detail)).rejects.toThrow(
          /^Database inventory unavailable$/,
        );
      }
      await db.exec(repair);
      expect(await databaseInventory(db, ids)).toEqual(original);
    }
  } finally {
    await db.close();
  }
}, 30000);

it('requires the migrated value checks even on empty tables and accepts renamed checks', async () => {
  const db = await createDatabase();
  try {
    await migrate(db);
    const [tenant] = await db.db.select({ id: schema.tenants.id }).from(schema.tenants);
    const ids = [tenant!.id];
    const original = await databaseInventory(db, ids, true);
    const reject = async (change: string) => {
      await db.exec(change);
      for (const detail of [false, true]) {
        await expect(databaseInventory(db, ids, detail)).rejects.toThrow(
          /^Database inventory unavailable$/,
        );
      }
    };
    const balances = 'ALTER TABLE svdt.opening_balances';
    await reject(`${balances} DROP CONSTRAINT opening_balances_currency_check`);
    await reject(`${balances} ADD CONSTRAINT widened CHECK (currency IN ('USD', 'JPY', 'EUR'))`);
    await reject(`${balances} DROP CONSTRAINT widened,
      ADD CONSTRAINT renamed CHECK (currency IN ('USD', 'JPY')) NOT VALID`);
    await db.exec(`${balances} VALIDATE CONSTRAINT renamed`);
    expect(await databaseInventory(db, ids, true)).toEqual(original);
    await reject(`${balances} ADD CONSTRAINT duplicate CHECK (currency IN ('USD', 'JPY'))`);
    await db.exec(`${balances} DROP CONSTRAINT duplicate`);
    await reject("ALTER TABLE svdt.accounts ADD CONSTRAINT private_rule CHECK (name <> 'private')");
    await db.exec('ALTER TABLE svdt.accounts DROP CONSTRAINT private_rule');
    await reject(
      'ALTER TABLE svdt.import_write_counts DROP CONSTRAINT import_write_counts_upserted_check, ADD CHECK (upserted >= 0) NOT ENFORCED',
    );
    await db.exec(
      'ALTER TABLE svdt.import_write_counts DROP CONSTRAINT import_write_counts_upserted_check, ADD CHECK (upserted >= 0)',
    );
    expect(await databaseInventory(db, ids, true)).toEqual(original);
    await reject(
      'ALTER TABLE svdt.price_snapshots DROP CONSTRAINT price_snapshots_quotes_check, ADD CHECK (jsonb_array_length(quotes) BETWEEN 1 AND 10001)',
    );
  } finally {
    await db.close();
  }
}, 30000);

it('checks restored primary, unique and foreign keys even on empty tables', async () => {
  const db = await createDatabase();
  try {
    await migrate(db);
    const [tenant] = await db.db.select({ id: schema.tenants.id }).from(schema.tenants);
    const ids = [tenant!.id];
    await withTenant(db, ids[0]!, (tx) => createUser(tx, ids[0]!, 'synthetic'));
    const original = await databaseInventory(db, ids);
    const invalid = async (change: string) => {
      await db.exec(change);
      for (const detail of [false, true]) {
        await expect(databaseInventory(db, ids, detail)).rejects.toThrow(
          /^Database inventory unavailable$/,
        );
      }
    };
    await invalid('ALTER TABLE svdt.users DROP CONSTRAINT users_tenant_id_external_ref_key');
    await invalid(
      'ALTER TABLE svdt.users ADD CONSTRAINT private_key UNIQUE NULLS NOT DISTINCT (tenant_id, external_ref)',
    );
    await db.exec(
      'ALTER TABLE svdt.users DROP CONSTRAINT private_key, ADD CONSTRAINT renamed UNIQUE (tenant_id, external_ref)',
    );
    expect(await databaseInventory(db, ids)).toEqual(original);

    await invalid('ALTER TABLE svdt.opening_balances DROP CONSTRAINT opening_balances_pkey');
    await invalid('ALTER TABLE svdt.opening_balances ADD PRIMARY KEY (tenant_id, id)');
    await db.exec(
      'ALTER TABLE svdt.opening_balances DROP CONSTRAINT opening_balances_pkey, ADD PRIMARY KEY (tenant_id, user_id, id)',
    );
    await invalid('CREATE UNIQUE INDEX unwanted ON svdt.opening_balances(tenant_id, user_id)');
    await db.exec('DROP INDEX svdt.unwanted');

    const table = 'ALTER TABLE svdt.opening_balances';
    const fk =
      'ADD CONSTRAINT restored_fk FOREIGN KEY (tenant_id, user_id) REFERENCES svdt.users(tenant_id, id)';
    await invalid(table + ' DROP CONSTRAINT opening_balances_tenant_id_user_id_fkey');
    await invalid(table + ' ' + fk);
    await invalid(table + ' DROP CONSTRAINT restored_fk, ' + fk + ' ON DELETE CASCADE NOT VALID');
    await db.exec(table + ' VALIDATE CONSTRAINT restored_fk');
    expect(await databaseInventory(db, ids)).toEqual(original);
    await invalid(table + ' DISABLE TRIGGER ALL');
    await db.exec(table + ' ENABLE TRIGGER ALL');
    expect(await databaseInventory(db, ids)).toEqual(original);
  } finally {
    await db.close();
  }
}, 30000);

it('rejects a reset or exhausted correction sequence and never consumes a sequence value', async () => {
  const db = await createDatabase();
  try {
    await migrate(db);
    const [tenant] = await db.db.select({ id: schema.tenants.id }).from(schema.tenants);
    const id = tenant!.id;
    await withTenant(db, id, (tx) => createUser(tx, id, 'synthetic'));
    const append = `INSERT INTO svdt.overrides (tenant_id,user_id,event_id,author,action)
                  SELECT tenant_id,id,'event','synthetic','{}' FROM svdt.users`;
    const invalid = async () =>
      expect(databaseInventory(db, [id], true)).rejects.toThrow(/^Database inventory unavailable$/);
    await db.exec(append);
    const original = await databaseInventory(db, [id], true);
    await db.exec('ALTER TABLE svdt.overrides ALTER COLUMN seq RESTART WITH 1');
    await invalid();
    await db.exec('ALTER TABLE svdt.overrides ALTER COLUMN seq RESTART WITH 2');
    expect(await databaseInventory(db, [id], true)).toEqual(original);
    await db.exec(append);
    expect(
      (
        await db.db
          .select({ seq: schema.overrides.seq })
          .from(schema.overrides)
          .orderBy(schema.overrides.seq)
      ).map((r) => r.seq),
    ).toEqual([1, 2]);
    await db.exec("SELECT setval('svdt.overrides_seq_seq', 1, true)");
    await invalid();
    await db.exec("SELECT setval('svdt.overrides_seq_seq', 9223372036854775807, true)");
    await invalid();
    await db.exec('ALTER SEQUENCE svdt.overrides_seq_seq RESTART WITH 8 CYCLE');
    await invalid();
    await db.exec('ALTER SEQUENCE svdt.overrides_seq_seq NO CYCLE');
    expect((await databaseInventory(db, [id])).tables.overrides.count).toBe(2);
    await db.exec('ALTER TABLE svdt.overrides ALTER COLUMN seq SET GENERATED BY DEFAULT');
    await invalid();
    await db.exec(
      'ALTER TABLE svdt.overrides ALTER COLUMN seq SET GENERATED ALWAYS RESTART WITH 2',
    );
    await db.exec(append);
    await invalid();
  } finally {
    await db.close();
  }
}, 30000);

it('keeps private roster errors out of command output and refuses local fallback', () => {
  const cli = fileURLToPath(new URL('../src/tenant-inventory-cli.ts', import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'svdt-operators-'));
  try {
    for (const input of [
      JSON.stringify(command([missing])),
      JSON.stringify(command([missing, missing])),
      'private-invalid',
    ]) {
      writeFileSync(join(dir, 'private.json'), input);
      const run = spawnSync(
        process.execPath,
        ['--import', 'tsx', cli, '--database', 'private.json'],
        {
          encoding: 'utf8',
          env: { ...process.env, INIT_CWD: dir, DATABASE_URL: '', POSTGRES_URL: '' },
        },
      );
      expect(run).toMatchObject({
        status: 1,
        stdout: '',
        stderr: expect.stringMatching(/^Tenant inventory unavailable\./),
      });
      expect(run.stderr).not.toMatch(/private|aaaaaaaa/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 15000);

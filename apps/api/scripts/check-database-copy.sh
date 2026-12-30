#!/usr/bin/env bash
# Exercise the actual CLI and pg_dump/restore in a disposable local PostgreSQL 18 instance.
set -euo pipefail
cd "$(dirname "$0")/../../.."
umask 077
work=$(mktemp -d)
container=''
cleanup() {
  if [[ -n "$container" ]]; then docker rm -f "$container" >/dev/null; fi
  rm -rf "$work"
}
trap cleanup EXIT
password=$(openssl rand -hex 24)
container=$(docker run --detach --rm --publish 127.0.0.1::5432 \
  -e POSTGRES_PASSWORD="$password" -e POSTGRES_DB=original postgres:18)
pg() { docker exec -i "$container" "$@"; }
for attempt in {1..60}; do
  if pg pg_isready -h 127.0.0.1 -U postgres -d original >/dev/null; then break; fi
  sleep 1
done
pg pg_isready -h 127.0.0.1 -U postgres -d original
port=$(docker port "$container" 5432/tcp | sed -n 's/^127\.0\.0\.1://p')
[[ "$port" =~ ^[0-9]+$ ]]
base="postgres://postgres:$password@127.0.0.1:$port"
tenant=00000000-0000-4000-8000-000000000001
api() { pnpm --filter @svdt/api --silent "$@"; }
unset DATABASE_CA_CERT POSTGRES_URL DATABASE_URL
DATABASE_URL="$base/original" api migrate
pg psql -X -1 -v ON_ERROR_STOP=1 -U postgres original < apps/api/scripts/inventory-fixture.sql
# A newly migrated database also has an empty consumer tenant. Freeze the
# source roster once, never derive the expected list from the restored database.
pg psql -XAt -v ON_ERROR_STOP=1 -U postgres original -c \
  "SELECT json_build_object('svdt', 'database-inventory', 'tenantIds', json_agg(id)) FROM svdt.tenants" > "$work/roster.json"
DATABASE_URL="$base/original" api tenant-inventory --database "$work/roster.json" > "$work/before-all.json"
node -e 'console.log(JSON.stringify({...require(process.argv[1]), detail:true}))' \
  "$work/roster.json" > "$work/detailed-roster.json"
capture_details() {
  DATABASE_URL="$base/$1" api tenant-inventory --database "$work/detailed-roster.json" > "$work/$2.json"
}
compare_details() {
  api report compare-database-details "$work/detailed-roster.json" "$work/source-details.json" "$work/$1.json"
}
capture_details original source-details
DATABASE_URL="$base/original" api tenant-inventory "$tenant" > "$work/original.json"
pg createdb -U postgres restored
pg pg_dump -U postgres -Fc original | pg pg_restore -U postgres --exit-on-error -d restored
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c "ALTER DATABASE restored SET timezone TO 'Asia/Tokyo'"
DATABASE_URL="$base/restored" api tenant-inventory "$tenant" > "$work/restored.json"
api report compare-tenants "$work/original.json" "$work/restored.json" > "$work/matched.json"
DATABASE_URL="$base/restored" api tenant-inventory --database "$work/roster.json" > "$work/after-all.json"
api report compare-databases "$work/before-all.json" "$work/after-all.json" > "$work/all.json"
capture_details restored restored-details
compare_details restored-details > "$work/matching-details.json"

expect_invalid_restore() {
  local rc=0
  DATABASE_URL="$base/restored" api tenant-inventory --database "$work/detailed-roster.json" \
    > "$work/invalid.json" 2> "$work/invalid.log" || rc=$?
  [[ "$rc" == 1 && ! -s "$work/invalid.json" ]]
  grep -q 'Tenant inventory unavailable' "$work/invalid.log"
}
# DROP EXPRESSION retains all existing values but allows later writes to forge the zone.
[[ "$(pg psql -XAt -v ON_ERROR_STOP=1 -U postgres restored -c \
  'SELECT recorded_zone FROM svdt.saved_calculations')" == 'Asia/Tokyo' ]]
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c \
  'ALTER TABLE svdt.saved_calculations ALTER COLUMN recorded_zone DROP EXPRESSION'
expect_invalid_restore
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c \
  'ALTER TABLE svdt.saved_calculations DROP COLUMN recorded_zone,
    ADD COLUMN recorded_zone text GENERATED ALWAYS AS (svdt.saved_report_zone(report_json)) STORED'
capture_details restored repaired-zone
compare_details repaired-zone > "$work/verified-zone.json"
echo 'Verified restored report zone. Rejected a writable copy with identical data.'

# The restored rows can remain identical while the next edit would reuse seq=1.
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c \
  'ALTER TABLE svdt.overrides ALTER COLUMN seq RESTART WITH 1'
expect_invalid_restore
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c \
  'ALTER TABLE svdt.overrides ALTER COLUMN seq RESTART WITH 2'
capture_details restored safe-gap
compare_details safe-gap > "$work/verified-gap.json"
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c \
  'ALTER TABLE svdt.users ADD COLUMN untracked_field text'
expect_invalid_restore
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c \
  'ALTER TABLE svdt.users DROP COLUMN untracked_field'
echo 'Rejected a reset correction counter and an untracked column in the restored database.'

# Staging tables can contain every original row without surviving a crash.
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c \
  'ALTER TABLE svdt.broker_statements SET UNLOGGED'
expect_invalid_restore
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c \
  'ALTER TABLE svdt.broker_statements SET LOGGED'
capture_details restored repaired-storage
compare_details repaired-storage > "$work/repaired-storage-match.json"
echo 'Rejected an unlogged broker table. Verified the logged repair.'

# Existing imports still match even when a new import would have no ID.
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c \
  'ALTER TABLE svdt.imports ALTER COLUMN id DROP DEFAULT'
expect_invalid_restore
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c \
  'ALTER TABLE svdt.imports ALTER COLUMN id SET DEFAULT gen_random_uuid();
   ALTER TABLE svdt.overrides ALTER COLUMN created_at SET DEFAULT now()'
expect_invalid_restore
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c \
  'ALTER TABLE svdt.overrides ALTER COLUMN created_at SET DEFAULT clock_timestamp()'
capture_details restored repaired-defaults
compare_details repaired-defaults > "$work/repaired-defaults-match.json"
echo 'Rejected missing import IDs and changed correction timestamps. Verified the repaired defaults.'

# A restored rule must cover existing rows and still apply to future writes.
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c \
  'ALTER TABLE svdt.broker_statements DROP CONSTRAINT broker_statements_line_count_check,
     ADD CONSTRAINT restored_limit CHECK (line_count BETWEEN 1 AND 1001)'
expect_invalid_restore
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c \
  'ALTER TABLE svdt.broker_statements DROP CONSTRAINT restored_limit,
     ADD CONSTRAINT restored_limit CHECK (line_count BETWEEN 1 AND 1000) NOT VALID'
expect_invalid_restore
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c \
  'ALTER TABLE svdt.broker_statements VALIDATE CONSTRAINT restored_limit'
capture_details restored repaired-checks
compare_details repaired-checks > "$work/repaired-checks-match.json"
echo 'Rejected a wider and an unvalidated statement limit. Verified the renamed and validated rule.'

# Matching rows do not prove that the post-data part of a restore ran.
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c \
  'ALTER TABLE svdt.users DROP CONSTRAINT users_tenant_id_external_ref_key'
expect_invalid_restore
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c \
  'ALTER TABLE svdt.users ADD CONSTRAINT renamed UNIQUE (tenant_id, external_ref);
   ALTER TABLE svdt.import_write_counts DISABLE TRIGGER ALL'
expect_invalid_restore
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c \
  'ALTER TABLE svdt.import_write_counts ENABLE TRIGGER ALL'
capture_details restored repaired-keys
compare_details repaired-keys > "$work/repaired-keys-match.json"
echo 'Rejected a missing uniqueness constraint and disabled foreign key checks. Verified the repaired copy.'

# The ledger must reflect the exact release, even with every application row intact.
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c \
  "DELETE FROM svdt.schema_migrations WHERE version = '0003_broker_statements'"
expect_invalid_restore
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c \
  "INSERT INTO svdt.schema_migrations(version) VALUES ('0003_broker_statements'), ('unexpected_release')"
expect_invalid_restore
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c \
  "DELETE FROM svdt.schema_migrations WHERE version = 'unexpected_release'"
capture_details restored repaired-history
compare_details repaired-history > "$work/repaired-history-match.json"
echo 'Rejected missing and unexpected migration versions. Verified the repaired history.'

# Matching rows are insufficient if a restored application can no longer import
# or can now edit original files. Verify both repairs without touching a row.
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c \
  'REVOKE INSERT ON svdt.imports FROM svdt_app'
expect_invalid_restore
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c \
  'GRANT INSERT ON svdt.imports TO svdt_app;
   GRANT UPDATE (content) ON svdt.raw_blobs TO PUBLIC'
expect_invalid_restore
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c \
  'REVOKE UPDATE (content) ON svdt.raw_blobs FROM PUBLIC'
capture_details restored repaired-access
compare_details repaired-access > "$work/repaired-access-match.json"
echo 'Rejected missing import access and an unexpected column grant. Verified the repaired permissions.'

# The inventory uses explicit tenant filters. A wider policy could otherwise
# leave both tenant digests unchanged. A write-only mismatch is invisible too.
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c \
  'CREATE POLICY additional ON svdt.users FOR SELECT USING (true)'
expect_invalid_restore
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c \
  'DROP POLICY additional ON svdt.users;
   ALTER POLICY tenant_isolation ON svdt.imports WITH CHECK (true)'
expect_invalid_restore
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c \
  'ALTER POLICY tenant_isolation ON svdt.imports WITH CHECK (tenant_id = svdt.current_tenant())'
capture_details restored repaired-policies
compare_details repaired-policies > "$work/repaired-policies-match.json"
echo 'Rejected broader read and write policies. Verified the repaired tenant policies.'

# Keep the data unchanged. Neither authentication nor deletion should be
# attempted just to find out whether their grants survived the restore.
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c \
  'REVOKE EXECUTE ON FUNCTION svdt.authenticate(text) FROM svdt_app'
expect_invalid_restore
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c \
  'GRANT EXECUTE ON FUNCTION svdt.authenticate(text) TO svdt_app;
   GRANT EXECUTE ON FUNCTION svdt.purge_user(uuid) TO PUBLIC'
expect_invalid_restore
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c \
  'REVOKE EXECUTE ON FUNCTION svdt.purge_user(uuid) FROM PUBLIC'
capture_details restored repaired-functions
compare_details repaired-functions > "$work/repaired-functions-match.json"
echo 'Rejected missing authentication access and public deletion access. Verified the repaired grants.'

# Change only the parsed broker line. Both original byte strings and all counts still match.
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c "UPDATE svdt.broker_statements SET lines = '[{}]'"
DATABASE_URL="$base/restored" api tenant-inventory "$tenant" > "$work/changed.json"
rc=0
api report compare-tenants "$work/original.json" "$work/changed.json" > "$work/different.json" || rc=$?
[[ "$rc" == 2 ]]
DATABASE_URL="$base/restored" api tenant-inventory --database "$work/roster.json" > "$work/changed-all.json"
rc=0
api report compare-databases "$work/before-all.json" "$work/changed-all.json" > "$work/all-different.json" || rc=$?
[[ "$rc" == 2 ]]
capture_details restored changed-details
rc=0
compare_details changed-details > "$work/detail-differences.json" || rc=$?
[[ "$rc" == 2 ]]

# An unexpected tenant must invalidate the capture even when it has no users.
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c "INSERT INTO svdt.tenants(slug,name) VALUES ('extra','Extra')"
rc=0
DATABASE_URL="$base/restored" api tenant-inventory --database "$work/roster.json" > "$work/unexpected.json" 2> "$work/error" || rc=$?
[[ "$rc" == 1 && ! -s "$work/unexpected.json" ]]
grep -q 'Tenant inventory unavailable' "$work/error"

node - "$work" <<'JS'
const assert = require('node:assert/strict');
const {tables,match} = require(process.argv[2] + '/matched.json');
assert.equal(match, true);
assert.equal(Object.keys(tables).length, 12);
for (const [name, group] of Object.entries(tables)) {
  assert.equal(group.before, name === 'users' ? 2 : 1);
  assert.deepEqual(group, { before: group.before, after: group.before, match: true });
}
const changed = require(process.argv[2] + '/different.json');
assert.deepEqual(changed, { match: false, tables: {
  ...tables, brokerStatements: { before: 1, after: 1, match: false },
}});
const all = require(process.argv[2] + '/all.json');
const different = require(process.argv[2] + '/all-different.json');
const tenants = { before: 2, after: 2, match: true };
assert.deepEqual(all, { match: true, tables: { ...tables, tenants } });
assert.deepEqual(different, { match: false, tables: { ...changed.tables, tenants } });
const roster = require(process.argv[2] + '/detailed-roster.json');
const position = roster.tenantIds.indexOf('00000000-0000-4000-8000-000000000001') + 1;
assert.ok(position > 0);
assert.deepEqual(require(process.argv[2] + '/matching-details.json'), { ...all, differences: [] });
assert.deepEqual(require(process.argv[2] + '/detail-differences.json'), {
  ...different, differences: [{ rosterPosition: position, table: 'brokerStatements', before: 1, after: 1 }],
});
console.log('Detailed comparison located the edited broker line by private roster position.');
console.log('Restore verified across both tenants. Detected a changed broker line and rejected an unexpected empty tenant.');
JS

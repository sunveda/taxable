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
DATABASE_URL="$base/original" api tenant-inventory "$tenant" > "$work/original.json"
pg createdb -U postgres restored
pg pg_dump -U postgres -Fc original | pg pg_restore -U postgres --exit-on-error -d restored
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c "ALTER DATABASE restored SET timezone TO 'Asia/Tokyo'"
DATABASE_URL="$base/restored" api tenant-inventory "$tenant" > "$work/restored.json"
api report compare-tenants "$work/original.json" "$work/restored.json" > "$work/matched.json"

# Change only the parsed broker line. Both original byte strings and all counts still match.
pg psql -X -v ON_ERROR_STOP=1 -U postgres restored -c "UPDATE svdt.broker_statements SET lines = '[{}]'"
DATABASE_URL="$base/restored" api tenant-inventory "$tenant" > "$work/changed.json"
rc=0
api report compare-tenants "$work/original.json" "$work/changed.json" > "$work/different.json" || rc=$?
[[ "$rc" == 2 ]]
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
console.log('PostgreSQL restore matched all 12 tables and detected a changed broker line.');
JS

# svdt-cloud

**The crypto tax engine you can actually check.**

svdt-cloud computes crypto capital gains and income, **explains every number** back to the
transaction that caused it, and **ranks the fixes that actually change your tax bill**.
One engine serves:

- **Consumers:** web app first; iOS and Android later.
- **Platforms:** exchanges, brokers, and wallets, via a Tax API, an embeddable tax center, and 1099-DA / DAC8 / CARF reporting.

Launch jurisdictions: **United States** and **Japan**
([ADR-0013](./docs/adr/0013-launch-jurisdiction.md), [ADR-0015](./docs/adr/0015-japan-second-jurisdiction.md)).

## Start here

1. [Gap analysis](./docs/research/gap-analysis.md): why this product, and where incumbents fall short
2. [Product spec](./docs/spec/product-spec.md): what we're building, and in which phase
3. [Tax engine spec](./docs/spec/tax-engine-spec.md): how the numbers are computed; §13 shows what's implemented
4. [Architecture diagrams](./docs/architecture/README.md): context, components, and flows
5. [ADR index](./docs/adr/README.md): key technical decisions

For US broker statements, see the [1099-DA CSV format and API example](docs/spec/broker-statement-csv.md). To declare opening balances, reuse price quotes or compare US and Japanese calculations, see [price snapshots and report verification](docs/spec/calculation-provenance.md).

## Repository layout

See [ADR-0002](./docs/adr/0002-monorepo-structure.md) and [ADR-0016](./docs/adr/0016-tooling-baseline.md).

```
apps/
  web/          Next.js app (Japanese/English): overview, import, transactions, fix queue, report
  api/          HTTP API (Hono, OpenAPI 3.1): imports, events, overrides, calculations
  mobile/       reserved for the Expo iOS/Android app
packages/
  domain/       shared types: ledger events, Decimal, time zones
  rule-packs/   jurisdiction rules as cited data: us, jp
  importers/    CSV importers (Coinbase, Kraken, bitFlyer, Coincheck, canonical) + transfer matching
  tax-engine/   pure, deterministic calculation engine + golden and property tests
  db/           Postgres schema, SQL migrations, row-level security, data access
  config/       shared tsconfig
docs/           research · spec · adr
```

## Development

Requires Node 22 and pnpm 10 (`corepack enable`).

```sh
pnpm install
pnpm test        # unit, golden-scenario and property tests
pnpm lint        # includes platform-neutral/determinism guardrails for shared packages
pnpm typecheck
pnpm build
pnpm --filter @svdt/web dev   # http://localhost:3000
```

### Web app

`pnpm --filter @svdt/web dev` runs the app. Without configuration it uses a built-in placeholder
backend (in-memory, seeded with Japanese sample data) so every screen works. To use the real API,
set `SVDT_API_URL`, `SVDT_API_KEY` and `SVDT_USER_ID` (the app acts as that one user until session
login exists).

### Check a redacted exchange CSV locally

[Compare the import behavior of a private CSV and its redacted copy](docs/spec/data-ingestion-spec.md#check-a-redacted-exchange-fixture) before adding a test fixture. The command reads two local files. The checker covers 13 exchange CSV formats, including Crypto.com Token Wallet, GMO Coin, bitbank, BitTrade and SBI VC Trade. It checks whether redaction changes transaction groupings or how the importer handles warnings. Use `--locate` before the paths to see the affected lines and columns without printing cell values. Add `--check-redaction` to flag original IDs, addresses and notes reused as whole cells. For custom fields, include their positions with `--review-columns=8,9` alongside `--check-redaction`. A structural match still requires a separate privacy review.

### AWS deployment

The web app and API run as separate Lambda functions in Sydney (`ap-southeast-2`).
[SunVeda infrastructure](https://github.com/sunveda/iac/tree/main/taxable) manages both Function URLs,
the upload bucket and the private RDS for PostgreSQL instance.

Compare independently downloaded full ledger exports [before and after a data move](docs/spec/canonical-csv.md#compare-two-full-ledgers). The ledger comparison covers exported transactions, import metadata and correction history. For original CSVs, [verify the stored bytes and compare the upload summaries](docs/spec/canonical-csv.md#verify-original-uploads). For saved calculations, opening declarations and price snapshots, [compare saved archives](docs/spec/calculation-provenance.md#compare-saved-archives-across-deployments). All comparison commands run offline.

#### Web

`pnpm --filter @svdt/web build:lambda` packages the standalone Next.js server for
`svdt-taxable-web`. The [web deployment workflow](.github/workflows/deploy-web.yml) uploads the
bundle and smoke tests the site. The public web deployment uses demo data while login is pending.
The standalone startup script sets `SVDT_PUBLIC_DEMO=1`. Either this setting or Lambda’s
`AWS_LAMBDA_FUNCTION_NAME` makes the shared ledger read-only. Public requests fail closed
if any of `SVDT_API_URL`, `SVDT_API_KEY` or `SVDT_USER_ID` is configured. Keep those private
settings out of the public web function until it supports authenticated sessions.
Visitors can inspect sample transactions, review issues and switch display preferences. Run the
app locally to try file imports and corrections with synthetic examples. Keep the single-user API
settings above limited to private testing. Enabling API mode requires separate access controls.

Run `node apps/web/scripts/check-deployment.mjs http://localhost:3000 demo` against a running
web server. All modes check the overview, import and report pages for HTTP 200, a rendered heading
and a successful calculation. Run the checker from an installed workspace so it can load its HTML parser.

The workflow runs `public-demo` against the packaged server before upload and again against the
deployed site. It makes 28 GET requests, visiting 14 pages with Japanese/Japan and English/US
sample preferences. These include every main navigation page and direct links to broker statements,
opening balances, price quotes and report tools. Each page must render the requested language and
jurisdiction with the read-only demo backend. The check rejects even hidden or disabled file inputs,
POST overrides and forms other than explicit GET filters or marked preference forms. It never submits
a form. This checks server-rendered HTML only. Client-side controls and server action authorization
need separate tests.

Before uploading, the workflow checks the web function’s environment variable names. It stops
if any private API setting is present, even when empty, or if it cannot verify the configuration.
The upload requires that same Lambda revision. If it changed, review the current settings before
rerunning the workflow. A failed post-deployment check does not roll the function back. Upload and persistence require separate tests.

Leave the GitHub environment variable `SVDT_EXPECTED_BACKEND` unset or set it to `demo`.
The public deployment workflow rejects any other value before upload. The standalone checker
still accepts `api` for a private development server and `demo` for writable local samples.

#### Verify the AWS inventory target

An older API handler may apply migrations for an unknown command. Before using either inventory
command on AWS, find the successful **Deploy API (AWS Lambda)** run for a reviewed commit that
implements the required command. Copy its **API ZIP SHA-256 (Base64)** summary value into
`EXPECTED_ZIP_SHA256`. Keep this independent of the candidate function. A checksum read from
the candidate cannot establish which release you intended to run.

Set `VERSION` to a numbered release of that package in Sydney. The deploy workflow updates
the current code without publishing a numbered version. If the trusted summary is unavailable,
stop. Do not test an unknown handler by invoking it.

```sh
node apps/api/scripts/verify-inventory-version.mjs "$VERSION" "$EXPECTED_ZIP_SHA256"
```

This command only reads Lambda configuration. It prints the fully qualified SunVeda function
ARN after checking the account, region, function, exact version, package checksum, active state,
runtime, handler and architecture. It rejects aliases and `$LATEST`. Confirm the release uses the
intended database separately. The check does not validate database settings or credentials.

**If no numbered release exists**, an authorized SunVeda operator can publish one after a
successful deployment of the reviewed handler. Confirm the intended database and configuration
first. Copy **API revision** into `EXPECTED_REVISION` from the same successful deploy summary as
the package checksum. Never use values read from the candidate in place of that summary.
This separate command creates a version and snapshots its configuration. The GitHub deployment
role has no publishing permission and neither CI nor the capture command runs this step.

```sh
AWS_PROFILE=sunveda node apps/api/scripts/publish-inventory-version.mjs --publish "$EXPECTED_ZIP_SHA256" "$EXPECTED_REVISION"
```

The [publication request](https://docs.aws.amazon.com/cli/latest/reference/lambda/publish-version.html)
requires both the reviewed code checksum and configuration revision. It does not invoke the
function or move an alias. After activation the script verifies the numbered version and
prints its ARN. Set `VERSION` to the number at the end of that ARN. After a failure or timeout,
check for an existing version before retrying. Use the read-only check above on any candidate.
If code or configuration changed, obtain a new reviewed deployment and its summary.

The `aws-inventory` command below repeats the release check before invoking Lambda with the
AWS CLI. Use SunVeda credentials and a private local directory that supports hard links.
It accepts only a strict database or single-tenant inventory request. It sends a validated copy,
so changing the original request during the release check cannot change the operator action.
Keep the request, working directory and credentials private. Avoid invoking the operator directly
with an unchecked file because the handler also accepts commands that change the database.

The command checks the [invocation result](https://docs.aws.amazon.com/cli/latest/reference/lambda/invoke.html)
for synchronous success, the executed version and absence of a function error. It validates the
returned format and roster size for database captures. For detailed results it also verifies
the totals against the sorted IDs. Only then does it create a new owner-only output file.
An existing file is never replaced. An interrupted run can leave a private `.inventory-` directory.
A successful capture still needs comparison against an independent source.

#### Check every tenant after a database copy

Use the same code version on both sides and stop writes during the copy. Independently verify
the complete list of tenant UUIDs for this database, including the built-in `direct` tenant
and any empty tenants. Save this private request outside the repository as `/private/roster.json`.
Replace both example IDs with the actual list. Use the **same file** on both sides.

```json
{
  "svdt": "database-inventory",
  "tenantIds": ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"]
}
```

Use a protected directory and a new output path for each capture. Configure the source PostgreSQL
connection and CA certificate as described below. A partial or failed capture is unusable.

```sh
umask 077
pnpm --filter @svdt/api --silent tenant-inventory --database /private/roster.json > /private/source.json
```

Repeat against the restored PostgreSQL database with a different output file. For an isolated AWS
database, use the [verified AWS target](#verify-the-aws-inventory-target) for a release supporting
`database-inventory`. The following command only compares after the verified invocation succeeds.

```sh
AWS_PROFILE=sunveda pnpm --filter @svdt/api --silent aws-inventory "$VERSION" "$EXPECTED_ZIP_SHA256" \
  /private/roster.json /private/restored.json &&
  pnpm --filter @svdt/api --silent report compare-databases /private/source.json /private/restored.json
```

Each database capture uses a read-only, repeatable-read transaction. The owner checks the layout
and counts rows in the 12 mapped tables. The application role then reads each listed tenant under
row-level security. Capture fails
if a tenant is missing, duplicated or unexpected, if a table lacks active isolation, or if the
counts disagree. Each table digest combines the ordered tenant IDs, counts and content digests.
Only counts and digests leave the process. The comparison prints counts and match flags. Exit 0
means the mapped data matched, 2 means it differed, and 1 means the check failed or the source
had no users. Check individual tenants below to locate a difference.

Both aggregate and detailed database captures reject unrecognized storage tables in `svdt`,
including materialized views and foreign or partitioned tables. They check mapped column names,
types, nullability, identity settings and stored generation expressions. Neither `api_keys` nor `schema_migrations` contributes
to tenant digests.

For a full database capture, each SQL migration shipped with the reviewed release must have
exactly one entry in `svdt.schema_migrations`. A missing, repeated or unexpected version stops
capture. The local command checks the repository migration directory. The AWS operator uses
the files packaged with its Lambda version. Both check version names in the same read-only
snapshot as the tenant data. Neither runs migrations or returns version names. If a check
fails, reconcile the release and restore history before retrying. A matching list cannot
prove which SQL actually ran or when it ran.

Matching rows can hide an incomplete restore. Database capture checks the mapped primary,
unique and foreign keys against the migrations, including ordered columns, referenced tables,
delete actions and whether foreign key triggers run for ordinary writes. It also rejects extra
unique or exclusion indexes. Constraint names may differ. If capture fails after copying data,
check that the restore finished creating and validating its keys and re-enabled its triggers.
Do this before accepting writes. These checks do not compare ordinary indexes, collations or
operator classes.

Full capture verifies all nine mapped `CHECK` constraints for statement sizes, snapshot IDs,
quote and position counts, opening currencies, calculation jurisdictions and import counts.
The expressions must match the migrations and the database must have validated each rule
against existing rows and enforce it on new writes. A renamed rule is fine. An extra or
missing rule stops capture, even on an empty table.

Database capture also checks column defaults on the 12 mapped tables, including empty ones.
A restore can preserve every existing import while losing the default that supplies the next
import ID. Correction timestamps use `clock_timestamp()` to record the time of each edit
within a transaction. Capture compares the stored expressions with the typed schema without
running them. An equivalent rewrite can fail this strict check. Compare the restored column
definitions with the release migrations before retrying.

Full database capture and deployment readiness require permanent, logged storage for
the 12 mapped tables, the API key table, the migration ledger and the correction counter.
An unlogged staging table can match every row and still lose its contents after a crash.
Readiness reports `tenant_access` if the storage check fails. Verify that the restore
finished converting staging tables to logged storage before accepting traffic. These
metadata checks do not verify server settings, replication or backup coverage.

Full database capture and deployment readiness check effective permissions as `svdt_app`.
The role must be able to read all 12 mapped tables and insert into all except `tenants`.
Only `users`, `accounts` and `events` allow updates. Neither the API key table nor the
migration ledger allows direct reads or writes. The checks reject schema creation, direct
deletion, truncation, triggers, references and delegation of the checked table or column
permissions. Even a single forbidden column grant through `PUBLIC` stops verification.
Both checks also inspect the tenant policies on all 12 tables, including empty ones. Each
table must have one permissive policy for all commands and roles. The read condition must
match the current tenant. On writable tables the write condition must match it too. A
renamed policy is fine. An extra policy or a different condition stops verification even
when all row counts match. The API key table requires active row security with no policies.

The checks require `svdt_app` to be able to execute `svdt.current_tenant()`,
`svdt.authenticate(text)` and `svdt.purge_user(uuid)` without permission to grant that
access to others. Only the function owner and application role may have direct grants.
The checks verify the expected return types, languages and volatility settings.
Authentication and deletion must run with the owner's rights and a fixed `svdt` search
path. The readiness probe never calls these functions.

The checks compare the stored SQL of `svdt.current_tenant()` and its execution settings
with the migration. They compare policy
expressions as rendered by PostgreSQL with a fixed search path. Equivalent rewrites can
fail this strict comparison. Review the original migrations and restore logs before
retrying. The checks do not trial writes, verify other function bodies or certify other
roles. The single-tenant digest remains a content check.

Corrections replay in insertion order. A copied database can contain matching rows and still
reuse a position on the next edit. Capture checks for duplicate positions and verifies that the
expected identity sequence can issue a higher position without advancing it. Gaps are allowed.
Keep writes and sequence changes paused for both captures because sequence state can change
outside a transaction snapshot. An invalid layout or counter stops capture with no inventory.
Use fresh captures from the same reviewed release on both sides. The offline comparison cannot
establish which checks ran when older files were created.

Allow for table counts, the correction order check and a scan of each tenant's data. A timeout
leaves verification incomplete. Verify database roles, API keys, migration contents, other
sequences and external storage separately before retiring the original service.

#### Locate differences without repeating the copy

To see which tenants differ in those same snapshots, add `"detail": true` beside `"svdt"` in the
private roster **before** capturing either side. Use a release that supports detailed inventories
on both sides. Follow the database capture steps above with that file, replacing the final
`compare-databases` command with the following command after both captures succeed.

```sh
pnpm --filter @svdt/api --silent report compare-database-details /private/roster.json /private/source.json /private/restored.json
```

The detailed format includes per-tenant counts and digests for all 12 tables, including empty
tenants. Keep the captures private. Detailed mode supports up to 1,000 tenants to bound the
response size. For larger rosters use the aggregate comparison and check tenants separately.
Keep the full roster intact in either mode.

The offline comparison recomputes each database total from the private roster and the saved
details before comparing the snapshots. It accepts reordered IDs and uses the order in the
roster supplied at comparison time. Each entry in `differences` reports a **one-based**
`rosterPosition`, table and before/after row counts. Equal counts on a listed table mean its
contents changed. The output omits IDs, records and digests. Exit codes are the same as for
`compare-databases`. A missing tenant, inconsistent details or a mismatched roster makes the
check invalid. These consistency checks cannot prove the origin of either capture.

#### Check a tenant after a database copy

Use the same code version on both sides. Pause writes and independently confirm the expected
tenant UUIDs. Repeat for **every** tenant. A single inventory covers all users of that tenant,
including people without active transactions, account names, superseded events, warning metadata,
write counts, raw uploads, broker lines, corrections and saved calculations. It includes all columns
mapped by the app, including timestamps. API keys, database roles, migration history, sequences and
external storage need separate checks.

Keep the output files private and outside the repository. With the source PostgreSQL connection
already configured through `DATABASE_URL` or `POSTGRES_URL` and the appropriate CA certificate,
run the following from the repository root. Use a new output path for each successful capture.

```sh
umask 077
pnpm --filter @svdt/api --silent tenant-inventory "$TENANT_ID" > /private/before.json
```

For an isolated AWS database, use the [verified AWS target](#verify-the-aws-inventory-target)
for a release supporting `tenant-inventory`. The public URL cannot run operator actions.
Save the following as `/private/tenant.json`, replacing the example with the same tenant UUID
used for the source capture.

```json
{ "svdt": "tenant-inventory", "tenantId": "00000000-0000-4000-8000-000000000001" }
```

```sh
AWS_PROFILE=sunveda pnpm --filter @svdt/api --silent aws-inventory "$VERSION" "$EXPECTED_ZIP_SHA256" \
  /private/tenant.json /private/after.json &&
  pnpm --filter @svdt/api --silent report compare-tenants /private/before.json /private/after.json
```

Each capture uses a read-only, repeatable-read snapshot with tenant isolation. PostgreSQL hashes
the rows and returns only table counts and digests. The comparison prints counts and match flags.
Exit 0 means all mapped table snapshots match, 2 means differences and 1 means invalid input or a
source with no users. Treat a timeout, failed capture, unexpected tenant or missing baseline as
unverified. For large tables the database must scan the rows and sort their digests. Run during a
maintenance window. Investigate PostgreSQL JSON rendering differences across versions before
interpreting a mismatch. A match cannot detect corruption already present on both sides. Also
[verify individual saved reports and originals](docs/spec/calculation-provenance.md#compare-saved-archives-across-deployments)
and exercise the signed-in workflow before switching traffic.

To rehearse the comparison on synthetic data, run `bash apps/api/scripts/check-database-copy.sh`
from the repository root with local Docker available. CI runs the same rehearsal. It starts a
disposable PostgreSQL 18 container on loopback, restores a dump to another database and checks
all 12 table groups across two tenants. It checks that a changed broker line affects only the
broker table and that an unexpected empty tenant prevents a complete capture. The rehearsal supplies its own connection settings and removes the container
and temporary files on exit.

#### API

Migration `0015_saved_report_order` indexes saved reports by owner, save time and ID.
The index build allows reads and blocks writes to this table. Allow space for the index
and schedule the build for a quiet period. The three-second timeout covers lock acquisition
only. Test the build time on a representative copy before upgrading.

Migration `0014_recorded_report_zone` derives the history time zone from each saved calculation.
It rewrites `svdt.saved_calculations` under an exclusive lock. Before upgrading, rehearse on
a representative copy, allow space for the rewrite and plan a maintenance window. The migration
waits up to three seconds for each lock. That limit does not bound the rewrite itself. If the
rewrite exceeds the operator runtime, arrange a separate migration window before rolling out
the API. A lock timeout rolls back the migration. Retry when the table is idle.

Compare database inventories using the same release and migration set on both sides. The
stored value contributes to the table digest. Capture checks its generation expression even
when the table is empty. Original saved response text and report IDs stay unchanged.

- **Build:** `pnpm --filter @svdt/api build:lambda` bundles `src/lambda.ts` into `apps/api/.lambda/`,
  with the SQL migrations and the Amazon RDS CA (`apps/api/certs/`).
- **Deploy:** `.github/workflows/deploy-api.yml` runs on pushes to `main` that touch the API, or by
  hand. It runs in the GitHub `production` environment, uploads the bundle, runs migrations, then
  checks the database through an IAM invocation before verifying the JSON response from
  `/v1/health`. The HTTP endpoint alone only checks that the API process can respond.
- **Database access:** the database has no public endpoint; only the Lambda (in the same VPC) can
  reach it. The API signs in as `svdt_api` with IAM database authentication, so there is no
  database password to store. TLS is verified against the bundled RDS CA.
- **Operator actions:** invoke the function directly (needs IAM permission; the public URL can't):

  ```sh
  aws lambda invoke --function-name svdt-taxable-api --cli-binary-format raw-in-base64-out \
    --payload '{"svdt":"bootstrap"}' out.json   # once per new database (see sunveda/iac README)
  aws lambda invoke --function-name svdt-taxable-api --cli-binary-format raw-in-base64-out \
    --payload '{"svdt":"migrate"}' out.json
  aws lambda invoke --function-name svdt-taxable-api --cli-binary-format raw-in-base64-out \
    --payload '{"svdt":"readiness"}' readiness.json
  aws lambda invoke --function-name svdt-taxable-api --cli-binary-format raw-in-base64-out \
    --payload '{"svdt":"create-key","name":"web"}' out.json   # API key, shown once
  ```

  Use `readiness` only on a function version that includes this action. Earlier handlers can
  run migrations for unknown actions. The new probe uses a read-only transaction and returns
  `{"ready":true}` when all bundled migrations are recorded and the application role has schema
  access, the expected table permissions and the tenant policies described above. Failure categories
  are `migration_bundle`, `database`, `pending_migrations` and `tenant_access`. Check both the
  Lambda invocation status and the JSON result. This probe neither reads ledger rows nor
  establishes that historical data was copied or a complete signed-in upload works.

### API

Without `DATABASE_URL`, the API uses an embedded Postgres (PGlite) in `apps/api/.data/`, so no
database server is needed locally. Tests use an in-memory one.

```sh
pnpm --filter @svdt/api create-key -- --name local   # prints an API key once
pnpm --filter @svdt/api dev                          # http://localhost:8787/v1/openapi.json
```

With `DATABASE_URL=postgres://…`, run `pnpm --filter @svdt/api migrate` first. For a database signed by
its own CA (Supabase), also set `DATABASE_CA_CERT` to the CA's PEM text. Then, for example:

```sh
curl -X POST localhost:8787/v1/users -H "authorization: Bearer $KEY" -H 'content-type: application/json' -d '{}'
curl -X POST "localhost:8787/v1/users/$USER/imports?account=coinbase" -H "authorization: Bearer $KEY" \
  -H 'content-type: text/csv' --data-binary @export.csv
curl -X POST localhost:8787/v1/users/$USER/calculations -H "authorization: Bearer $KEY" \
  -H 'content-type: application/json' -d '{"jurisdiction":"us","taxYear":2025}'
```

## Disclaimer

Nothing in this repository is tax or legal advice. Every rule in `packages/rule-packs` is
marked `draft` until reviewed by a qualified tax professional for that jurisdiction.

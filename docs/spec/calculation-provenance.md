# Verify and compare saved calculations

Save the full JSON response from `POST /v1/users/{userId}/calculations` and retain its `provenance.reportId` with your records. The API reads the ledger, overrides and requested broker snapshots in one repeatable-read database transaction. Running the same calculation again against the same inputs produces the same response bytes. Dates, lot and event IDs, issue details, and exact decimal strings are part of the output.

## Check a saved file

From the repository root, run the offline report command. Give it the report ID you retained separately when you want to check that the file belongs to that specific calculation.

```sh
pnpm --filter @svdt/api --silent report verify original.json "$expected_report_id"
pnpm --filter @svdt/api --silent report compare original.json recomputed.json > changes.json
```

Verification prints the report ID on success. A missing manifest, changed calculation, changed manifest or mismatched expected ID exits with a failure. The command accepts reformatted JSON. Earlier files without v1 provenance can still be read as JSON. Verification requires a report with a supported manifest.

Comparison verifies both files before printing the before and after IDs, the input categories that changed, and each changed output value with a JSON Pointer path. Array positions follow report order. For example, a corrected sale may change both `/disposals/0/gain` and `/summary/shortTerm/gain`. A changed source row reference can change the ledger fingerprint while every reported amount stays the same. The command reads local files and does not update either report.

## Version 1 fingerprints

The format is `svdt-calculation-v1`. Each hash is lowercase hexadecimal SHA-256 over UTF-8 compact JSON. Object member names are sorted by JavaScript string order at every depth, array order is retained, and amounts remain their exact JSON strings.

| Field under `inputs` | Content covered |
| --- | --- |
| `ledger` | All normalized ledger events supplied to transfer matching, in database timestamp and event-ID order, including source references. |
| `overrides` | Ordered override history, including revocations, author and any note. |
| `prices`, `openingPositions` | The quotes and opening positions supplied to the engine. The current calculation endpoint supplies empty lists. Event valuations and price overrides are covered by their own ledger and override records. |
| `settings` | Year, resolved time zone, reporting currency, requested method elections, engine version and rule-pack identity, version and status. |
| `brokerEvidence` | Selected statement ID and source-byte digest, scoped snapshots read for an unreported-sales review, and any statement replacements or lot confirmations. Calculations without a broker review exclude unrelated snapshots. |

`outputHash` covers all response fields except `provenance`. The final `reportId` hashes the format, input hashes and output hash together. To check the origin of a file, compare its ID with a separately trusted record. The verifier confirms content integrity and does not authenticate who created a file. Store a copy of the report itself for historical review. Server-side archival, cached results and execution of historical engine versions remain open.

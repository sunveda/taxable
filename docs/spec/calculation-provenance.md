# Verify and compare saved calculations

Save the full JSON response from `POST /v1/users/{userId}/calculations` and retain its `provenance.reportId` with your records. The API reads the ledger, overrides and requested price and broker snapshots in one repeatable-read database transaction. Running the same calculation again against the same inputs produces the same response bytes. Dates, lot and event IDs, issue details, and exact decimal strings are part of the output.

## Check a saved file

From the repository root, run the offline report command. Give it the report ID you retained separately when you want to check that the file belongs to that specific calculation.

```sh
pnpm --filter @svdt/api --silent report verify original.json "$expected_report_id"
pnpm --filter @svdt/api --silent report compare original.json recomputed.json > changes.json
```

Verification prints the report ID on success. A missing manifest, changed calculation, changed manifest or mismatched expected ID exits with a failure. The command accepts reformatted JSON. Earlier files without v1 provenance can still be read as JSON. Verification requires a report with a supported manifest.

Comparison verifies both files before printing the before and after IDs, the input categories that changed, and each changed output value with a JSON Pointer path. Array positions follow report order. For example, a corrected sale may change both `/disposals/0/gain` and `/summary/shortTerm/gain`. A changed source row reference can change the ledger fingerprint while every reported amount stays the same. The command reads local files and does not update either report.

## Reuse a price snapshot

Send a JSON object to `POST /v1/users/{userId}/price-snapshots` with the same partner authentication used for calculations. This example provides a synthetic USD price per ETH. A snapshot can include quotes in several currencies, including FX rates using an asset such as `fiat:JPY`.

```json
{
  "quotes": [
    { "asset": "ETH", "currency": "USD", "timestamp": "2025-04-01T10:00:00Z", "unitPrice": "3000.25", "source": "synthetic-example" }
  ]
}
```

The response contains `id` and the distinct `quoteCount`. Include the ID as `priceSnapshotId` in the usual calculation request. The engine applies its existing valuation order and quote freshness rules. For example, a 0.1 ETH reward exactly 24 hours later with no stated value can use this quote for a USD value of 300.025. A quote older than 24 hours or later than the event can inform an issue estimate but cannot determine a reported amount.

Retrieve the normalized quotes with `GET /v1/users/{userId}/price-snapshots/{snapshotId}`. For a calculation using a snapshot, its ID is exactly `provenance.inputs.prices`. With no selected snapshot that field hashes an empty list. Saving prices never implicitly applies them to a calculation. A correction gets a new ID and leaves the previous snapshot available until the owner is purged.

One request accepts 1–10,000 rows and up to 4 MiB. Use an explicit time-zone offset, millisecond precision or coarser, a non-negative decimal string for the price, a three-letter uppercase quote currency, a canonical asset ID and a source label. Equivalent offsets, decimal formatting, row order and repeated identical quotes produce the same ID. Conflicting prices for one source, asset, currency and instant return HTTP 422. The first save returns HTTP 201 and a repeat returns HTTP 200. Snapshots are scoped to the partner and user.

## Version 1 fingerprints

The format is `svdt-calculation-v1`. Each hash is lowercase hexadecimal SHA-256 over UTF-8 compact JSON. Object member names are sorted by JavaScript string order at every depth, array order is retained, and amounts remain their exact JSON strings.

| Field under `inputs` | Content covered |
| --- | --- |
| `ledger` | All normalized ledger events supplied to transfer matching, in database timestamp and event-ID order, including source references. |
| `overrides` | Ordered override history, including revocations, author and any note. |
| `prices` | The normalized quotes in the selected snapshot, or an empty list when omitted. Event valuations and price overrides are covered by their own ledger and override records. |
| `openingPositions` | Opening positions supplied to the engine. The current endpoint supplies an empty list. |
| `settings` | Year, resolved time zone, reporting currency, requested method elections, engine version and rule-pack identity, version and status. |
| `brokerEvidence` | Selected statement ID and source-byte digest, scoped snapshots read for an unreported-sales review, and any statement replacements or lot confirmations. Calculations without a broker review exclude unrelated snapshots. |

`outputHash` covers all response fields except `provenance`. The final `reportId` hashes the format, input hashes and output hash together. To check the origin of a file, compare its ID with a separately trusted record. The verifier confirms content integrity and does not authenticate who created a file. Store a copy of the report itself for historical review. Server-side archival, cached results and execution of historical engine versions remain open.

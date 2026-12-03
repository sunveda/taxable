# Verify and compare saved calculations

Save the full JSON response from `POST /v1/users/{userId}/calculations` and retain its `provenance.reportId` with your records. The API reads the ledger, overrides and selected opening balances, prices and broker evidence in one repeatable-read database transaction. Running the same calculation again against the same inputs produces the same response bytes. Dates, lot and event IDs, issue details, and exact decimal strings are part of the output.

On the web Report page, choose **Download calculation (JSON)** to save the displayed calculation. The download uses the response already on screen. Keep the displayed report ID separately for the offline verification command below. Demo files carry a `demo` filename prefix and use the same verifier. When connected to an older API, the download preserves the original JSON and the page indicates that its verification ID is unavailable.

The Report page also offers **Download accountant package (ZIP)** in English and Japanese. It includes the same `calculation.json`, a bilingual guide with the rule pack status, and CSV tables for summary amounts, disposals, income, expenses, holdings, lots, unresolved issues, correction outcomes and matched transfers. Use the source event and lot IDs to trace individual rows. Unknown issue impacts have empty amount cells. Demo archives carry a demo filename and an internal label. Import exact decimal and ID columns as text in spreadsheet software. Source documents and the full ledger are separate downloads.

New calculations with corrections include the ordered records for transactions dated in the report year in `correctionHistory`. The report time zone determines the year. Outcomes for other years and missing transactions retain their IDs and statuses and are labeled `outside_report_scope` in the CSV. The input fingerprint still covers the full override history. The accountant ZIP joins each outcome to its input in `overrides.csv`, including the action, author, time, optional note and any revocation target. When sharing the JSON or ZIP, the recipient can read those notes. Older saved reports show `unrecorded` for outcomes whose input details were never saved.

On US reports, expand **Form 8949 ledger lines** and select an asset description to reach its disposal and source transactions. The accountant package includes the same rows in `form-8949-ledger-lines.csv`. Sum proceeds, cost basis and gain by part to reconcile the rounded totals in `summary.csv`. Match `disposalId` to `id` in `disposals.csv` for the underlying amounts. Broker-specific box assignments and adjustments appear in the separate broker worksheets.

In `valuations.csv`, use `recordId` to find a disposal or income row. Each disposal has separate proceeds and selling-cost entries, including zero costs. Each income row has one value entry. For a trade-implied amount, `impliedFromKind` and `valuedAsset` identify how the other leg was valued. An FX conversion includes the quoted currency pair, rate, provider and timestamp. Manual corrections carry their override ID. A source of `unrecorded` means the report supplied no source for that field, including older reports and zero selling costs without a fee. The engine’s explicit `missing_price` and `non_taxable` outcomes retain their own labels.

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

In the connected web app, open **Report → Saved price quotes**. Enter one row per quote or upload a JSON file. After saving, inspect the normalized source, timestamp, currency and exact unit price. **Use these quotes for reports** applies that snapshot for the configured user in this browser across years and jurisdictions, including the US broker worksheets. A different snapshot can be saved and inspected before replacing the selection. Clear the selection to replay the calculation without saved quotes. The report download records the selected ID in `provenance.inputs.prices`. Download the saved quotes from the snapshot detail page to retain the source data for replay.

List snapshot IDs and quote counts with `GET /v1/users/{userId}/price-snapshots`. Each page contains up to 50 snapshots in digest order. Pass the response’s `nextCursor` as `cursor` for the next page.

Retrieve the normalized quotes with `GET /v1/users/{userId}/price-snapshots/{snapshotId}`. For a calculation using a snapshot, its ID is exactly `provenance.inputs.prices`. With no selected snapshot that field hashes an empty list. Saving prices never implicitly applies them to a calculation. A correction gets a new ID and leaves the previous snapshot available until the owner is purged.

One request accepts 1–10,000 rows and up to 4 MiB. Use an explicit time-zone offset, millisecond precision or coarser, a non-negative decimal string for the price, a three-letter uppercase quote currency, a canonical asset ID and a source label. Equivalent offsets, decimal formatting, row order and repeated identical quotes produce the same ID. Conflicting prices for one source, asset, currency and instant return HTTP 422. The first save returns HTTP 201 and a repeat returns HTTP 200. Snapshots are scoped to the partner and user.

## Declare lots from before imported history

In the connected web app, open **Report → Opening balances**. Enter one row per lot or import a declaration JSON file. Saving opens the normalized lots for inspection. You can also download the declaration there. Choose **Use for reports in USD** or **Use for reports in JPY** to apply that version. This browser keeps one selection for each currency across report years. The US broker comparison and account-wide review use the USD selection even when the main report is set to Japan. Clear a selection on the opening balances page to return to calculations using imported history alone.

List declarations with `GET /v1/users/{userId}/opening-balances`. Each page contains up to 50 IDs, basis currencies and position counts in digest order. Pass the response’s `nextCursor` as the next request’s `cursor`.

Send JSON to `POST /v1/users/{userId}/opening-balances` using partner authentication. Supply the account ID used on the ledger and the currency of the total cost basis of each lot. This synthetic declaration says the account already held 2 ETH with a combined USD basis of 150.

```json
{
  "currency": "USD",
  "positions": [
    {
      "accountId": "coinbase",
      "asset": "ETH",
      "asOf": "2025-01-01T12:00:00Z",
      "lots": [
        { "acquiredAt": "2023-01-01T12:00:00Z", "quantity": "2", "costBasis": "150" }
      ]
    }
  ]
}
```

Use the returned `id` as `openingBalanceId` in a calculation. This example assigns USD 75 of basis to a sale of 1 ETH at the opening instant. Openings take effect before trades at that instant. US lot methods replace the specified account and asset inventory. Under pooled average cost, the engine adds the opening lots to the pool and flags an opening dated after earlier activity for that asset. The report applies positions dated through the end of its tax year. The currency must match the report (USD for US, JPY for Japan).

A declaration can contain up to 1,000 distinct account and asset pairs, with up to 10,000 lots per position and a 4 MiB request limit. Each lot needs a positive quantity, nonnegative total basis and an acquisition instant at or before its opening. Decimal formatting, equivalent time-zone offsets and the order of account positions do not change the ID. Preserve the order of lots within a position because it can break ties. Use a new declaration for corrections. Retrieve the original with `GET /v1/users/{userId}/opening-balances/{balanceId}`. A user purge erases that user's declarations.

These records cover ordinary opening balances. The US safe-harbor allocation in the engine specification requires a separate user-signed record. Engine 0.4.1 initializes physical holdings from ordinary per-account opening balances and distinguishes lot references with embedded separators. Saved 0.4.0 reports still verify with the offline command.
Engine 0.7.1 marks an allocated lot as a basis shortfall when its units came from a transfer that exceeded the recorded holdings. The flag follows those units through later transfers. The original transfer records the negative-balance issue once. A subsequent disposal includes the lot ID and the zero basis used in the calculation.

## Version 1 fingerprints

The format is `svdt-calculation-v1`. Each hash is lowercase hexadecimal SHA-256 over UTF-8 compact JSON. Object member names are sorted by JavaScript string order at every depth, array order is retained, and amounts remain their exact JSON strings.

| Field under `inputs` | Content covered |
| --- | --- |
| `ledger` | All normalized ledger events supplied to transfer matching, in database timestamp and event-ID order, including source references. |
| `overrides` | Ordered override history, including revocations, author and any note. |
| `prices` | The normalized quotes in the selected snapshot, or an empty list when omitted. Event valuations and price overrides are covered by their own ledger and override records. |
| `openingPositions` | The selected declaration’s currency and normalized positions. Its digest is the opening balance ID. A calculation without a declaration hashes an empty list. |
| `settings` | Year, resolved time zone, reporting currency, requested method elections, engine version and rule-pack identity, version and status. |
| `brokerEvidence` | Selected statement ID and source-byte digest, scoped snapshots read for an unreported-sales review, and any statement replacements or lot confirmations. Calculations without a broker review exclude unrelated snapshots. |

`outputHash` covers all response fields except `provenance`. The final `reportId` hashes the format, input hashes and output hash together. To check the origin of a file, compare its ID with a separately trusted record. The verifier confirms content integrity and does not authenticate who created a file. Store a copy of the report itself for historical review. The API can retain the exact calculation JSON for later retrieval. Cached recomputation and execution of historical engine versions remain open.

## Saved reports

In an API-connected workspace, open **Report → Save this report**. **Saved reports** lists the jurisdiction, tax year, first save time in UTC, and report ID. Download the original JSON from that list after an import, correction or engine upgrade. Ordinary report views and the standalone demo do not create archive entries.

For the partner API, first compute the report with `POST /v1/users/{userId}/calculations`. To save it, repeat the request with the same inputs and add `archiveReportId` set to the reviewed report's `provenance.reportId`. The server recalculates from the user's ledger and compares IDs. A match returns the calculation and a `Content-Location` header pointing to the saved copy. A change returns HTTP 409 and saves nothing. Saving the same ID again preserves its original timestamp.

List entries with `GET /v1/users/{userId}/calculations`. Pages contain up to 50 entries sorted by report ID. Pass `nextCursor` as the next request's `cursor`. Retrieve the original JSON with `GET /v1/users/{userId}/calculations/{reportId}` using the same tenant credentials. User deletion removes all of the user's saved calculations. The current implementation stores the original response text in PostgreSQL alongside its owner and version ID.

In **Saved reports**, choose **Download accountant package (ZIP)** beside a report ID to get the original calculation JSON and its schedules. The export uses that saved version even if the ledger, settings or engine have since changed. For a report with a broker reconciliation, the ZIP also includes the normalized source lines from the statement named in the saved report. For an account-wide worksheet, `worksheet-statements.json` and `worksheet-source-lines.csv` contain the exact statement IDs that the worksheet used. Source line numbers are scoped to each statement. If a linked statement cannot be retrieved, the original JSON remains available separately.

Partners can add `?verify=1` to the saved calculation GET endpoint to verify both the manifest and the output hash against the requested ID. A successful response preserves the original JSON bytes and includes the saved resource path in `Content-Location`. A failed integrity check returns HTTP 409.

### Compare two archived reports

In **Saved reports**, choose **Use as the before report**, then **Compare with this report** on the second version. The first selection carries over as you browse the archive pages. The comparison shows which input fingerprints changed and the exact values at each changed output path. When changes span multiple pages, the heading shows the range you are viewing. **Reverse comparison** swaps the before and after values on those same rows. If a bookmarked page is empty, **Go to the last page of changes** returns you to the final entries.

The partner endpoint is `GET /v1/users/{userId}/calculations/{beforeId}/compare?after={afterId}`. It verifies each stored document against its requested ID and uses the same comparison as the offline command. The result contains `before`, `after`, `changedInputs`, `changes`, `totalChanges` and `nextOffset`. Read the next 50 changes by passing `nextOffset` as `offset` until it is null. An added field carries its new value, a removed field carries its previous value, and a modified field carries both. JSON null is a value distinct from an absent field. An unavailable report returns HTTP 404. An archived document that fails verification returns HTTP 409.

Choose **Download all changes (JSON)** on any comparison page to export the entire comparison in its displayed direction. The file contains the two verified report IDs, the names of the changed inputs, and every output change with its JSON Pointer path and values. Reversing the comparison also reverses the download. Identical reports produce an empty change list.

Partners can request the same attachment by adding `&download=1` to the comparison endpoint and omitting `offset`. The response has the full `changes` array, its `totalChanges` count and a null `nextOffset`. The download uses the same workspace access and report verification as the paged response.

### Preview a recalculation before saving

From **Saved reports**, choose **Saved figures and evidence**. Select an amount from a Form 8949 line, disposal, income, expense, or lot. The detail view shows the exact saved amount, its recorded basis and applicable rules. **CSV rows at time of save** shows the cells from the original saved import. **Current transaction** opens the latest import. Earlier archives can have only the current transaction link. For a US Form 8949 part, select total proceeds, basis or gain to compare the saved total with the sum of its rounded lines. Open a contributing line to see its underlying disposal and source transactions. **Back to contributing lines** returns to the same row and page of the total, including after viewing its archived CSV. For US ordinary income, `/summary/ordinaryIncome` links the unrounded total to receipts marked taxable in the archive. The explanation also shows the rounded reporting amount when the archive contains it. Selecting a changed rounded amount in a comparison opens that value in its own saved report. For Japanese reports, the income total (`/summary/incomeTotal`) includes only receipts marked taxable in the saved report. Open a recorded category, such as `/summary/income/staking`, to see just its taxable receipts. An absent category has no saved subtotal. The expense total (`/summary/expenses`) includes all saved expense rows. Both totals link to their contributing, unrounded values in archive order. In a saved comparison each supported changed amount links to its own report. A preview links the saved side.

From **Saved reports**, choose **Compare with current calculation**. Select the saved report’s jurisdiction and tax year in Settings. The year selector includes every year supported by the installed rule pack and defaults to the current year when available. The preview uses the current ledger, corrections, workspace method, time zone, selected prices and opening balances. It shows the input categories and output values that changed. **Save this report** archives the reviewed result if its ID still matches. The original report keeps its ID and contents.

Partners can call `POST /v1/users/{userId}/calculations/{beforeId}/preview` with the usual calculation inputs, including broker worksheet selections where applicable. The preview returns the same comparison fields as the saved-report comparison. For each additional page, pass `?after={afterId}&offset={nextOffset}` with the same request body. HTTP 409 means the candidate changed or the saved report failed verification. The `report_changed` error allows the client to start a fresh preview. Choose **Download all preview changes (JSON)** on any page to export every change from the reviewed preview without saving the candidate. For the API, pass `?after={afterId}&download=1` with the original settings and omit `offset`. A stale candidate returns HTTP 409 before an attachment is issued. To accept the result, use the separate calculation save request with `archiveReportId` set to the reviewed `after` ID.

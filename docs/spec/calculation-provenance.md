# Verify and compare saved calculations

Save the full JSON response from `POST /v1/users/{userId}/calculations` and retain its `provenance.reportId` with your records. The API reads the ledger, overrides and selected opening balances, prices and broker evidence in one repeatable-read database transaction. Running the same calculation again against the same inputs produces the same response bytes. Dates, lot and event IDs, issue details, and exact decimal strings are part of the output.

On the web Report page, choose **Download calculation (JSON)** to save the displayed calculation. The download uses the response already on screen. Keep the displayed report ID separately for the offline verification command below. Demo files carry a `demo` filename prefix and use the same verifier. When connected to an older API, the download preserves the original JSON and the page indicates that its verification ID is unavailable.

The Report page also offers **Download accountant package (ZIP)** in English and Japanese. It includes the same `calculation.json`, a bilingual guide with the rule pack status, and CSV tables for summary amounts, disposals, income, expenses, holdings, lots, unresolved issues, correction outcomes and matched transfers. Use the source event and lot IDs to trace individual rows. Unknown issue impacts have empty amount cells. Demo archives carry a demo filename and an internal label. Import exact decimal and ID columns as text in spreadsheet software. Source documents and the full ledger are separate downloads.

In the Fix queue, each correction with a known transaction links to its ledger entry. A correction to a matched transfer links to both the withdrawal and the deposit. If a price correction targeted a source that is now part of a matched transfer, the Fix queue explains why the price no longer applies and links both source transactions. From engine 0.13.0 onward, active basis corrections and spend classifications prevent matching in the applicable report. An own-wallet confirmation can remain applied after a match. Missing transactions retain their recorded ID. If a correction cannot be applied, the issue and its correction history entry explain the reason in the selected language.

New calculations with corrections include the ordered records for transactions dated in the report year in `correctionHistory`. The report time zone determines the year. After a withdrawal and deposit are matched, each original leg’s corrections and notes use that leg’s transaction date, even when its correction can no longer apply. New reports identify an unapplied correction on a matched source with the reason `matched_transfer_source` in `overrides.csv`. The corresponding row in `issues.csv` names the transfer in `matchedTransferId`, which joins to `transferId` in `transfer-matches.csv`. A correction targeting the matched transfer uses the withdrawal date. A cost-basis correction records the acquisition day entered in that time zone. Correction history displays the saved instant in the current reporting time zone. Outcomes for other years and missing transactions retain their IDs and statuses and are labeled `outside_report_scope` in the CSV. The input fingerprint still covers the full override history. The accountant ZIP joins each outcome to its input in `overrides.csv`, including the action, author, time, optional note and any revocation target. When sharing the JSON or ZIP, the recipient can read those notes. Older saved reports show `unrecorded` for outcomes whose input details were never saved.

From an individual transaction, choose **See report lines for this transaction** for the selected year. The current report links to each direct disposal, income and separate expense entry and to disposals using an individually recorded lot from that transaction. A matched withdrawal or deposit also traces the derived transfer. A disposal appears once even if it has both links. Incomplete or ambiguous lot chains and pooled average costs cannot establish an individual acquisition. The selection leaves totals and downloads unchanged.

Choose **View this matched transfer** from either source transaction to jump to the row with the withdrawal, deposit and fee evidence. The report opens the page containing the pair, including matches after the first 25. Browsing other pages keeps the selected transaction. Use the same shortcut beside the page controls to return to the pair or **Back to this transaction’s report lines** on the row to return to the selection. If either leg or the transfer ID identifies more than one match, the report skips the shortcut.

**Linked lots still open at year end** identifies remaining units and cost basis by wallet. A purchase can link to both its original wallet and later transfers, even if nothing was sold. A partial sale or transfer can also link to the lot it reduced. Either side of a matched transfer uses the same recorded match. Follow a balance to its open lot in **Holdings at year end**, then use **Back to this transaction’s report lines** to return. Reductions open automatically for a transaction that reduced the lot.

These are the reported closing balances, not a new calculation of proceeds or gains. An average-cost pool, fully consumed lot or older report without individual balances supplies no open-lot link. A missing or ambiguous parent chain cannot establish a link.

The **Separate expense entries** table links each entry to its ledger source and recorded rules. From engine 0.14.0, expand **Valuation source** for the price or correction used to value a fee. A missing price is distinct from a recorded zero. Earlier reports without a source keep the amount alone. Selling costs and cost basis stay with disposals.

On US reports, expand **Form 8949 ledger lines** and select an asset description to reach its disposal and source transactions. The accountant package includes the same rows in `form-8949-ledger-lines.csv`. Sum proceeds, cost basis and gain by part to reconcile the rounded totals in `summary.csv`. Match `disposalId` to `id` in `disposals.csv` for the underlying amounts. Broker-specific box assignments and adjustments appear in the separate broker worksheets.

In **Holdings at year end**, expand an open-lot count to inspect the remaining units, exact cost basis and acquisition date for a wallet and asset. Follow the source links through each transfer to the original acquisition. A warning identifies incomplete histories. In `lots.csv`, use `yearEndQuantity` and `yearEndCostBasis` for the balance and follow `parentLotId` to find the previous wallet. The original `quantity` and `costBasis` record what entered that lot. Blank year-end fields mean no open balance was recorded for that lot. For pooled or older reports, use `holdings.csv` for year-end totals.

In `valuations.csv`, use `recordId` to find a disposal, income or separate expense row. Each disposal has separate proceeds and selling-cost entries, including zero costs. Income and separate expense rows use `incomeValue` and `expenseValue` respectively. A separate expense has its own record ID even when the same fee produces a disposal. The export uses `unrecorded` when an older calculation has no source. For a trade-implied amount, `impliedFromKind` and `valuedAsset` identify how the other leg was valued. An FX conversion includes the quoted currency pair, rate, provider and timestamp. Manual corrections carry their override ID. A source of `unrecorded` means the report supplied no source for that field, including older reports and zero selling costs without a fee. The engine’s explicit `missing_price` and `non_taxable` outcomes retain their own labels.

In `issues.csv`, balance warnings include their recorded reason (`balanceReason`), affected wallet (`accountId`) and missing units of the row’s asset (`shortfallQuantity`). Quantities retain their original decimal precision. A pooled shortfall can have a quantity without an associated wallet or reason. Unrecorded values are blank, including when exporting an older archived report.

In `price-suggestions.csv`, join `issueId` to `issues.csv` to review proposed unit prices. The suggested price uses the report currency. The reference quote retains its original asset, unit price, currency, provider and timestamp. `exchange_rate` identifies a fiat conversion and `direct_quote` identifies a quote for the suggested asset. Older suggestions with no reference quote are labeled `unrecorded` and retain their quoted timestamp when available. Exporting a saved calculation uses its archived proposals, even if the live fix queue has since changed.

## Check a saved file

From the repository root, run the offline report command. Give it the report ID you retained separately when you want to check that the file belongs to that specific calculation. For an accountant ZIP, extract it first. The bilingual README includes the command for checking the extracted `calculation.json` when the report has a v1 manifest.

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

### Preview a price change

In the connected web app, open a saved price snapshot. Choose **Preview these prices** or **Preview removing these prices**. The comparison uses your current year, jurisdiction, method, time zone and opening balances. Check the reported amounts, the changes before rounding and the exact warnings that appear or disappear. Expand **Price snapshots and report IDs** to check each source.

In both price and opening balance previews for Japan, compare **Revenue less necessary expenses** and **Taxable amount** separately. For example, moving from a ¥1,500 loss to a ¥500 gain increases the first amount by ¥2,000 and the second by ¥500. Expand **Before rounding** to see each change at full precision. The reported figures use whole-yen revenue and expenses from each calculation.

Expand **Changed report lines** to compare individual disposals, income and expenses before rounding. The preview shows up to ten changes per page, including changes in quote provider or timestamp even if the amounts agree. A matching sale shows the difference in gain. A matching receipt or expense shows the difference in value. The comparison covers these three types of report lines. Holdings and open lots can change separately.

The preview pairs lines by type, event and record IDs, account, asset, transaction time and disposal lot. A replacement lot appears separately on each side. When a key repeats, identical occurrences cancel one for one and the remaining lines appear separately. Open **Line records (JSON)** to check exact source data and rule references. Each page checks the same two report IDs before showing the comparison or confirmation.

For example, 12 fictional staking rewards of 2 DOT each at USD 10.0001 per DOT give USD 240.0024 of income before rounding. Changing the quotes to USD 12.25 gives USD 294. The reported increase is USD 54. A quote only affects calculations that use it under the engine’s currency and freshness rules.

**The preview covers one year in one jurisdiction. Confirming changes the price selection for all years in both Japan and the US** for this user in this browser. Previewing never archives a report or changes your selection. Confirmation recalculates both reports and requires the same two report IDs. If either changes, open a fresh preview. The existing direct selection and clear controls remain available independently, including when a missing snapshot prevents a calculation.

## Declare lots from before imported history

In the connected web app, open **Report → Opening balances**. Enter one row per lot or import a declaration JSON file. Saving opens the normalized lots for inspection. You can also download the declaration there. Choose **Use for reports in USD** or **Use for reports in JPY** to apply that version. This browser keeps one selection for each currency across report years. The US broker comparison and account-wide review use the USD selection even when the main report is set to Japan. Clear a selection on the opening balances page to return to calculations using imported history alone.

### Add a missing lot from a balance warning

In the connected app, a per-account basis shortage on the Overview or Fix queue offers **Add an opening lot**. Check for missing transaction or transfer history first. A warning alone cannot establish a historical holding. Use this form only for holdings documented before your imported history. Pooled shortages and warnings about physical wallet balances do not offer this action.

The link uses the report ID and the warning’s rank in the full calculation. The server checks both again on save and retrieves the wallet and asset from the issue. The quantity, acquisition time and total cost basis start blank. If this position exists in the selected declaration, its opening instant is fixed. Otherwise enter the opening instant as well.

The new declaration retains every existing position and lot in its original lot order. The added lot goes last for its wallet and asset. The server checks the selected declaration against the calculation and verifies the saved ID against the normalized result. If the calculation changes, reopen the warning. Saving opens the page containing the highlighted lot. The prior selection stays in effect until you explicitly apply a declaration.

### Preview a selection change

Open a saved declaration in the workspace reporting currency. Choose **Preview this declaration** or, for the one in use, **Preview removing this declaration**. Compare the selected year’s reported amounts, signed changes and number of issues in each Fix queue category. Expand **Before rounding** to check exact figures under the [report rounding rules](tax-engine-spec.md#71-report-rounding). For example, three US disposal lines with proceeds of USD 100 split equally and costs of 10, 20 and 30 produce USD 40 before rounding. The individually rounded proceeds total USD 99.99, so the reported gain is USD 39.99.

Expand **Changed report lines** to [check individual amounts and lot changes](#preview-a-price-change). Expand **Compare warnings** to see which records differ, even when both reports have the same number of issues. For example, replacing a declaration for wallet A with one for wallet B can move a shortfall from B to A. Each side shows up to ten differences per page in its own Fix queue order. Use the source links to inspect the transactions. **Warning records (JSON)** shows exact values and suggested corrections for the displayed rows. The lists are read-only.

The comparison matches complete records, including IDs, amounts and suggestions. A changed record appears on both sides. Moving an unchanged record up or down the queue does not count as a change. Each page link carries both report IDs. If either calculation changes while you read the list, open a fresh preview before confirming.

The preview shows both report IDs and the source declarations. It does not archive a calculation or change the selection. The server verifies each report and checks that the ledger, overrides, prices, settings and broker evidence agree. Confirmation repeats both calculations and requires both IDs to match the preview. If either changed, reload and review again. Confirmation changes the browser selection for every year in the same currency. Other years may have different results.

### Declaration API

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

In an API-connected workspace, open **Report → Save this report**. **Saved reports** lists the jurisdiction, tax year, recorded reporting time zone, first save time in UTC, and report ID. The reporting zone is separate from the UTC save time. When the selected baseline is on the current page, its period appears beside its ID. If you page away, its ID stays selected. Download the original JSON from that list after an import, correction or engine upgrade. Ordinary report views and the standalone demo do not create archive entries.

To narrow the list, choose a jurisdiction, enter a four-digit tax year, or use both. Use **Sort by** to put the newest or oldest saves first. Changing the order or filters takes you to the first page and keeps the selected before report, even if it falls outside the results. Returning from a comparison restores the page, filters and sort order, including after reversing the comparison.

For example, `GET /v1/users/{userId}/calculations?jurisdiction=us&taxYear=2025` selects US reports for 2025 before applying the 50-entry limit. Each parameter is optional and may appear once. Use `us` or `jp` and a year from 2009 through 2100. Add `order=newest` or `order=oldest` to sort by first save time. The server uses the full database timestamp and breaks ties by report ID in the same direction. A repeated save keeps its original position.

Pass `nextCursor` as `cursor` to advance. From the third nonempty page onward, pass `previousCursor` as `cursor` to go back 50 matching reports. For example, at the end of 104 results this returns entries 51 through 100. When the preceding results fit on the first page, the server omits `previousCursor` and the web app offers **First page**. Both directions keep the comparison selection. Paging follows the current archive, so a new save can change the first page.

Repeat the order and filters when following a cursor. The response confirms the selected options in `filters`, including a numeric tax year when provided. A request without options omits this field. The web app checks this confirmation before displaying the results. For chronological pages, a cursor must identify a report belonging to this user. A missing or inaccessible report ID returns an empty page. Omit the cursor to start from the first page.

For the partner API, first compute the report with `POST /v1/users/{userId}/calculations`. To save it, repeat the request with the same inputs and add `archiveReportId` set to the reviewed report's `provenance.reportId`. The server recalculates from the user's ledger and compares IDs. A match returns the calculation and a `Content-Location` header pointing to the saved copy. A change returns HTTP 409 and saves nothing. Saving the same ID again preserves its original timestamp.

List entries with `GET /v1/users/{userId}/calculations`. Pages contain up to 50 entries sorted by report ID by default. To keep the selected report visible while paging, pass its ID as the optional `baseline` query parameter. The response then includes a separate `baseline` field with that user's report metadata or `null` if unavailable. It does not affect page size, order or the cursor. The history page offers a new selection if the before report is unavailable. From a later page, choose **First page** to look for the after report from the start of the list while keeping your selection. Choose **Clear before report** to select a different report on the current page. The optional `timeZone` comes from the top level of the archived calculation. Missing or unrecognized zones display as **Time zone unavailable**. The list never substitutes your workspace zone. The metadata is for selection only. Verify the original calculation before relying on its contents. Pass `nextCursor` as the next request's `cursor`. Retrieve the original JSON with `GET /v1/users/{userId}/calculations/{reportId}` using the same tenant credentials. User deletion removes all of the user's saved calculations. The current implementation stores the original response text in PostgreSQL alongside its owner and version ID.

In **Saved reports**, choose **Download accountant package (ZIP)** beside a report ID to get the original calculation JSON and its schedules. The export uses that saved version even if the ledger, settings or engine have since changed. For a report with a broker reconciliation, the ZIP also includes the normalized source lines from the statement named in the saved report. For an account-wide worksheet, `worksheet-statements.json` and `worksheet-source-lines.csv` contain the exact statement IDs that the worksheet used. Source line numbers are scoped to each statement. If a linked statement cannot be retrieved, the original JSON remains available separately.

New broker reconciliations record the original upload SHA-256 in `reconciliation.statementSha256`. Account-wide worksheets can record each upload checksum and its replacement in `statementEvidence`. When exporting a saved report with these checksums, the service hashes the original CSV and compares its parsed rows with the normalized statement before adding it to the ZIP. A checksum, row position or field mismatch returns HTTP 409. A statement used in both worksheets is fetched once. The saved calculation remains available as a separate JSON download.

For older reports without a recorded checksum for a statement, the export checks its ID, account, year and row count. The offline command below can check those rows against an original CSV and a separately retained checksum.

In **Saved figures and evidence**, choose an income or expense value, disposal proceeds, selling costs or gain to see **Valuation source**. For a Form 8949 proceeds or gain line, the inputs come from its uniquely linked disposal. Gross proceeds and selling costs are shown before the form rounds their difference. Cost basis has separate lot evidence. The country and year beside the amount identify the saved report. The top bar shows the current workspace. The explanation reads the saved report without looking up a current price. An unavailable source leaves the saved amount intact. An explicit zero and a missing price have different explanations.

Each source transaction on a saved figure links to its corrections when any were recorded. The count includes in-year decisions, exclusions and undos on that transaction and its matched transfer. A correction to the other leg alone is excluded. A history entry does not imply that the figure changed. The figure API supplies a positive `correctionCount` only for relevant sources and omits notes and authors. The source filter works across correction tabs and pages even without an archived CSV. Clear it to return to the full report year.

In **Saved figures and evidence**, open **Saved corrections** to browse the report year’s corrections in reverse saved order, 20 at a time. Choose **Applied without a recorded currency** to check older prices, basis and explicit proceeds against the original transactions. Zero proceeds count as an amount. A withdrawal with no entered proceeds does not. **Excluded for a different currency** lists amounts skipped for that reason in this calculation. These counts only include saved actions whose correction and transaction IDs match their outcomes. The list never consults current correction history.

Choose **Correction details** to see a saved note, author, timestamp, outcome and links to any effective undo, even when the report has no archived CSV for that entry. The overview omits notes and authors. Reports without saved correction history do not show this list. Browsing the list preserves the figure section and row offset.

For newly saved API reports, **Saved figures and evidence** lists original CSV rows for corrections dated to the report year. Select a transaction ID to view the archived filename, physical line numbers, cells and import checksum alongside the report. The adjacent JSON download contains the same archived rows. The preview lists the saved corrections for the selected transaction, including each correction ID from `overrides.csv`, its action, outcome, author, time and any note. A correction made to a matched transfer appears on both source legs. A correction made directly to one leg appears only on that leg. Paste a correction ID from `overrides.csv` to list its archived source rows and see that correction in the row preview. For a withdrawn correction, follow its withdrawal record to see who withdrew it and why, or follow the referenced correction ID back to the original. Both directions keep the same saved report and selected CSV transaction. Choose **Show all correction sources** to return to the full list. The calculation lists the available IDs in `correctionSourceEventIds`. Later imports do not change those archived references.

After looking up a correction ID, select one of its source transactions and expand **Verify the evidence offline**. Save the transaction evidence JSON and the verified calculation JSON. The page supplies a command with the two download filenames, the report and correction IDs, and the checksum of the selected evidence. Set the original CSV path and run the command from the repository root.

```sh
pnpm --filter @svdt/api --silent report check-correction-source evidence.json calculation.json original.csv "$expected_report_id" "$correction_id" "$expected_evidence_sha256"
```

The check verifies the saved calculation, confirms that the correction is linked to the selected source in that report, and compares the evidence and original CSV with the selected download. It prints the report and correction IDs, the original CSV checksum, and the physical line numbers it checked. In the result, `eventId` is the source transaction whose CSV you checked. `correctionEventId` is the transaction the correction targeted. The saved lookup and the check identify the source role as direct, withdrawal or deposit. For a matched transfer, the two legs share a correction target and each has its own source transaction ID. A mismatch exits with an error.

In **Saved reports**, open **Saved figures and evidence** and expand **Original broker statements** to download an original CSV using the checksum saved in that report. A statement selected by both worksheets appears once. Older records without a checksum show the statement ID without a download.

For a report that records a broker checksum, verify the selected statement against the report ID you retained separately. Use the extracted `broker-statement.json` for a reconciliation or `worksheet-statements.json` for an account-wide worksheet. Repeat the command for each current statement and its original upload.

```sh
pnpm --filter @svdt/api --silent report check-report-broker-statement calculation.json broker-statement.json original.csv EXPECTED_REPORT_ID STATEMENT_ID
```

The command verifies the saved calculation, account, year, selected statement ID, original bytes and normalized rows. It prints the report ID, statement ID, SHA-256 and row count. If a historical calculation has no checksum for the selected upload, use the separately retained upload checksum as described below.

To check the spreadsheet from the ZIP as well, append its path. Pair `broker-statement.json` with `broker-source-lines.csv`. For an account-wide worksheet, use the two worksheet files together.

```sh
pnpm --filter @svdt/api --silent report check-report-broker-statement calculation.json worksheet-statements.json original.csv EXPECTED_REPORT_ID STATEMENT_ID worksheet-source-lines.csv
```

The command compares the exact exported CSV bytes with the rows in the normalized snapshots, including their order, column headers, decimal precision, spreadsheet escaping, UTF-8 byte order mark and CRLF line endings. Use the file directly from the ZIP, since opening and resaving it in a spreadsheet can change those bytes. The additional output field `scheduleRowsCompared` counts rows across the entire schedule. Each invocation checks the original upload for the named statement. Repeat with each statement's original to verify them all.

When every selected broker statement has a saved checksum, **Original broker statements** also offers **Download accountant ZIP with original broker CSVs**. This version includes the verified bytes under `originals/broker-statement-<statement-id>.csv` along with the calculation and schedules. A statement selected twice appears once. An upload superseded in the worksheet is included only when the archived reconciliation selected it separately. The download fails if any selected original cannot be verified. For a reconciliation, the ZIP guide supplies its statement ID and the paths to the original, snapshot and spreadsheet in one command. Set the extracted folder and your separately retained report ID before running it. To run the worksheet command below with this ZIP, set `originals_dir="$package_dir/originals"`.

To check all original uploads for an account-wide worksheet in one pass using the standard ZIP, extract the package and save the selected CSV downloads from **Saved figures and evidence → Original broker statements** into a folder. Keep the download names (`broker-statement-<statement-id>.csv`). Use the report ID you retained separately.

```sh
pnpm --filter @svdt/api --silent report check-report-broker-worksheet "$package_dir" "$originals_dir" "$expected_report_id"
```

The command verifies the spreadsheet and reparses each selected original against its saved checksum and normalized rows. It reads only the files named by the worksheet and prints one JSON result after all originals pass. The result includes the report ID, the spreadsheet row count and each statement's ID, SHA-256 and row count in worksheet order. A missing or changed file fails the command with empty standard output. Older statements without a recorded checksum can be checked individually with a separately retained checksum.

To check the correction schedules together, extract the accountant ZIP and use the report ID you retained separately. The directory form reads `calculation.json` and `overrides.csv`. It requires `correction-sources.csv` when the saved calculation records links, and checks the index whenever it is present. A missing required file or mismatched CSV exits with an error.

```sh
pnpm --filter @svdt/api --silent report check-report-corrections "$package_dir" "$expected_report_id"
```

To check only the transaction correction schedule, pass the two files explicitly.

```sh
pnpm --filter @svdt/api --silent report check-report-corrections "$package_dir/calculation.json" "$package_dir/overrides.csv" "$expected_report_id"
```

The command verifies the saved calculation and compares the original CSV bytes, including row order, outcomes, actions, authors, notes and revocation targets. It returns the report ID and number of outcomes checked. A header-only schedule is valid for zero outcomes. For older v1 reports without saved action details, the current exporter labels the outcomes `unrecorded`. Re-export older ZIPs with the current exporter if they use a different column layout.

When a report records source transactions for in-year corrections, the ZIP includes `correction-sources.csv`. Join its `overrideId` to `overrides.csv`. The `eventId` is the correction target, and `sourceEventId` identifies the original transaction in **Saved figures and evidence**. A direct correction has one `direct` row. A matched transfer lists each available archived leg as `withdrawal` or `deposit`. Rows follow the saved correction order and then the archived source order. Corrections without an archived source have no row. A ZIP with no source links omits the file.

When a matched transfer is missing archived CSV rows for either leg, the lookup names that leg and its transaction ID. Only legs with archived rows have preview and download links.

Pass the index as the final argument to check both spreadsheets in one command. The result includes `sourceLinksCompared`. Changing, adding, removing or reordering a row fails verification.

```sh
pnpm --filter @svdt/api --silent report check-report-corrections "$package_dir/calculation.json" "$package_dir/overrides.csv" "$expected_report_id" "$package_dir/correction-sources.csv"
```

To verify the broker statement replacement history without the original uploads, use the evidence CSV directly from the extracted ZIP and the report ID you retained separately.

```sh
pnpm --filter @svdt/api --silent report check-report-broker-history "$package_dir/calculation.json" "$package_dir/broker-statement-evidence.csv" "$expected_report_id"
```

The command compares the entire CSV with the account worksheet in the verified calculation, including statement order, upload checksums and the replacement ID for each superseded statement. It reports the number of statements compared. An explicitly empty history verifies against a header-only CSV. A historical report that omitted the history cannot verify it.

To verify a broker statement offline, extract the ZIP, keep the original uploaded CSV as bytes and use the statement ID and SHA-256 retained at upload. Run the command below from the project root. For an account-wide worksheet, substitute `worksheet-statements.json` and repeat the check for each source CSV and statement ID.

```sh
pnpm --filter @svdt/api --silent report check-broker-statement broker-statement.json original.csv EXPECTED_STATEMENT_ID EXPECTED_CSV_SHA256
```

The command checks the original bytes and compares every normalized field, row position and line count for the selected statement using the installed broker CSV importer. A different row, repeated statement ID or checksum mismatch fails with empty standard output. A successful result contains the statement ID, SHA-256 and checked row count. The account alias and creation timestamp come from archive metadata. Run the separate calculation verification command to check the report itself.

Partners can add `?verify=1` to the saved calculation GET endpoint to verify both the manifest and the output hash against the requested ID. A successful response preserves the original JSON bytes and includes the saved resource path in `Content-Location`. A failed integrity check returns HTTP 409.

### Compare yen amounts on Overview and Report

Choose **Review yen amounts in the report** from Overview. Both screens use the calculation’s reported whole-yen amounts and the same labels as the saved worksheet. Necessary expenses appear as a cost. **Revenue less necessary expenses** keeps the sign of the difference. **Taxable amount** shows the separate value recorded by the engine. For example, 2,500 yen in revenue and 4,000 yen in necessary expenses show a difference of −1,500 yen and a taxable amount of zero. Compare the same year and calculation when checking a saved worksheet.

### Review saved yen figures

**Yen changes on this page** lists the comparable whole-yen figures on the current results page. Choose a name or its signed difference to jump to the original amounts. **Back to yen changes** returns to that same shortcut. Other pages may contain more changed figures. Printed comparisons keep the rows and omit the shortcuts.

The four comparable whole-yen rows show the worksheet name and the tax year from the compared reports. The exact JSON path remains under each name so you can match the row to a saved download.

For each comparable row, the before and after cells show grouped yen above the original quoted amounts. Either side can show a negative value. The original strings preserve leading zeros and a negative sign on zero. Only a saved amount can open its worksheet. A preview or replay shows both forms even when the new value has no saved worksheet.

**After minus before** shows the signed difference below each changed whole-yen value for revenue, necessary expenses, the signed result and the taxable amount. This works for saved comparisons and previews, including a replay with saved lots. Both sides must identify the same supported Japanese tax year, Tokyo time and JPY. Added or removed fields have no difference. For example, if the signed result goes from −1,500 to 2,500 yen, it increases by 4,000 yen. The taxable amount goes from zero to 2,500 yen, an increase of 2,500 yen.

When comparing saved reports, open either changed whole-yen amount to see that report’s verified worksheet. Revenue, necessary expenses, their signed difference and the taxable amount each have a separate destination. **Back to compared amount** returns to the same value on the same comparison page. If you inspect an input or one of its transactions, **Back to worksheet** focuses that input. The original whole-yen amount still links back to the comparison. For a preview, only the saved side has a worksheet. The return link is hidden on paper.

Open **Saved figures and evidence** for a saved Japan calculation and choose **Japan crypto income worksheet**. The five input labels open the saved records for proceeds, taxable receipts, basis, selling costs and fee expenses. The print layout includes the unrounded totals and their whole-yen values. A negative difference stays visible beside the separate taxable amount. The worksheet includes the saved year, report ID and issue count.

The page requires a verified download, a matching Japan rule pack version and consistent component totals. It leaves other versions available through saved figures. The worksheet is a review copy and cannot be filed.

Use **Back to worksheet** after opening a linked yen input, US line amount or US part total. This returns to the selected field on the same saved report. The link follows a total through its contributor pages and archived CSV rows. US rows keep their original ledger number even when the worksheet groups them by holding period. Print mode replaces these links with plain text so saved PDFs omit the private navigation URLs.

### Read the workspace and report periods

**Active workspace** in the header shows your current country and tax year. Saved comparisons and recalculation previews show the workspace country, year and effective time zone above the report IDs when any of these settings differs from a recorded value. For example, you can inspect a saved US 2025 comparison while working in Japan 2026. Even within US 2025, a report saved in America/Chicago can differ from a workspace using the default America/New_York. Japan always uses Asia/Tokyo. A missing report time zone stays unknown and cannot trigger this notice on its own. The amounts keep their report periods. Opening evidence and returning to the comparison leaves your workspace settings unchanged.

### Compare US gains before rounding

Compare two saved US calculations or preview a recalculation. For each holding period, check changes to gross proceeds, selling costs, cost basis and gain. Each changed total shows the original strings, grouped amounts and the exact difference in USD. The sign describes the change in that row. If fees increase from 1 to 1.003 USD, selling costs show +0.003 USD.

The gain row uses the saved gain before rounding. For example, moving from 1,500.00011 to 1,500.00010 USD shows −0.00001 USD. The separate Form 8949 worksheet shows rounded ledger lines.

Use **USD changes on this page** under the short-term or long-term heading to jump to a changed amount. The list shows the signed difference for each comparable row on the current page. **Back to USD changes** returns focus to the same shortcut. The print view keeps the amounts and omits the navigation.

Both reports must have the same supported year, valid time zone and USD reporting currency. Only changed totals with two decimal strings qualify. Open a saved amount to inspect its disposal records. A preview has links on the saved side only.

### Compare US ordinary income before and after rounding

Under **Ordinary income**, choose **Before rounding** for the change in taxable receipts or **After rounding** for the change in the saved reporting amounts. Each row subtracts the earlier displayed value from the later one in comparison order. For example, a change from 1,500.0049 to 1,500.005 USD adds 0.0001 USD before rounding. If the two reports show 1,500 and 1,500.01 USD, the reported difference is +0.01 USD.

The shortcuts use the same year, time zone and USD checks as the gains above. Only changed rows on this page appear. Open a saved amount to inspect the receipts or the saved rounded figure. Returning from that evidence restores focus to the amount you chose.

### Print the saved US ledger worksheet

Open **Saved figures and evidence** for a saved US calculation and choose **Form 8949 ledger worksheet**. Use **Print or save as PDF** to open the browser print dialog. The draft includes the saved year, report ID and issue count. Line numbers follow the original ledger order across both parts. Each part groups its saved rounded USD lines and shows a total. All pages are included even when the figures view displays only 25 rows.

The page requires a verified saved download, one ledger line per disposal, and matching line arithmetic and part totals. It never adds unrounded disposal totals or proposed broker adjustments. It is a review copy and cannot be filed. Use the accountant package for separate broker worksheets.

**Compare gains by holding period** shows the saved short-term and long-term gains before rounding beside the sum of the corresponding rounded ledger lines. The difference is ledger gain minus gain before rounding, in USD. For example, a total of 0.51 against a saved gain of 0.714 shows −0.204. This comparison makes no adjustment to the ledger. Select either gain before rounding to inspect its contributing disposals and return to that same amount.

Expand **Lines with a difference** to see the individual changes even when they cancel out in the part total. Each entry shows the saved gain before rounding, the ledger gain and the signed difference in USD. Entries use the largest absolute difference first, with ties in original ledger order. Select a line to jump to its gain without making a request. Select that gain for the underlying evidence. The list stays off the printed worksheet. If the exact line differences do not add up to the displayed part difference, the breakdown is withheld.

The comparison requires both saved gain totals to agree with the disposal sums and both groups to contain the same IDs as the ledger parts. If these checks fail, the worksheet explains that the comparison is unavailable. The verified ledger remains separate.

### Print a 2025 Schedule D line reference

For a saved 2025 US report with a statement worksheet or an account review, open **Saved figures and evidence** and choose **2025 Schedule D line reference**. Use **Print or save as PDF**. The draft shows the report ID, source accounts, recorded issue count, excluded row counts and USD columns (d), (e), (g) and (h). A dash means no adjustment was entered. A recorded zero appears as 0.00.

Choose **Inspect entries** on a subtotal to check its source lines or disposal IDs, 25 at a time in saved worksheet order. The entries show each amount used in the subtotal. A draft and a proposed correction in the same box have separate lists. **Back to subtotal** returns to the selected group. The printed pages retain the complete summary and omit the entry list.

Below each nonzero exclusion count, choose a reason to see the saved statement line numbers or disposal IDs, 25 at a time in worksheet order. **Back to exclusion reason** returns to that count. Sales already on a statement are outside the account draft and may still contribute to a separate statement subtotal. The lists are read-only and stay out of print. An unrecognized reason is shown as unavailable.

On an excluded account sale, choose **Explain ledger gain** to open the saved calculation and follow its archived sources. The worksheet return link restores the same exclusion reason, page and sale, even when that sale also contributes to a statement subtotal. An unresolved statement line alone does not establish a sale match.

Choose **Inspect broker CSV line** on a saved statement draft, conditional correction or excluded statement row to see the original reported values. Only statements with a saved source digest offer this link. Opening one line checks the archived upload for the same account and year, its SHA-256, every parsed row and the set of physical line numbers against the saved reconciliation. A missing file or a failed check withholds the values. Blank basis remains distinct from zero. This view does not establish a ledger match or change a worksheet. **Return to statement line** brings you back to the same page and row. The source panel stays out of printed copies.

Use **Print all Form 8949 review sheets** to open every available group in one print view. Use the on-screen index to reach a group and return to its entry. The index stays out of print. Each group starts on a fresh page. The first page records the two exclusion counts from the summary. Draft statement lines, conditional corrections and confirmed sales retain their own subtotals without a combined total. If a group cannot be verified, the packet is unavailable. Open an individual group to review it separately.

Choose **Print all entries in subtotal** to open a draft 2025 Form 8949 review sheet for just that group, including entries beyond the first 25. The first column shows the original statement line or, for sales confirmed absent from broker forms, the position within this subtotal. The eight columns use saved dates and amounts. The final row shows the full subtotal once. Proposed code B corrections have their own sheet. A missing description or invalid date prevents printing the group. Check the issue count and excluded rows in the summary before sharing a review copy. This worksheet cannot be filed.

Choose **Explain ledger gain** to see the sale’s original calculation, lots and available source rows. Sale numbers follow the saved report’s disposal order, starting at one. A statement line may link to several sales. Each explanation covers one ledger gain before any worksheet adjustment. The worksheet return link uses the saved assignment to restore the same subtotal, page and sale, even from an archived source row.

The references follow the totals on line 2 of each page of [2025 Form 8949](https://www.irs.gov/pub/irs-prior/f8949--2025.pdf) and the corresponding lines on [2025 Schedule D](https://www.irs.gov/pub/irs-prior/f1040sd--2025.pdf).

| Form 8949 box | G | H | I | J | K | L |
|---|---|---|---|---|---|---|
| Schedule D line | 1b | 2 | 3 | 8b | 9 | 10 |

The page uses the verified saved download. It checks coverage against the saved comparison and account disposals and keeps conditional code B proposals separate. It cannot establish whether additional forms exist outside the snapshot. Inconsistent source coverage, overlapping drafts, a superseded selection within the same account review or invalid amounts prevent printing. Review the original documents separately. These subtotals cannot be filed or combined with the ledger totals.

### Check a local JSON copy

In saved reports, find the report ID you retained and open **Check a local JSON copy**. Select its downloaded JSON or the extracted `calculation.json` from the saved accountant package. Selecting a file fetches the verified saved report for the current user. The browser compares the bytes locally. It sends neither the selected file nor its name. Clear the selection or close the panel to discard the result.

Whitespace and encoding changes count as differences. If the verified report or the local file cannot be read, the check stays inconclusive. A match covers only the selected JSON. It cannot establish tax accuracy or verify the ZIP's other files.

### Check the entire accountant ZIP

Under **Saved reports**, open **Check an accountant ZIP** for the report you expect and choose the standard ZIP. For the package containing broker originals, open **Saved figures and evidence** and use **Check a ZIP with broker originals**. This second option is available only when the selected sources support a package with originals. Selecting a file there downloads the originals again as part of the reference ZIP.

The browser requests the corresponding package for that saved report and compares every byte locally without opening the selected archive. It sends neither the file nor its name. A failed reference download or unreadable selection leaves the result inconclusive. Clear the file or close the panel to discard the result.

A match establishes equality with the current export, not tax accuracy. Repacking, earlier exporter versions and switching package types can change bytes even when the figures match. For older archives, compare the extracted calculation and schedules separately. ZIP entries use a fixed calendar date (1 January 2000) for reproducibility. Use the report history for the actual save date.

### Verify exported worksheet rows and subtotals

In **Saved reports**, open **Check worksheet CSVs** under the saved report ID. Select all the listed CSVs present in the extracted package together. Keep their original filenames. Each selection replaces the previous one. The browser requests the verified calculation once and regenerates the expected schedules locally. Selected files and filenames stay on your device.

Each result marks a byte match, changed contents, a missing selection, duplicate filenames or an unexpected schedule. A subtotal is expected only when that worksheet has draft values to group. A selection containing an unrelated filename is rejected before the request. No successful match is shown when verification fails or no schedules are available. The result covers only the listed CSVs and cannot verify tax accuracy or other package files.

For an offline comparison, extract the accountant ZIP into its own directory. Keep the files in their original format. Use the report ID saved separately at calculation time. From the project root run

```sh
pnpm --filter @svdt/api --silent report check-report-worksheets "$package_dir" "$expected_report_id"
```

The offline check verifies the report ID and calculation contents, then regenerates the applicable CSVs. It compares exact bytes, including the header, row order, quoting, UTF-8 byte order mark and line endings.

| Worksheet in the calculation | Row schedule | Additional file when it has draft amounts |
| --- | --- | --- |
| Available statement | `draft-8949-worksheet.csv` | `draft-8949-subtotals.csv` |
| Account-wide sales | `unreported-sales-worksheet.csv` | `unreported-draft-totals.csv` |

Statement proposals remain separate from ordinary drafts. Only confirmed account-wide drafts contribute to their box totals. On success the command prints the report ID and the filenames checked. It fails if there is no available worksheet, if a required schedule is absent or changed, or if one of these four files is present without supporting rows or a worksheet. A worksheet with zero entries still has a header. Older ZIPs without a required subtotal file need a fresh export of the same saved calculation.

This comparison covers the exported schedules. Check original uploads separately with the broker statement commands above. The check does not determine whether a proposed correction is appropriate or prove that every statement was supplied.

### Compare two archived reports

In **Saved reports**, choose **Use as the before report**, then **Compare with this report** on the second version. The first selection carries over as you browse the archive pages. The comparison shows which input fingerprints changed and the exact values at each changed output path. **Reverse comparison** swaps the before and after reports and keeps the same position in the changed output values. Choose **Back to report selection** to return to the page where you chose the second report. Your original before report stays selected even after reversing the comparison, paging through changes or jumping to a change number. Use the comparison return link on an amount, yen worksheet, issue or correction to keep that selection while reviewing evidence on either side. Direct comparison links without this context return to **Saved reports**. For long comparisons, use the first and last page links to skip intermediate pages. A link beyond the end offers a return to the last nonempty page. Preview navigation retains the reviewed calculation ID and any saved lot replay.

The partner endpoint is `GET /v1/users/{userId}/calculations/{beforeId}/compare?after={afterId}`. It verifies each stored document against its requested ID and uses the same comparison as the offline command. The result contains `before`, `after`, `changedInputs`, `changes`, `totalChanges` and `nextOffset`. Read the next 50 changes by passing `nextOffset` as `offset` until it is null. An added field carries its new value, a removed field carries its previous value, and a modified field carries both. JSON null is a value distinct from an absent field. An unavailable report returns HTTP 404. An archived document that fails verification returns HTTP 409.

To verify **Download all changes (JSON)** offline, download both calculations using their IDs and open **Verify the comparison offline**. Run the displayed command from the repository root after checking the IDs against independently retained copies. Adjust the paths to the three local files if needed.

```sh
pnpm --filter @svdt/api --silent report check-report-comparison before.json after.json changes.json "$expected_before_id" "$expected_after_id"
```

The command verifies both calculation manifests in the selected direction and recomputes the full attachment. It compares parsed JSON, including change order, periods, lot selections, all correction outcomes and pagination fields. Whitespace and object key order can differ. A match prints both IDs and counts for outputs, changed inputs and changed correction outcomes. A mismatch or unreadable file exits unsuccessfully with no standard output. A partial page, the shorter output of `report compare` or a preview without two saved reports cannot substitute for this evidence. This checks content only. Keep the files private.

For long comparisons, use the links above or below the changes to move between pages. Each link returns to the changed output heading and keeps the same saved reports or pinned preview, including the saved lot selection mode. A one-row page or an empty page with a recovery link shows a single set of links.

**Fix queue comparison** covers both complete queues on every saved or preview comparison page. It matches issue ID, kind, ordered event IDs, asset and tax year, independent of queue position. Unknown impact totals include unmatched issues. Changes in impact availability count only matches. A missing issue may reflect different inputs or scope, so check the reports before assuming a fix. Missing or malformed identity or impact flags and duplicate IDs suppress the summary. Two recorded empty queues show zeros. The paged API adds `issueCounts` without changing the complete JSON attachment or its offline verification.

Open **Inspect affected issues** to see up to ten additions or changes in impact availability in the second queue’s original order, followed by up to ten items found only in the first queue. The paged response includes these as `issueChanges` with one-based ranks. A move in the queue alone, or a different amount with impact still known, does not enter this list. A preview shows its ranks as text until saved.

Choose a saved rank or open **Saved fix queue** in the report history. Jump to any rank to see the original issue ID, asset when present, year and recorded impact range in the report currency. Unknown impact stays unknown. Choose **Check archived CSV rows** for a transaction to load that report’s source evidence, including individual matched transfer legs where applicable. Some issues have no transaction, and some events have no archived rows. The view never substitutes current ledger rows. If rows are available, download their JSON for verification.

Each source has a one-based position within the issue. A matched transfer lists the withdrawal before the deposit and shows the transfer ID when you select a leg. A repeated source keeps its first position. Use **Previous source** or **Next source** to stay on the issue, including when a CSV is unavailable. Check the source position and role against the offline verification result.

If you opened a saved rank from **Inspect affected issues**, choose **Back to compared issue** to reopen that comparison at its original side and rank. This link stays with you through CSV rows, other ranks and direct rank jumps. It keeps the comparison page and any saved lot replay. Access and preview freshness are checked again. Opening the queue directly from history has no comparison link.

### Verify a saved issue’s transaction offline

On a saved issue, choose a transaction and open **Verify the evidence offline**. Download the evidence and verified calculation. Keep the displayed command separately from the files, then use the original, unmodified CSV. From the repository root run the command with the filenames and selection values shown on the page.

```sh
pnpm --filter @svdt/api --silent report check-issue-source evidence.json calculation.json original.csv EXPECTED_REPORT_ID RANK SOURCE_NUMBER EXPECTED_SELECTION_SHA256
```

Both numbers start at one. A matched transfer contributes its withdrawal and then its deposit. Repeated source events keep their first position. The command checks the calculation and report ID, resolves the recorded issue and transaction, and compares a SHA-256 of the canonical JSON object `{format: "svdt-issue-source-v1", rank, source, evidence}` with the separately retained value. This binds the rank even if several issues refer to the same event. It also verifies the original CSV hash, header and selected physical records. The result includes the source role and start lines. This checks consistency with the saved selection. It cannot authenticate a replacement set of files and command or independently confirm the original import decision.

### Navigate output changes

For more than 50 output changes, enter a **Change number** and choose **Go to change**. The numbers follow the order of the complete changes file, starting at 1. The browser opens the corresponding page and focuses the numbered path. A jump retains the report pair or pinned preview and any saved lot selections. A number is a position within that comparison, not a transaction ID.

Open a linked saved amount and choose **Back to compared amount** to return to that side of the same change. This also works through contributing lines and their original rows. The comparison keeps its own page position independently of the contributing lines. A preview retains its calculation ID and any saved lot selection mode. If the calculation changed, restart the preview to review the new result.

On narrow screens each changed path groups its **Before** and **After** values vertically. **Absent** means the field did not exist on that side. A recorded null appears as `null`. Use **View record** or **View list** to expand long JSON values on either side without another request. The complete download includes all values regardless of which entries are open.

Each comparison page, JSON attachment, preview and offline comparison includes `periods.before` and `periods.after` from the verified reports. Each side lists its jurisdiction and tax year, plus the stored time zone and reporting currency when available. A missing or invalid jurisdiction or year leaves that side null. Older services can omit this summary. The web view flags different periods, time zones and currencies. A change of time zone can move a transaction across a year boundary. The comparison performs no currency conversion.

Choose **Download all changes (JSON)** on any comparison page to export the entire comparison in its displayed direction. The file contains the two verified report IDs, the names of the changed inputs, and every output change with its JSON Pointer path and values. Reversing the comparison also reverses the download. Identical reports produce an empty change list.

Partners can request the same attachment by adding `&download=1` to the comparison endpoint and omitting `offset`. The response has the full `changes` array, its `totalChanges` count and a null `nextOffset`. The download uses the same workspace access and report verification as the paged response.

### Preview a recalculation before saving

From **Saved reports**, choose **Saved figures and evidence**. In **Lots**, open **Year-end quantity** or **Year-end cost basis** to trace the saved balance to the original acquisition and any transfers. These columns appear only when the archive records open lots. A dash means the lot has no recorded closing balance. For reports from engine 0.10.0, **What reduced this lot** shows each partial sale, swap, payment, fee or transfer out of the selected lot, including earlier years. Each row shows the quantity and basis removed and the balance immediately afterward. Open a saved source link to check the recorded import. Matched transfers link to both original rows. The acquisition amount keeps its own original evidence.

For example, buying 4 units for 10.01 USD and selling 1 leaves 3 units with 7.5075 USD of basis. Selling another 0.25 leaves 2.75 units with 6.881875 USD of basis. The accountant package includes `lot-reductions.csv` when at least one open lot has recorded reductions. Match its `lotId` to `lots.csv`. These rows explain remaining balances and can include transfers and prior years. Use `disposals.csv` for the report year's disposals.

For the API, use `/lots/0/yearEnd/quantity` or `/lots/0/yearEnd/costBasis` as the explanation path for the first lot. The original amounts remain at `/lots/0/quantity` and `/lots/0/costBasis`. A missing year-end balance returns 404. Both the web page and the offline evidence check use the archived values.

Select an amount from a Form 8949 line, disposal, income, expense, or lot. The detail view shows the exact saved amount, its recorded basis and applicable rules. **CSV rows at time of save** shows the cells from the original saved import. **Current transaction** opens the latest import. Earlier archives can have only the current transaction link. In a saved comparison each supported changed amount links to its own report. A preview links the saved side.

**Correction outcomes** matches each correction ID and transaction ID across all recorded years. It counts outcomes present only in the second report (`added`), only in the first (`removed`), and those whose status or reason changed (`changed`). These counts alone do not indicate a change in tax. Editing notes or reordering corrections can change the raw output comparison without changing these counts. Each detail link opens the matching correction in that saved report. A preview links only to the saved side. Choose **Back to compared correction** from the correction details, a linked withdrawal or the original rows to reopen the differences at the same correction and side. The return link preserves the comparison page, the pinned preview ID and any saved lot selection mode. It never includes the note or action.

The optional `correctionOutcomes` field is omitted when both outcome lists are empty or either list is missing, unsupported or has duplicate correction IDs. Counts cover the whole comparison. Each page includes up to ten differing `rows` in second-report order followed by first-only entries in their original order. The full JSON download and offline comparison include every difference. Each side is either absent (`null`) or includes the status, optional reason and a `details` flag indicating a unique matching history entry accessible by ID. The summary excludes authors, actions and notes. The raw output differences can still contain those fields.

From **Saved reports**, choose **Compare with current calculation**. Select the saved report’s jurisdiction and tax year in Settings. The year selector includes every year supported by the installed rule pack and defaults to the current calendar year in the reporting time zone when that year is supported. A previously selected supported year stays selected. The preview uses the current ledger, corrections, workspace method, time zone, selected prices and opening balances. It shows the input categories and output values that changed. **Save this report** archives the reviewed result if its ID still matches. The original report keeps its ID and contents.

Choose **Download all preview changes (JSON)** on any page to get every changed field in comparison order. The file includes the original and candidate IDs, changed input categories and all available correction outcome differences. Identical reports produce an empty list. Downloading leaves saved history unchanged. In replay mode the server reads the saved lot selections again and checks the entire schedule. If the inputs change, restart the preview before downloading.

Partners can call `POST /v1/users/{userId}/calculations/{beforeId}/preview` with the usual calculation inputs, including broker worksheet selections where applicable. The preview returns the same comparison fields as the saved-report comparison. For each additional page, pass `?after={afterId}&offset={nextOffset}` with the same request body. For the complete attachment send that body with `?after={afterId}&download=1` and omit `offset`. The full `changes` array contains `totalChanges` entries and `nextOffset` is null. HTTP 409 means the candidate changed or the saved report failed verification. The `report_changed` error allows the client to start a fresh preview. To accept the result, use the separate calculation save request with `archiveReportId` set to the reviewed `after` ID.

### Identify lots for sales and swaps

In a connected US workspace, open **Report → Identify lots for sales and swaps**. Choose a trade in the report year, enter a short reference to the existing record and select one or more acquisition lots. The initial quantity is the full trade amount. For a split, edit the first quantity and use **Add a lot** for each additional portion. The running balance shows how many units are still unassigned or over the trade amount. Adding a row fills in any positive remainder that fits the field. Choose the acquisition lot yourself and check the amount. Include every unit sent in the trade and exclude fees. Select another trade to identify several in one calculation.

The list shows original quantities and acquisition costs in the same wallet, including lots that may already be depleted. The engine checks availability at the time of the trade. A transfer creates a child lot in the destination wallet. Use its ID for a subsequent sale there. A candidate with an older acquisition date may have arrived in the wallet later.

**Review selected lots** compares the standard and selected annual short-term and long-term totals and shows the selected rows with exact quantities, basis and gain. Editing clears the preview. Review the full calculation and outstanding issues before saving. Saving pins this result to the reviewed report ID. The selections belong to that calculation. Returning to the regular report, opening a worksheet or starting a new calculation uses the standard method unless you supply the selections again. Keep the original records separately. The reference appears in the calculation, archive and ZIP. Do not include credentials, personal details or document contents.

For the partner API, send `specificIdentifications` with the calculation, preview and save requests. Use event IDs from the report and lot IDs from `lots.csv` or `calculation.json`. This example assigns a 1 BTC sale to two lots. Replace the example IDs with your own.

```json
{
  "jurisdiction": "us",
  "taxYear": 2025,
  "specificIdentifications": [
    {
      "eventId": "canonical:wallet:sale",
      "accountId": "wallet",
      "asset": "BTC",
      "reference": "order-101",
      "lots": [
        { "lotId": "canonical:wallet:second#0", "quantity": "0.75" },
        { "lotId": "canonical:wallet:first#0", "quantity": "0.25" }
      ]
    }
  ]
}
```

### Recalculate a saved selection in the same year

For a saved US calculation with explicit selections, **Compare with current calculation** shows what the standard workspace calculation would produce without those selections. To isolate the effect of other changes, choose **Recalculate with saved lot selections** from the comparison or **Saved figures and evidence**. Select the same US year and time zone first. The app verifies the original archive and applies the entire schedule, including any earlier selections, to the current ledger. Current prices, opening balances and methods still apply. Broker worksheet inputs are not copied.

The comparison shows the number of trades with selected lots on each side. The API and offline comparison include `lotSelections` whenever either side has selections. Its `unchanged` field compares the complete ordered schedule including quantities and references, even if the changed rows are on a different page. A reference-only change can leave the amounts unchanged.

Paging and restarting a replay keep the selected comparison mode. An unconfirmed schedule or a changed candidate cannot be saved from that view. If the recalculation produces the same report ID, no new save is offered. Otherwise, saving reads the original schedule again and requires the reviewed result ID. The original stays intact.

### Carry selections into a later year

In **Settings**, select US and the later tax year. In **Saved reports**, open **Saved figures and evidence** for an earlier US report with the same time zone. Choose **Carry these lot selections forward**. Expand each trade to check the recorded reference, lot IDs and quantities. Preview this schedule by itself, including in a year with no sales, or add current-year sales and swaps. Compare the year-end cost basis for each changed wallet and asset before saving.

Only explicit lot selections from that one report carry forward. The current ledger, method, prices and opening inputs still apply. Check intervening trades and corrections separately. The web app checks the signed-in user's source archive on entry, preview and save. It stops when the archive cannot be verified, a selected sale has moved into the target year, or the engine cannot replay the schedule. Start over without earlier selections to discard the entire schedule. The saved result includes the combined selections, so it can serve as the source for the following year. A regular calculation still uses the standard method.

For later years in the API, include earlier identifications through the report year in the request to reproduce the same remaining inventory. An invalid request shape returns HTTP 400. An inapplicable selection returns HTTP 422 with `invalid_lot_identification`. When saving, include `archiveReportId` alongside the same inputs. A changed calculation returns HTTP 409. Clients must verify that the response contains their selections before relying on it because older servers may ignore unknown fields.

The report records the selected rows and their order in both the settings fingerprint and the calculation output. The accountant ZIP includes `lot-identifications.csv` when selections were supplied. Match current-year rows to disposals using event ID and lot ID. Earlier selections can affect the current report without corresponding current-year disposal rows. The software does not verify the reference with a broker or establish the adequacy or timing of an identification.

### Try a sale with earlier lot selections

Open **Saved figures and evidence** for a US report in the selected year and reporting time zone. Choose **Preview a sale with these lot selections**. Enter the proposed UTC sale time, account, asset, quantity, gross proceeds and optional fee. The proposed sale must be in that reporting year and at or after the last selected trade. The server reloads the verified schedule at submission. It uses the current ledger, prices, opening balances and corrections. Changing those inputs can affect the result. If any selection fails, no estimate is shown. Use **Open a standard preview without saved lot selections** to compare with the current method.

The preview writes no transactions or reports. The acquisition link opens the recorded transaction. A missing or ambiguous acquisition leaves the holding period unverified. Engine 0.12.2 also keeps the missing-basis flag on units transferred through multiple wallets. Report IDs include the engine version. Earlier archives retain their original bytes and IDs.

### Trace a saved total

The figure list, total and individual figure show the saved jurisdiction and tax year with the archived time zone when available. Contributor rows use the stored Form 8949 sale date or the local calendar day of the recorded disposal, receipt or payment in that zone. Missing or invalid date metadata leaves amounts, indices and pagination intact. Never substitute current workspace settings.

For a US Form 8949 part, select total proceeds, basis or gain to compare the saved total with the sum of its rounded lines. Open a contributing line to see its underlying disposal and source transactions. **Back to contributing lines** returns to the same row and page of the total, including after viewing its archived CSV. For US ordinary income, `/summary/ordinaryIncome` links the unrounded total to receipts marked taxable in the archive. The explanation also shows the rounded reporting amount when the archive contains it. Selecting a changed rounded amount in a comparison opens that value in its own saved report.

For Japanese reports, the income total (`/summary/incomeTotal`) includes only receipts marked taxable in the saved report. Open a recorded category, such as `/summary/income/staking`, to see just its taxable receipts. An absent category has no saved subtotal. The expense total (`/summary/expenses`) includes all saved expense rows. Both totals link to their contributing, unrounded values in archive order. In a saved comparison each supported changed amount links to its own report. A preview links the saved side.

Select the unrounded US short-term or long-term amounts, or Japanese disposal totals, to inspect proceeds, selling costs, cost basis and gain. Each page shows up to 50 contributors. The sum includes every matching row, even on later pages. A warning appears if that sum differs from the saved amount. Return links restore focus to the same amount in the original list.

### Verify the lot schedules offline

Extract the original accountant ZIP into its own folder. Use the report ID retained separately when the calculation was saved. Run this from the repository root.

```sh
pnpm --filter @svdt/api --silent report check-report-lots "$package_dir" "$expected_report_id"
```

The command checks the saved calculation and its report ID, then compares `holdings.csv`, `lots.csv` and any required `lot-reductions.csv` and `lot-identifications.csv` byte for byte with the recorded amounts and references. It checks the original row order, CSV quoting and line endings. Keep a separate working copy for spreadsheets. Missing files, unexpected reduction or identification files, changed figures and mismatched IDs fail the check.

The single JSON result reports the number of holdings, lots and reductions compared and the number of open balances reconciled. When an identification schedule is present, `identifiedLotRowsCompared` counts its individual allocations. Open lots from 0.10.0 onward require a reduction list. For each entry, the check verifies the proportional cost allocation, subtracts quantity and cost in sequence and compares the intermediate and closing amounts at engine precision. An empty list must leave the original amounts intact. Older reports without reduction lists and pooled holdings contribute no reconciled balances. A ten-column `lots.csv` is accepted only for pre-0.9 reports without closing amounts. The check covers the recorded schedules. It cannot establish whether every transaction was imported or the rules were appropriate.

### Download a transaction’s archived CSV rows

In **Saved figures and evidence**, open **CSV rows at time of save** for a supporting transaction. **Download archived CSV rows (JSON)** saves the selected figure’s path, exact value and unit alongside the report ID, event ID, import ID, source filename and SHA-256, original headers, and recorded rows with their physical line numbers. The figure also includes the saved rule-pack version and status, rule IDs and any matching citations. A historical rule without a matching citation retains its ID and a null citation. The figure lists each linked source event ID and whether the saved explanation has an archive reference for it. The file contains the CSV cells for the selected event. The transaction ID above the CSV rows links back to its entry in the source list. From there, open another transaction to inspect or download its cells. A transaction supporting several figures can be downloaded separately for each figure. The SHA-256 identifies the original source file.

On the archived CSV rows screen, expand **Verify the evidence offline** to download the matching calculation and get a single command with both JSON download filenames, the selected report ID, the original CSV checksum and the SHA-256 of the selected evidence document. The last checksum covers the figure, transaction, original row positions and cells, and other exported metadata. Reformatting JSON or reordering object keys preserves the checksum. Substituting another valid row from the same CSV fails the check. This download checks the archived calculation against the selected report ID before sending the JSON. If the check fails, the page returns an error. The ordinary JSON download in **Saved reports** still provides the stored bytes for inspection. Set the folder and original CSV path for your machine.

The combined check takes the figure evidence, saved calculation, original CSV, expected report ID and optional checksums for the CSV and evidence document. When the archived import identifies its format, the command on the saved figure page also supplies that importer ID as the final argument. The verifier compares the archived header with the first header recognized by that importer. Run it from the repository root.

```sh
pnpm --filter @svdt/api --silent report check-evidence evidence.json report.json original.csv EXPECTED_REPORT_ID EXPECTED_CSV_SHA256 EXPECTED_EVIDENCE_SHA256
```

Use the report ID and the two checksums from the saved figure page or from your own records. Including the checksum detects a replacement CSV even if its accompanying evidence lists the replacement’s checksum. Existing four-argument commands compare the CSV with the checksum inside the evidence file. A successful check prints a single JSON object with the figure path, value, unit, report and transaction IDs, original CSV SHA-256, checked row count and the physical start line of each checked record (`recordStartLines`). Any mismatch exits nonzero and leaves standard output empty.

To check the original CSV against a downloaded evidence file, run this command offline from the repository root. Pass the original export, including its encoding and line endings.

```sh
pnpm --filter @svdt/api --silent report check-source-csv evidence.json original.csv
```

The command prints the matching SHA-256, the number of checked rows and their one-based physical start lines in file order. For example, `"recordStartLines": [4, 7]` points to the two records beginning on lines 4 and 7. A quoted field can span multiple physical lines. Each newly imported Kraken staking reward points to its own record, even when rewards share a reference ID. A trade can point to several records. Existing archives keep the line references recorded at the time of saving. It exits with a failure if the file bytes, positional headers, record start lines or listed cells differ. It works with event-only and figure-linked downloads. If the evidence contains an `importerId`, the verifier uses that importer for the header check. You can also pass an independently known importer ID as the final argument to `check-source-csv`. An unknown or contradictory ID fails verification. With neither ID, older downloads retain the original header check against the registered formats. Successful importer-specific checks also print the importer ID. Its scope is the supplied CSV and the rows listed in the evidence. To verify the saved calculation, use the separate report verification command with an independently retained report ID.

New evidence JSON downloaded from a saved figure includes the archived `importerId` when available. You can run the source check directly on the download without supplying the format separately. New filenames end in `-v2.json`. Previously saved download links still produce their original documents and checksums.

A verified row with a nonblank field beyond the header earns a `csv_extra_values` review warning even if the export has no importer ID. The warning identifies the physical record start and the first such column, both one-based. Original rows highlight all populated fields beyond the header. For example, an unquoted `1,234` could have been recorded as `1` with a leftover `234`. Compare the quantities and fees with the original statement. Quoted commas and trailing empty fields do not trigger this check. The warning leaves historical data unchanged.

When the importer is recorded or supplied, both `check-source-csv` and `check-evidence` also report any review notes for the verified rows. Each entry in `reviewWarnings` gives the physical CSV line, a code and a message. For example, `coinbase_conversion_note` flags a conversion whose assets or quantities need checking against Coinbase, and `bitflyer_asset_lock` flags a movement whose classification and fees need review. For a Coinbase reward or crypto movement with a subtotal or unit price but no price currency, the source check reports `coinbase_missing_valuation_currency`. A conflicting unit on a recorded Coinbase amount produces `coinbase_amount_unit_conflict`. The transaction detail, saved figure and offline check identify the source line and the conflicting fields and units. If the archived Coinbase header repeats a recognized column name, both views identify the repeated headings and the offline check reports `coinbase_duplicate_columns` once at the physical header line. The checker still flags unit conflicts that it can establish from the other columns. For example, repeated Notes headings on a buy leave the quantity, price and fee comparisons available. If an archived bitFlyer file repeats the remarks heading, an exact AssetLock marker in any remarks column produces `bitflyer_ambiguous_remarks`. The saved figure and transaction detail also identify that line for comparison with the original bitFlyer record. These notes accompany a successful source check. The field is omitted when none of the selected rows needs review.

For a Japanese industry-standard CSV, `jp_negative_increase` points to a negative 増加数量 that a previous parser could have treated as a positive credit. If several columns carry that heading and any contains a negative quantity, `jp_ambiguous_increase` asks for a manual check of the original columns. Neither warning changes a saved figure.

Use the saved calculation JSON to check the figure in an evidence download.

```sh
pnpm --filter @svdt/api --silent report check-figure evidence.json report.json
```

This verifies the calculation’s content hash and report ID, finds the figure by its recorded path, compares its exact value and unit, and follows the saved transaction history to check that the selected event supports that figure. If the download includes a rule-pack identity, rule IDs or linked transaction IDs, the command checks those too. Success prints the report ID, event ID, path, value and unit. Earlier event-only downloads can still use `check-source-csv`.

For Form 8949, the matching installed rule pack supplies the rounding rule. If an older download lists an additional rule that the saved calculation alone cannot confirm, the command exits with the required pack ID and version. Earlier downloads that omit a rule list still support the amount and transaction checks.

Archive availability flags and citation text come from outside the calculation JSON. Use `check-source-csv` to check the listed raw cells against the original CSV, and `verify` with an independently retained report ID to confirm the expected calculation.

## Compare saved archives across deployments

Use this check alongside [ledger and original upload comparisons](canonical-csv.md#compare-two-full-ledgers). Both deployments must support the endpoint. Pause writes while collecting these independent downloads. Request `GET /v1/users/{userId}/archive-verification` for the same user on each deployment with its tenant API key. Save both successful JSON responses separately outside the repository.

Each request reads a single database snapshot in batches. It checks the stored IDs against the quote sets and opening declarations, including the basis currency. For each saved calculation it verifies the report ID, output hash, year and jurisdiction, and checks that recorded source references belong to imports for this user. HTTP 409 means verification failed. No partial summary is returned. If either request times out, leave migration verification open.

The `svdt-archives-v1` download contains user-specific counts and aggregate checksums for price snapshots, opening balances and saved calculations. The calculation checksum includes the original JSON text, save time and source map. Reserializing a report, changing a reference or losing the distinction between a legacy missing map and an empty map changes the checksum.

```sh
pnpm --filter @svdt/api --silent report compare-archives /private/before-archives.json /private/after-archives.json
```

The command prints counts and match flags. Exit 0 means all three groups match. Exit 1 indicates an input problem or a source without any saved records. Exit 2 means a group differs. Investigate before retiring the source. Identical summaries cannot establish their own origin, prove that all historical rows existed in the source, or verify the contents of original uploads.

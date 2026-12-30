# Import US broker-reported figures

Use the tenant API to keep a snapshot of the figures on a broker statement. The exchange imports endpoint takes transactions. Sending a statement to the broker endpoint creates an independent record for comparison. Each snapshot retains the uploaded bytes, their SHA-256 digest and the source line of each figure. A corrected upload has its own ID and can be compared with the earlier version.

## Compare a statement in the web app

Open **Import → US broker statements (1099-DA)**. With a configured API, select a normalized CSV, enter the ledger account alias and statement year, and choose **Save and compare**. If the upload fails, the form retains the valid account and year you submitted. Select the corrected file and choose **Save and compare** again. To reopen a snapshot, search by the same account and year. The snapshot ID and source digest identify the imported version. Select **Download original statement CSV** beside the digest to retrieve that snapshot, including its original quoting, byte order mark if present, and line endings. Its SHA-256 checksum matches the digest on the page. The shared demo provides a fixed synthetic statement.

Before saving, you can choose **Check CSV before upload** with just the file and statement year. The check runs on your device. Cancel it with **Cancel file check** or edit a field to discard the result. An unreadable file, malformed CSV, invalid header or row count stops the check. For other errors, the page shows the first issue on each of up to five affected rows. Download the full list as a CSV with only `issue` and `source_line`. Source lines start at 1 and refer to the first physical line of each record, including records with quoted line breaks.

When all rows pass, the page counts individual sales, aggregates, blank basis, explicit zero basis and unknown coverage. This check does not verify the account or compare the statement to the ledger. **Save and compare** uploads the selected file and the server validates it again.

On a saved statement, choose **Compare saved versions** and select another snapshot for the same account and year. The selected pair shows source line numbers and reported values side by side. Identical rows match one for one regardless of ordering or decimal formatting. Changed sales are paired when their transaction ID is unique in both snapshots. Other differences are shown on their respective sides, including changes to aggregates and sales without an ID. Missing basis and reported zero remain distinct. This comparison is read-only and does not mark either form superseded.

Use **Difference** to review changed sales, rows found on just one side, or a specific field changed in a paired sale. For example, a sale with both proceeds and basis changes appears under both fields and counts once in **All differences**. Rows that could not be paired never count as field changes. The table shows 25 differences per page. Each line link opens the corresponding row in that original statement. **Clear filters** keeps both statements selected. **Swap statements** reverses the comparison and shows all differences.

To keep a comparison, open **Save and verify both statements offline**. Save the displayed command separately and download the ZIP. The download checks both original files again and includes every difference regardless of the selected filter or page. Keep these files private. Run the saved command from the project root. Adjust the path if necessary. The command reads the ZIP in memory without extracting any files. If your browser already extracted the package, set `files` to that directory instead.

```sh
files="$HOME/Downloads/broker-comparison-<first 12 checksum characters>.zip"
pnpm --filter @svdt/api --silent report check-statement-comparison "$files" EXPECTED_SHA256
```

The verifier accepts ZIPs up to 8 MiB with exactly three regular entries. Each CSV can be up to 1 MiB and the comparison JSON up to 5 MiB. The same file limits apply to an extracted directory.

The package includes the exact uploads as `baseline.csv` and `comparison.csv`. The SHA-256 shown in the command covers `comparison.json`, which records both file checksums, statement IDs, row counts, account, year and unchanged count. The `differences` list records both rows and changed field names for each paired sale. A one-sided row has only its own side. The offline command checks the saved digest and rebuilds the complete comparison from the CSVs. It prints counts on success. This verifies consistency with the separately saved checksum. It cannot establish who issued the files or which version to file.

The comparison with the ledger runs a US calculation for the statement year and account evidence. It uses the US method and time zone from Settings when the active jurisdiction is US, or FIFO and the US rule pack's default zone otherwise. Check each source row's reported figures, ledger values and differences. Unpaired disposals refer to this statement only. Saved source rows are still visible if calculation fails.

The comparison download includes the selected statement ID and calculation provenance. The accountant ZIP includes the normalized broker statement, its original upload digest, and CSVs for the reported source lines, the comparison, unpaired ledger disposals, and the draft worksheet when available. Rows that require review include their reason and leave worksheet amounts blank.

On the statement page, **Verify this statement offline** provides the normalized JSON and a command with the selected statement ID, full SHA-256 and both download filenames. Download the original CSV from the same page. Both links check the checksum shown for that snapshot. The statement detail, two-version comparison and JSON download reparse the original CSV before showing normalized figures. If the rows differ, the detail page offers the original CSV and withholds the comparison and accountant package. A ledger reconciliation that records a different upload checksum is withheld even if the statement ID matches. The files remain available when ledger comparison is unavailable. Run the command from the project root after setting the download folder. The verifier checks the original bytes and every normalized row. The demo filenames start with `demo-`.

## Prepare a CSV

Start with the [synthetic example](../examples/broker-statement-1099-da.csv). Create one UTF-8 CSV per ledger account and statement year. Use the ledger account alias. Omit taxpayer IDs, names, addresses and broker account numbers. Include the seven required headers in any order. Each file can contain up to 1,000 rows and 1 MiB.

| Column | What to enter |
| --- | --- |
| `kind` | Use `sale` for an individual sale and `aggregate` for a broker-reported aggregate. Keep the aggregate on one row. |
| `asset` | The corresponding ledger asset identifier. |
| `quantity` | The positive quantity as a decimal, retaining the precision on the statement. |
| `date_sold` | The reported calendar date as YYYY-MM-DD. An aggregate with no reported date may leave this blank. |
| `proceeds_usd` | The proceeds from box 1f, as a USD decimal. Represent a parenthesized negative amount with a leading minus. Rows whose only proceeds appear in a different box are outside this format. |
| `basis_usd` | The USD basis shown in box 1g. A blank cell means no amount was supplied. A reported zero is `0`. |
| `coverage` | `covered`, `noncovered` or `unknown`, according to the broker's statement. |
| `date_acquired` (optional) | A specific acquisition date as YYYY-MM-DD. Leave blank when multiple or unknown. |
| `sale_transaction_id` (optional) | Include the sale transaction ID when available. Column (a) displays the supplied ID with the asset and exact quantity. |
| `basis_reported` (optional) | Whether the broker reports basis to the IRS, taken from the statement. Use `yes`, `no`, or blank for unknown. Coverage and the presence of a dollar amount are recorded independently. |

The import accepts this normalized format. Broker-specific exports and PDFs require conversion. The API validates every row before saving the snapshot. For the source fields and aggregate reporting conventions, see the [IRS instructions for Form 1099-DA](https://www.irs.gov/instructions/i1099da).

## Upload and read back

Use the base URL, API key and user ID for your tenant. The following commands import the example, read its rows and list the other snapshots for the same account and year.

```sh
statements="$SVDT_API_URL/v1/users/$SVDT_USER_ID/broker-statements"
scope='account=demo-broker&taxYear=2026'
statement_id=$(curl --fail-with-body --silent --show-error \
  -H "Authorization: Bearer $SVDT_API_KEY" -H 'Content-Type: text/csv' \
  --data-binary @docs/examples/broker-statement-1099-da.csv "$statements?$scope" | jq -er .id)
curl --fail --silent --show-error -H "Authorization: Bearer $SVDT_API_KEY" \
  "$statements/$statement_id/source" -o "broker-statement-$statement_id.csv"
curl --fail-with-body -H "Authorization: Bearer $SVDT_API_KEY" "$statements/$statement_id"
curl --fail-with-body -H "Authorization: Bearer $SVDT_API_KEY" "$statements?$scope"
```

A new snapshot returns HTTP 201. The same bytes for the same user, account and year return HTTP 200 with the original ID. A malformed row returns HTTP 422 with the record's starting line. The list returns up to 50 snapshots in ID order. Pass its `nextCursor` as `cursor` to read the next page. Deleting the user also removes their snapshots.

## Compare with the US ledger

Pass the saved statement ID in a calculation request. Use the statement year and the same time zone and cost-basis method as the report you want to check. The API recomputes from the current ledger and overrides on each request. A corrected statement has a different ID, so the caller chooses the version to compare.

```sh
curl --fail-with-body -H "Authorization: Bearer $SVDT_API_KEY" \
  -H 'Content-Type: application/json' \
  --data "$(jq -n --arg id "$statement_id" '{jurisdiction:"us",taxYear:2026,timeZone:"America/New_York",brokerStatementId:$id}')" \
  "$SVDT_API_URL/v1/users/$SVDT_USER_ID/calculations" | jq .reconciliation
```

Each result identifies the statement's original `sourceLine` and the corresponding engine `disposalIds`. The engine compares individual sales within the statement account by asset identifier, local sale date and exact quantity. It also checks the acquisition date when supplied. A broker row may describe one lot, all lots acquired on one date in the same sale, or the whole sale. The comparison adds unrounded proceeds after selling costs and applies an inclusive USD 0.01 tolerance to proceeds and basis. This tolerance is an application setting fixed for this version. The engine reports differences as the broker amount minus the engine amount. [IRS instructions for Form 1099-DA, box 1f](https://www.irs.gov/instructions/i1099da)

| Result | How to read it |
| --- | --- |
| `matched` | The amounts agree within the tolerance, with a unique pairing. |
| `proceeds_mismatch`, `basis_mismatch` | The row has a unique pairing and the indicated amount differs. A row can have both differences. |
| `basis_missing_noncovered`, `basis_not_provided` | The paired broker row leaves basis blank. The former applies when the broker identifies the units as noncovered. |
| `engine_issue` | A fix-queue issue or basis shortfall affects the sale, a source lot or a broader calculation assumption. Review the provisional figures. |
| `not_in_engine` | This statement row has no engine disposal for its account, asset and local sale date. |
| `not_on_form` | An engine disposal has no counterpart in the selected snapshot. Other statements may contain it. |
| `aggregate_review`, `needs_review` | The statement contains an aggregate, possible pairings overlap, or the quantities or dates do not identify a supported split. The engine leaves the affected rows available for manual review. |

The reconciliation accompanies the calculation. The original ledger, reported figures and tax totals remain available independently.

### Review a saved statement in the web app

Open the statement and use **Ledger result**, **Form 8949 status** or a CSV **Source line** to narrow the list. Filters apply together. Each menu shows whole-statement counts. A single source line can have multiple ledger results. The page shows up to 25 matching rows in original CSV order, with the same source lines on the worksheet. Use the line links to move between the two tables. Expand **Ledger disposal IDs** to open the current transaction. Downloads still include the complete report.

Use **Unpaired sale status** to review ledger disposals without a confirmed match, up to 25 at a time in reconciliation order. Each available sale links to the ledger transaction and shows the sale date in the calculation time zone. Filtering, paging or clearing this list keeps your place in the statement and worksheet, and vice versa.

When the worksheet is available, **Review reason or draft box** can isolate one reason for review or one of the draft boxes G, H, J and K. The box filter includes proposed basis corrections. For example, choose **Box G** together with **Verify basis correction** to see only those proposals. Rows still awaiting review have a reason and no draft box. A combination that cannot match returns no rows. The menu counts cover the whole statement. If the worksheet becomes unavailable, the detail filter is ignored and you can still look up an original CSV line.

The app verifies the original CSV before showing its rows. If the calculation is unavailable, or if its comparison or available worksheet does not cover each verified source line exactly once, the original rows remain searchable by line number. Calculation downloads and comparison links are withheld for that view. An older calculation without a worksheet can still show ledger results.

## 2025 Form 8949 worksheet

For 2025, `reconciliation.form8949Worksheet.entries` returns one entry per statement source line. Each draft line includes its digital-asset box, description, local dates and USD columns (d) through (h). G and J apply to short- and long-term sales respectively when basis was reported to the IRS. H and K apply when it was not. The importer reads this distinction from `basis_reported`. Multiple purchases in the same holding-period category can use VARIOUS for the acquisition date. [2025 Form 8949](https://www.irs.gov/pub/irs-prior/f8949--2025.pdf)

A `verify_basis_correction` entry shows the result **if the ledger basis is confirmed correct**. For G/J, column (e) shows the broker basis and column (g) shows broker basis minus ledger basis. For H/K, column (e) shows the ledger basis and column (g) is zero. Both proposals use code B. A blank unreported basis alone uses the ledger basis and leaves the adjustment blank. Reconciliation compares exact amounts within a cent. The worksheet checks whether amounts agree after report rounding, so even a one-cent difference can require review. [2025 IRS instructions, columns (d)–(h) and the code B worksheet](https://www.irs.gov/pub/irs-prior/i8949--2025.pdf)

Open **Statement subtotals by box** for the full selected statement. Follow a subtotal to inspect its lines. The current unpaired sales filter stays in place. The accountant ZIP includes the same `draft-8949-subtotals.csv` when there are amounts to summarize. Each group sums the displayed USD columns independently. Proposed basis corrections stay separate from ordinary drafts even in the same box. An explicit zero adjustment stays visible. Rows with no draft amounts are excluded. These subtotals must not be added to ledger totals.

Entries marked `needs_review` include a reason and omit form columns. These cover uncertain matches, engine issues, unresolved holding periods, unknown basis reporting, missing reported basis and proceeds differences. The worksheet covers only the selected statement. Unpaired disposals remain in `unpairedDisposals`. For I and L, use the account-wide review below. For other tax years, the worksheet returns `unsupported_year` and the statement comparison is still available.

## Review disposals absent from all forms

For 2025 digital assets, box I covers short-term and box L covers long-term disposals for which the taxpayer received no Form 1099-B, Form 1099-DA or substitute statement. Check forms received outside Taxable as well as the uploaded snapshots. Column (d) uses net proceeds. [2025 Form 8949 instructions, Parts I and II and column (d)](https://www.irs.gov/pub/irs-prior/i8949--2025.pdf)

In the connected web app, open **US broker statements → Review sales absent from broker forms (2025)** and enter the ledger account alias. You can also start from a saved 2025 statement. Open the linked snapshots to inspect the source figures.

Use **Review corrected statements** to associate each superseded version with its final correction, open **Compare these statements** to inspect the pair in a separate tab, then apply the changes before checking sales. Choose **Cancel** to return to your existing selections and transaction IDs. Applying corrections successfully clears both, even when the updated list has the same sales. Review the recalculated list before confirming. The applied pairs can be reopened under **Superseded statements**.

Open the **Ledger transaction** link in a new tab to check the source event while keeping your current worksheet. For a matched transfer, the links open the original withdrawal and deposit. If a transaction spans multiple worksheet lots, **Show all lots for this transaction** clears the result and asset filters and groups the exact event’s lots, including those already reported. Use **Clear filters** to return to the whole worksheet. Each lot still needs its own review. Opening the source never fills in a broker sale ID.

Select **Cost basis history** on a sale to follow its recorded lots from acquisition through transfers using the displayed worksheet. Each step shows the original lot quantity and basis. A later step can carry the same basis forward, so do not sum the steps. Open the purchase or transfer records in separate tabs to inspect their source rows. Missing or ambiguous history is flagged. Expanding a trail keeps the current filters, checks and typed IDs without recalculating the report.

Use **Result** and **Asset** to narrow the worksheet. The menus count the full worksheet. Filtering keeps your checks and typed IDs in this tab. If a filter hides a checked sale, **Show all checked sales** brings the entire selection together before you can create a draft. **Clear filters** restores all rows. Neither action changes the downloaded report.

Select only sales you have verified against all forms received. You can include a transaction ID for each selected sale. The download contains the displayed calculation, and the accountant ZIP includes `unreported-sales-worksheet.csv` with every review status and draft amounts for confirmed rows. Reopening starts a new review.

**Confirmed drafts by box** sums the displayed proceeds, basis and gain or loss independently for each box on the full worksheet. Choose a box to inspect its rows, then narrow by asset. These totals stay fixed as you filter. When there are confirmed rows, the accountant ZIP includes the same amounts and row counts in `unreported-draft-totals.csv`. Those sales are already in the ledger.

The JSON worksheet includes `statementEvidence`, one entry per scoped snapshot with its ID, original file SHA-256 and `replacedBy` (the selected final ID, or null for a current statement). The accountant ZIP includes the same evidence in `broker-statement-evidence.csv`, with a blank replacement for each current statement. Earlier worksheet exports list the current statement IDs.

1. Request a calculation with the account name. This also works for a wallet that has no broker snapshots.

   ```json
   {"jurisdiction":"us","taxYear":2025,"unreportedSales":{"accountName":"demo-broker"}}
   ```

2. In `unreportedSalesWorksheet`, inspect `statementIds` and the entries. Use each `disposalId` to look up its event, asset, quantity and lots in the calculation. `reported` identifies a sale paired to at least one current snapshot. `needs_review` identifies an ambiguous statement match, engine issue or unresolved holding period. Only `awaiting_confirmation` entries carry a review key.

3. For each lot you have checked against **all forms received**, resubmit the same request with the corresponding review key in `confirmed`. Supply the sale transaction ID when available. This example uses shell variables for the actual review key and API credentials.

   ```sh
   jq -n --arg key "$review_key" '{
     jurisdiction:"us",taxYear:2025,
     unreportedSales:{accountName:"demo-broker",confirmed:[{reviewKey:$key}]}
   }' | curl --fail-with-body -H "Authorization: Bearer $SVDT_API_KEY" \
     -H 'Content-Type: application/json' --data-binary @- \
     "$SVDT_API_URL/v1/users/$SVDT_USER_ID/calculations"
   ```

If a connection interruption or temporary service error prevents draft confirmation, **Review checked sales** returns to the selected lots with the typed IDs still in this tab. Check each entry before submitting again. There is no automatic retry. **Start a fresh review** discards those local entries. A rejected selection or a mismatched worksheet requires a fresh review. Before showing the confirmed download, the web client checks for one draft per selected lot, no extra drafts and the same current statement IDs. A successful HTTP response with an unchanged worksheet still requires a fresh review.

Each confirmed lot receives draft columns and its own holding-period box. Blank adjustments are represented by null. Confirmations apply only to that request. A changed disposal, time zone or current snapshot set can invalidate a key. If any submitted key is stale, the API returns HTTP 422 for the whole request. Read a fresh worksheet before confirming again.

By default every saved snapshot for the account and year participates, even when there are more than 50. If a broker issued a corrected form, pass `unreportedSales.replacements` with a `previousId` and the corresponding `currentId` for each superseded snapshot. All IDs must belong to this user, account and year. For successive corrections, point each earlier version directly to the final one. Separate statements from the same broker can both remain current.

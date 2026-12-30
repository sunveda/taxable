# svdt Canonical CSV (v1)

_Status: Stable v1 · Importer: `svdt.canonical.v1` (`packages/importers/src/formats/canonical.ts`)_

A documented, exchange-neutral CSV that any history can be converted into. It's the
fallback for exchanges we don't support yet, the target for partner exports (B2B), and
the format the [ledger download](#downloading-the-ledger) writes.

The writable import screen provides a [blank template](../../apps/web/public/templates/svdt-canonical-v1.csv) and a Japanese or English guide to all seven row types. Automatic detection opens the guide when the local check or the upload cannot identify a format. If you chose a specific format, check its required headings first.

Copy the 19-column header without changing it. The template includes optional fee valuations and contains no transactions. Enter one row per transaction and leave unused fields blank. Select the completed file, choose automatic detection and check it on your device before importing.

## Rules
- UTF-8, comma-separated, RFC 4180 quoting, first row is the header. Column order doesn't matter; unknown columns are ignored.
- A populated field past the last header column produces an `unrecognized_row` warning on that record’s starting line. Other records still import. For example, write the quantity `"1,234"` in a single quoted field. Empty trailing cells are allowed.
- Quote the whole field when it contains a comma, a newline or a double quote. Write a literal quote twice inside that field. A misplaced quote rejects the entire upload with HTTP 422 (`invalid_csv_quote`) and the record’s starting line.
- Each recognized column name may appear once. A duplicate returns HTTP 422 (`duplicate_csv_column`) with the header line and column name before any events are saved. This includes ledger-export headings such as `sent_value_currency`, `ledger_format`, and `text_encoding`. The importer ignores repeated unknown headings and empty header cells. Previously archived rows retain their original fields. A file with ambiguous headings cannot establish ownership of an earlier withdrawal fee.
- `timestamp`: ISO-8601. An offset is recommended (`2025-01-02T10:00:00Z`, `2025-01-02T19:00:00+09:00`); if it's missing, UTC is assumed.
- **Quantities are positive.** The direction comes from the column (`sent_*` vs `received_*`).
- Use plain numbers where possible. If an amount includes a trailing code of three to five letters separated by whitespace, it must agree with the corresponding asset or currency. For example, `1 BTC` with asset `XBT` is valid. A quantity of `1 ETH` with asset `BTC` or a value of `100 USD` with currency `JPY` produces an `invalid_number` warning. The row is skipped and any previously saved withdrawal and fee are preserved. This check applies to both trade legs, fees, valuations and cost basis.
- **Assets** are tickers (`BTC`, `ETH`, `USDC`). Common fiat currencies use their ISO code (`USD`, `JPY`, `NZD`, `MXN`; the list is `packages/importers/src/assets.ts`). Write any other fiat currency as `fiat:XXX` (e.g. `fiat:MNT`): some ISO codes are also crypto tickers, so a bare unknown code is read as crypto.
- **Valuations and cost basis** accept a currency code such as `USD` or its explicit form `fiat:USD`. Both record the amount in USD. This also applies to the separate sent-leg and fee valuations. A stated zero, including `-0.00`, records a known amount of zero. Omit both the amount and its currency when the value is unknown. If only one cell is filled, the receipt flags the source line as `invalid_number`. Other valid rows import normally. On re-import, a flagged row preserves the existing transaction and any fee previously recorded for it.
- For ordinary canonical rows, `account` defaults to the account chosen at upload. Ledger exports include the original wallet.
- For ordinary canonical rows, `id` is optional but recommended. Re-importing rows with the same `id` doesn't duplicate them. Without an `id`, a hash of the row's content is used.

## Columns

| Column | Used by | Meaning |
|---|---|---|
| `timestamp` | all | When it happened |
| `type` | all | `trade`, `transfer`, `income`, `fee`, `deposit`, `withdrawal`, `ignore` |
| `account` | all | Account the row belongs to (optional) |
| `sent_asset`, `sent_quantity` | trade, transfer, withdrawal | What left the account |
| `received_asset`, `received_quantity` | trade, income, deposit | What arrived |
| `fee_asset`, `fee_quantity` | trade, transfer, fee, withdrawal | Fee paid (separate from `sent_quantity`) |
| `value`, `value_currency` | trade, income, deposit, withdrawal, fee | Market value of the received (or sent/fee) amount, if known |
| `fee_value`, `fee_value_currency` | trade, transfer, withdrawal | Market value of the attached fee. A withdrawal records the fee as its own event linked to the same CSV row. |
| `to_account` | transfer | Destination account the user owns |
| `income_type` | income | `staking`, `mining`, `airdrop`, `interest`, `hard_fork`, `other` |
| `cost_basis`, `cost_basis_currency` | deposit | Original cost of coins arriving from outside, if known. Must not be negative |
| `acquired_at` | deposit | Original acquisition time, if known. Must not be later than `timestamp` |
| `id` | all | Stable row id (optional) |

The **Used by** column identifies which transaction types can record a field. For example, a transfer carries existing lots between accounts. The importer flags a transfer row that specifies a deposit’s original cost basis or acquisition date. For populated fields that the selected type would discard, the receipt identifies the source line and incompatible columns. Check the transaction type and correct the row. Other valid rows in the file still import.

To record a fee paid on a deposit or income receipt, use a separate `fee` row with its own ID, `fee_asset`, and `fee_quantity`. Put the fee’s optional market value in that row’s `value` and `value_currency`. An incoming row with a positive attached fee produces an `unrecognized_row` warning and is excluded. A zero fee quantity means no fee. If an older import already recorded the incoming transaction correctly, add only the missing fee so the receipt is counted once.

## Map a CSV with different headings

Choose **Map columns from another CSV** on the writable import page. Select a comma-separated UTF-8 or Shift_JIS file with headings in its first record. Files may be up to 4 MB. The tool displays the headings and row count locally. Use up to 64 unique nonblank headings, each at most 120 characters. Each record needs the same number of fields. Use the normal importer for a ledger export or a file already marked with `text_encoding`.

Exact template headings start selected. Assign each other column a destination or explicitly choose **Leave out**. The summary below the columns counts mapped, intentionally omitted and unassigned columns. Use **Go to first unassigned column** to focus the next unfinished choice. Each destination can appear once. Both `timestamp` and `type` are required. The mapper trims surrounding whitespace and preserves values. It cannot translate exchange-specific type names, units, signs, dates or currencies. Map a stable transaction ID whenever possible. Without an ID, changing the mapping can change generated IDs.

**Review suggested columns** lists possible matches for unassigned English or Japanese headings. For example, **Asset in** and **受取通貨** both mean a possible `received_asset`. If both appear, neither is suggested until you resolve one. Matching allows differences in case, character width, spaces, hyphens and underscores. It uses only headings. Generic labels such as **Amount** and **Reference** remain for you to decide.

**Apply suggested columns** fills only the listed choices. Check the directions, units and identifiers against the original file. **Undo suggested columns** restores the prior choices until you edit a column, load a mapping or choose another file. Applying suggestions never skips columns, converts rows, saves a mapping or submits a file.

**Check mapped rows** parses the converted data with the canonical importer. A malformed record, unsupported value, parser warning or repeated transaction ID blocks the CSV download. If rows have the wrong column count, download the list of affected lines and fix the structure first. Once the columns align, the mapper groups warnings and distinguishes repeated IDs with matching transaction details from those with differences. Each repeat points back to its first occurrence. The reports use original line numbers, including blank lines and quoted multiline fields. The combined CSV lists every parser warning and repeated ID using only issue codes and line numbers. It excludes cell values, IDs and file names. Explicit `ignore` rows count as skipped. A file needs at least one candidate transaction. Verify the totals and choices yourself, especially omitted fields.

When a trailing unit code conflicts with a declared asset or currency, the local preview and **Check mapped rows** show the first five affected source lines with every conflicting column pair on those lines. Each affected row counts once toward the invalid number warnings. **Download all conflicting unit pairs (CSV)** lists each conflict on a separate row with the original record’s starting line and the two canonical column names. Even when a mapping omits multiline fields, use these line numbers in the original CSV. The download excludes source headings, account names, IDs and cell values. Correct the original file and check it again.

When accepted rows lack an `id`, both the mapper and the regular canonical preview show how many source rows receive generated IDs. The local check compares all parsed cell values of those rows within this file. In the mapper it compares the converted cells, so differences in omitted columns disappear. Identical rows receive separate IDs. Check whether each is a separate transaction before uploading. Reimporting an edited row without a stable ID can add another transaction.

**Download line numbers for generated IDs (CSV)** lists every affected row. The first matching line is blank on the first occurrence. The page shows up to five matching pairs. Both columns use original file lines in the mapper and uploaded file lines in the regular preview. Skipped rows, rejected rows and ledger restores are excluded. A withdrawal with a separate fee counts once. The comparison does not check the ledger, change IDs or remove rows.

**Download matches with different cells (CSV)** compares transactions without supplied IDs after parsing. For example, quantities written as `1` and `1.00` can match. The account, exact amounts and any separate withdrawal fee must agree. The first occurrence of each different set of cells points to the earliest equivalent row in this file. Further copies of those cells appear in the exact match list instead. The download contains only the two line numbers. Review the original records before importing. Both transactions remain separate candidates.

**Download matches with supplied IDs (CSV)** pairs each row without an ID with the first matching row that has an ID, even if the identified row appears later. This check compares parsed transaction details, including the account, decimal quantities, valuations and any separate withdrawal fee. The mapper keeps a blank account distinct from any named wallet. The regular preview uses the selected account for blanks. Ledger restores and rejected rows are excluded. The download contains only line numbers. Matching details can represent separate transactions, so review the pairs against your original records.

**Download mapped CSV** creates a private local file using the template columns and the reversible `text_encoding` marker for spreadsheet prefixes. Keep the original. Select the converted CSV in the normal import form, choose the account and check it before importing. Saved checksums and source lines refer to that converted file. The mapper never uploads either file or compares against existing ledger rows.

**Download line guide (CSV)** links each original data row (`source_line`) to the corresponding start line in the converted file (`mapped_line`). Use the converted line number on a receipt to find the original row. Blank lines and multiline cells can shift these numbers. The guide lists `candidate_events` before ledger checks. A skipped row has zero candidates. A withdrawal with a separate fee has two candidates, one of which is counted under `generated_fees`. An explicit fee row has one candidate and zero generated fees. The guide contains only line numbers and counts. Keep it with the exact pair of files.

**Save mapping (JSON)** saves a version, an ordered heading checksum and the choices for each position. It excludes original headings, file names and sample rows. To reuse it, select the next original file, load the JSON, review the choices and check again. Changed heading names or order require a new mapping. Saving and loading mappings require browser support for Web Crypto.

## Meaning of each type

| `type` | Engine event | Taxable? |
|---|---|---|
| `trade` | Buy, sell or swap | Disposal of `sent_*` unless it is fiat |
| `transfer` | Move between the user's own accounts | No; basis moves with the coins. A crypto fee is a disposal (rule pack). |
| `income` | Staking, mining, airdrop, … | Per rule pack |
| `fee` | Fee only (e.g. failed transaction gas) | Disposal of the fee coins (rule pack) |
| `deposit` | Coins arriving from a wallet we can't see | No; flagged if `cost_basis` is missing |
| `withdrawal` | Coins leaving to a wallet we can't see | No; flagged for review (could be a payment or sale) |
| `ignore` | Nothing | Counted as skipped |

## Example

```csv
timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,fee_asset,fee_quantity,value,value_currency,to_account,income_type,id
2025-01-02T10:00:00Z,trade,USD,1000,BTC,0.01,USD,5,,,,,t1
2025-01-03T10:00:00Z,transfer,BTC,0.005,,,BTC,0.0001,,,ledger,,t2
2025-01-04T10:00:00Z,income,,,ETH,0.1,,,300,USD,,staking,t3
```

## Downloading the ledger

Use **All transactions (JSON)** or **All transactions (CSV)** on the Transactions page. Both downloads cover every account and year, including rows outside the current page. Partners can request `GET /v1/users/{userId}/ledger-export?format=json` or use `format=csv`. The default is JSON. Events are ordered by instant, then event ID. The API reads each download in one tenant-scoped database snapshot.

The overview shows the number of current normalized transactions across all years and the number of distinct source accounts they came from. Reimporting the same file keeps these counts stable. A single source row can produce several transactions, such as a withdrawal and its fee. Partners can read both counts with `GET /v1/users/{userId}/ledger-summary`.

When the list is filtered, the page shows how many matching transactions are visible and how many match across the ledger. API clients can add `includeTotal=true` to an events request to read the page and its full filtered count in one snapshot. The cursor affects only the page. Continuing from a page follows its last transaction timestamp and ID, even if new rows earlier in the list have been imported. Later pages link back to the first page with the same filters, including when a correction leaves the current page empty. If a saved page link cannot be read, the list explains the problem and offers the same return link.

A balance warning that identifies a wallet links to its transactions from the Overview and Fix queue. **Transaction wallet** matches the account on a normalized transaction, including either end of a transfer, across all imports. **Import account** matches the source account selected at upload. Filters combine with the event type. The list, its total, and its JSON and CSV downloads use the same selection. For API clients, `wallet` is the exact transaction wallet and `account` is the import account. A wallet-filtered events page or selection download returns the response header `X-Svdt-Wallet-Filter: applied`.

In **Import history**, choose **View current transactions from this import** to see active rows linked to one receipt. The account link still covers all uploads for that account. A replacement changes which receipt owns a transaction, so the current count can differ from the number originally saved. An import with no remaining rows yields an empty selection. The list, totals, original row lookup and matching downloads all respect the filter. Send the receipt UUID as `importId` to the events or selection endpoint. Both return `X-Svdt-Import-Filter: applied`. The web client refuses unconfirmed selections.

**Asset ID** matches an exact, case-sensitive ledger ID such as `BTC`, `fiat:USD` or a chain-qualified token. Use `asset=fiat%3AUSD` to find dollar movements. This includes amounts sent, received, transferred or paid as fees. A USD valuation alone does not match. Each transaction appears once even if several amounts match. Balance warnings link to the asset history and narrow it to the affected wallet when known. Asset-filtered pages and selection downloads return `X-Svdt-Asset-Filter: applied`. Deploy the API before the web app so that older servers cannot silently return a broader selection.

Select an asset in **Holdings at year end** to review its imported history. Wallet-specific rows include the wallet filter. Pooled rows include all wallets. These links show current imports up to and including the last day of the report year in the report’s time zone. Earlier purchases remain visible. Choose **Show all years** to include later activity while keeping the other filters. The list reflects current imports and can change after corrections. Review opening balances and corrections separately when reconciling the report.

Choose **2025 only** (or the displayed year) to isolate that local calendar year. Use **Choose a year range** to specify the first and last years, inclusive. Applying a range starts on the first page and keeps the other active filters. Select **Through December 31** to restore earlier activity, including prior purchases. These filters affect the list and downloads only. They do not change the calculation or exclude earlier cost basis from reports.

For example, add `fromYear=2024&throughYear=2025&timeZone=Asia%2FTokyo` to the events or selection endpoint. The optional `fromYear` requires both cutoff parameters and must be between 2009 and `throughYear`. Use the same year twice for one year. The range starts at the first local instant of the first year and ends just before the following January after the last year. Both endpoints also return `X-Svdt-From-Year-Filter: applied` when a start year is set. Deploy the API first. The web app refuses an unconfirmed start or end year.

Open an individual transaction to download **This transaction (JSON)** or **This transaction (CSV)**. The selection contains only the exact stored event, subject to the same account, wallet, asset, type, import and year filters. Return to the list for broader downloads. The JSON selection excludes raw source rows, import metadata and correction history.

For API clients, pass a single URL-encoded `eventId` to `GET /v1/users/{userId}/ledger-export/selection`. The response confirms the filter with `X-Svdt-Event-Filter: applied`. A missing, superseded or filtered-out event yields an empty selection. The full ledger endpoint rejects this parameter. Deploy the API first. The web download fails if the event filter is unconfirmed.

When the list is filtered, **Matching transactions (JSON)** and **Matching transactions (CSV)** download every matching row across pages. For example, `GET /v1/users/{userId}/ledger-export/selection?account=wallet&kind=income&format=csv` exports that source account’s income. An event, import, source account, wallet, asset, kind or valid year selection is sufficient. A year-end cutoff requires both `throughYear` (2009–2100) and `timeZone`, for example `throughYear=2025&timeZone=Asia%2FTokyo`. Both the events endpoint and the filtered download confirm a cutoff with `X-Svdt-Through-Year-Filter: applied`. Deploy the API before the web app. The JSON selection uses `svdt-transaction-selection-v1` and contains the applied filters, normalized events and their import IDs. Clear the filters to download the full archive with import metadata and correction history.

The JSON archive contains the format identifier `svdt-ledger-v1`, normalized events, source import metadata and the correction history in application order. Join an event row’s `importId` to `imports[].id` to find the source filename for its line reference. Monetary amounts and quantities are decimal strings. A monetary correction can include `action.currency` (USD or JPY). Preserve it when comparing ledgers. Older entries can lack that field. The [JSON Schema](../../apps/web/public/schemas/ledger-export-v1.schema.json) describes each of the six event types. The separate calculation download contains derived lots and report figures for the selected year.

The CSV uses the v1 import columns plus these export fields.

| Columns | Meaning |
|---|---|
| `id`, `account`, `to_account` | Original event ID, transaction account and any transfer destination. |
| `sent_value`, `sent_value_currency`, `fee_value`, `fee_value_currency` | Independent values of the sent leg of a trade or an attached fee. The primary leg uses `value` and `value_currency`. |
| `source_account`, `import_id`, `importer_id`, `source_ref` | Upload account, source file ID, importer and original row reference. |
| `ledger_format`, `text_encoding` | `svdt-ledger-v1` marks normalized asset IDs. `apostrophe-v1` adds one leading apostrophe to spreadsheet-sensitive text, including literal leading apostrophes. The importer removes that escape. |

A row that declares an unsupported `ledger_format` or `text_encoding` receives an `unrecognized_row` warning naming the column. Other valid rows are imported. Blank or omitted markers retain ordinary canonical CSV behavior for that field.

Rows marked `svdt-ledger-v1` must supply their original `id` and `account` (the sending wallet for a transfer). A missing heading or blank value produces a warning on the source line. Ordinary canonical rows can still omit these fields. Re-importing exported rows retains recognized stored event IDs. A fresh ledger can accept several transaction accounts in one file. On an existing ledger, upload under the original source account to update its rows. IDs already owned by another upload account are reported as conflicts. Expand the conflict count on the upload receipt to open the existing ledger entry for each distinct ID. The new import records its own file and line references. Keep the JSON archive for the original source links and corrections.

A canonical withdrawal with a positive fee generates two ledger events from a single CSV record. Both must be writable. If the withdrawal ID or the generated fee ID repeats an earlier candidate or belongs to another upload account, the entire pair is skipped. A later row cannot supply a fee for an earlier withdrawal. First occurrences reserve their IDs even when a companion ID conflicts. The receipt reports the number of affected pairs in `skippedWithdrawalPairs` separately from the conflicting IDs. A standalone fee on its own row remains independent. Restoring separate rows from a ledger export does not join them based on an ID suffix.

To remove a withdrawal fee, reimport the canonical withdrawal under the same source account and explicit row ID with blank fee fields or a zero fee quantity. The upload receipt shows how many former withdrawal fees this correction removed from the current ledger. The API returns this count in `supersededWithdrawalFees`. Repeating the same correction returns zero. New calculations use the corrected withdrawal. Saved reports keep the original fee and CSV evidence. A later import can restore the fee. Correcting the same row to a different transaction type also retires the former withdrawal fee. For example, a corrected transfer uses the fee on the transfer row. Importing just the withdrawal from a ledger CSV selection updates only the event in that selection. A fee entered on its own CSV row stays independent.

If an earlier import treated an explicit valuation or cost-basis currency such as `fiat:USD` as unknown, import the same file under the original source account and calculate a new report. Previously saved reports retain the figures recorded at the time.

## Compare two full ledgers

Pause writes while collecting the two exports. Download the full JSON ledger for the same user from the source and destination separately. Clear transaction filters first. Keep these files outside the repository and run this command from the repository root.

```sh
pnpm --filter @svdt/api --silent report compare-ledgers /private/before.json /private/after.json
```

The command runs offline and prints one JSON summary with counts for `events`, `imports` and `overrides`. It compares every exported field by ID, including decimal strings and notes. Formatting and object key order do not matter. A change in relative order among shared IDs sets `reordered`, including when two corrections switch places. A missing import, an importer mismatch or disagreement between a row ID and its nested event ID contributes to `brokenEventLinks`.

| Exit | Meaning |
| --- | --- |
| 0 | The exports match, the source has transactions and the event links pass. |
| 1 | Input error. Use two distinct files with full v1 archives. Check for invalid JSON, unknown fields, blank or duplicate IDs, or an empty source. |
| 2 | Differences or broken links found. Inspect the files locally before retiring the source. |

Re-importing a CSV can create new import IDs even when the underlying transactions look identical. A match only covers the supplied JSON. Verify that the files came from the intended environments and separately check original uploads, saved calculations, opening balances, prices and access controls.

## Verify original uploads

While writes are paused, request `GET /v1/users/{userId}/upload-verification` with the appropriate tenant API key on each deployment. Both deployments must support this endpoint. Use the same user ID and download each successful response separately. Keep the two summaries private and outside the repository.

In one read-only snapshot, PostgreSQL checks every referenced exchange file against its recorded byte length and SHA-256, then checks every broker statement version against its recorded SHA-256. A missing or inconsistent file returns HTTP 409 with no partial summary. A failed or timed-out request leaves verification incomplete. Run this check on demand because it reads all of the user's stored upload bytes.

A successful response downloads `svdt-uploads.json` in the `svdt-uploads-v1` format. It contains counts and aggregate checksums for two groups.

- `imports` covers every receipt, including repeated imports of identical bytes. The checksum includes the receipt ID, source account, importer ID, filename, encoding and verified file digest.
- `brokerStatements` covers all stored versions, including corrections. The checksum includes the statement ID, account, tax year and verified file digest.

Each group is sorted by ID and bound to the user ID. The response omits individual IDs, account names, filenames, file digests and raw data. Compare the two downloads from the repository root.

```sh
pnpm --filter @svdt/api --silent report compare-uploads /private/before-uploads.json /private/after-uploads.json
```

The command prints counts and a match flag for each group. Exit 0 means both groups match. Exit 1 means invalid input, the same file twice or no uploads at the source. Exit 2 means a count or checksum changed. Preserve the source and investigate discrepancies before retiring it.

These summaries cover the original files linked to database receipts and broker statements. They cannot establish the origin of a supplied summary, verify unlinked objects in storage, or check parsed transactions and saved calculations. Use the separate ledger check and [saved archive verification](calculation-provenance.md#compare-saved-archives-across-deployments) for those records.

## TurboTax raw activity preview

In Transactions, select one source account and clear other filters. Choose **Preview TurboTax activity (all years)**. The preview reads the complete active selection, including transactions beyond the visible page. The download uses this same snapshot. Refresh after changing imports. Verify the account contains only one source and avoid duplicate imports.

This is an experimental export using [Intuit’s unsupported-source instructions](https://ttlc.intuit.com/turbotax-support/en-us/help-article/cryptocurrency/create-csv-file-unsupported-source/L1yhp71Nt_US_en_US), [CSV template](https://digitalasset.intuit.com/DOCUMENT/A6oMzp4uC/Custom_CSV_Template.csv) and [transaction types](https://ttlc.intuit.com/turbotax-support/en-us/help-article/cryptocurrency/crypto-transaction-types-turbotax-support/L3c0kqr16_US_en_US). Vendor import acceptance is unverified. No data is uploaded to Intuit. The file excludes report calculations, overrides, cost basis, source references and identifiers. Keep the ledger archive for full records.

- Trades become Buy, Sale or Convert. USD buys add USD fees and USD sales deduct them for the market value field. Trades with crypto fees and other activity leave market values blank. Source valuations are not copied. Check prices before using the file.
- Crypto deposits, withdrawals, standalone fees (Expense), staking, mining, airdrops and other income use one-sided rows.
- A flagged event blocks the whole file. Examples include timestamps with fractional seconds, quantities requiring rounding beyond eight decimals, unsupported symbols, internal transfers, interest, forks and mixed wallets. Follow a transaction link to inspect the event. No transfer is split automatically.

# Data Ingestion Spec

_Status: Draft v0.2 · Last updated: 2026-10-12 · Architecture: [ADR-0017](../adr/0017-importer-architecture.md)_

## 1. Principles

1. **Raw is immutable.**
   - Every imported file or API response page is stored as-is, content-addressed (hash).
   - Normalization can be re-run when a parser improves. See [ADR-0009](../adr/0009-layered-ledger.md).
2. **Read-only only.** We never request trade or withdraw permissions. See [ADR-0014](../adr/0014-read-only-access-no-custody.md).
3. **Idempotent.** Re-importing the same data never duplicates events. Event ids are derived from the source and the source's own row/tx id.
4. **Every parser is tested** against real (anonymized) fixtures, with snapshot tests of normalized output.

## 2. Source types

| Type | Mechanism | Notes |
|---|---|---|
| Exchange API | Read-only API key or OAuth | Incremental sync with cursors; rate-limit aware; nightly refresh |
| Exchange CSV | Upload | Auto-detect exchange and format version by header fingerprint |
| Generic CSV | Upload of the [svdt canonical CSV](./canonical-csv.md) with a local column mapper | Fallback for the long tail; saved mappings are reusable |
| Wallet address | Chain indexer (provider abstraction) | BTC (xpub/address), EVM chains, Solana in MVP |
| Broker tax forms | 1099-DA CSV/PDF | Stored as the **reported-figures** layer, not as ledger events |
| B2B push | Tax API batch import | Partner-provided events in the canonical schema |

### Check a CSV before uploading

On the writable import page, choose a file and account, then select **Check CSV before upload**. The browser runs the same CSV parser in a worker with the selected format or automatic detection. Checking does not upload the file or write to the ledger. The public demo has no upload form.

The summary shows the format, encoding, source row counts, candidate transactions and repeated transaction IDs within the file. It groups warnings by type and shows up to five distinct source lines per group. Raw cells and parser messages stay out of the summary. Editing an input, resetting or submitting clears the result and cancels an active check.

For each repeated ID, only the first transaction candidate can be saved. The preview compares each repeat with the first candidate for that ID and shows up to five examples per group, with differing details first. It compares the parsed transaction fields exactly, ignoring object key order and source row references. A difference can include a changed timestamp, transaction type, fee or quantity. Two rows with matching parsed details can still differ in raw fields the parser ignores. Separate fee events count as candidates. A repeat is a reason to inspect the source before importing, even if the parser produced no warnings.

For a canonical withdrawal, the preview reports a difference in the fee when only one of the repeated withdrawals has an attached fee. It also counts withdrawal rows whose withdrawal or generated fee ID repeats a prior candidate. Both parts of each affected row will be skipped together. This local check cannot see IDs owned by other upload accounts.

Open **Find repeated IDs by line** in the preview or CSV mapper. Enter the physical start of either the first candidate or a repeated candidate in the original CSV. **All repeats** lists matching pairs in processing order, five at a time. **Only differing repeats** searches the separate report of parsed differences when available. Counts refer to candidates, including separate fee IDs. A pair with the same start on both sides counts once. An unavailable position is shown as unknown when the other side matches. The search reads the local reports without uploading data or displaying IDs. A match does not establish whether a withdrawal and its fee will be saved.

Each lookup result shows which parsed fields changed or says that the details match. **Download all repeats and changed fields (CSV)** saves `svdt-repeat-details.csv` in processing order. Each repeated candidate gets its own row, even when a withdrawal and its fee share both line numbers. The columns are `source_line`, `first_id_line` and `changed_fields`. Missing positions stay blank. The final column is empty for a match and otherwise contains sorted field codes separated by `|`, such as `fee|receivedQuantity`. An unrecognized field is reported as `other`. This report contains no transaction IDs, values, raw column names or account names. Existing line-only downloads are unchanged.

Expand **Which withdrawal or fee IDs repeat?** to inspect the first five skipped rows. The first use of the withdrawal ID and the first use of the fee ID may be on different lines. Even a skipped pair reserves both IDs for the rest of the file. **Download skipped withdrawal lines (CSV)** saves one row per skipped pair with its source line, the repeated member (`withdrawal`, `fee` or `both`) and the first line for each repeated ID. Unavailable or inapplicable lines stay blank. The column mapper reports positions in the original file, including when a discarded cell spans several lines. This local report excludes IDs and values.

Expand **See which fields changed** to locate differences by field. Each field counts all repeats that differ from their first candidate and lists up to five line pairs. For example, if six repeats change the quantity received and only the last one changes the fee, the fee group still points to that last row. A repeat can appear in more than one group. The preview displays predefined labels and line numbers without revealing the underlying values.

**Download differing repeats (line numbers only, CSV)** appears when a repeat differs. It saves `svdt-csv-differing-repeats.csv` locally with the `source_line` of each differing candidate and the corresponding `first_id_line`, in processing order. Compare both lines in the original CSV before importing. This file contains no transaction details. The full issue download still includes every repeat.

Open **Find warnings by line** in the preview or CSV mapping result to check a source record beyond the first five examples. Enter its physical starting line in the original file and choose **Find warnings** or press Enter. For a quoted record spanning several lines, only the first line identifies that record. Choose **File-level warnings** to check messages without a source line. The lookup counts every occurrence per type, including duplicates, from the local warning downloads. It excludes repeated transaction IDs. An empty match makes no claim about whether a record exists or will be saved. This lookup neither submits the form nor reads the original cells again.

Each warning type has its own CSV download in the preview. It includes all occurrences of that type, even beyond the five example lines. The local file `svdt-preview-<code>.csv` follows the saved warning layout (`issue,source_line`). Numbered warnings appear in source order, including duplicates on one line. File-level warnings come last with a blank line field. The file excludes repeats, other warning types, raw values, messages and identifiers. Preview counts describe this file alone and can differ from the saved receipt.

**Download all warnings and repeats (CSV)** saves `svdt-csv-issues.csv` locally. The file lists every parser warning in parser order, followed by every repeated candidate in processing order. The `issue` column holds the warning code or `repeated_id`. The `source_line` column identifies the physical record start, and `first_id_line` points to the first occurrence for a repeated ID. A grouped candidate uses its first referenced line. File-level warnings and unavailable positions leave the line blank. Multiple issues can share a line. No account names, transaction IDs, raw cells or warning messages are exported.

The browser also compares the SHA-256 checksum of the original bytes with the receipt history loaded on the writable page. Renaming the file keeps the match. Changing a line ending, byte order mark or encoding can change it. The result separates matches for the selected account and detected format from matches under other settings. The link opens current transactions from the newest matching receipt for this account and format. A later correction can leave that selection empty. Expand either group to inspect every matching receipt, five at a time, including earlier uploads with saved rows. Each entry shows the account, time, format, original saved count when recorded, and warning count. Links open that receipt’s warnings or current transactions in a new tab. For a receipt with recorded conflict locations, use **Download ID conflict lines (CSV)** to see the conflicts found on that upload. Only clicking the download link requests the saved file. Browsing these groups stays local and leaves the history filters and download unchanged.

The preview reports incomplete history when an earlier receipt lacks a usable checksum. If the browser cannot compute a checksum or history could not load, file parsing still works. Reload to include uploads made since the page opened. A match does not prove that rows were saved or remain current. A different file can still repeat transactions. **Import** sends the file and parses it again. Only that step checks existing ledger entries and determines how many transactions are saved.

The authenticated imports endpoint returns original byte checksums only with `includeChecksums=true`. These values stay out of the history download, ledger archive and warning files. The public demo does not request them.

### Use a reviewed CSV without a download

On the writable Import page, the bitFlyer, Coinbase Advanced, Kraken, Robinhood Crypto, Bitcoin, Ethereum and Solana previews offer **Use this CSV in the import form** beside the main CSV download. Complete the same checks as for download, including the separate partial-history confirmation where required. The 4 MiB import limit applies. Original JSON pages, wallet addresses and separate review files stay outside the form.

This action replaces the selected CSV, chooses the canonical format, cancels any Gemini preparation and clears the previous check. It keeps the account label and any earlier comparison file. Confirm both before choosing **Check CSV before upload**. Closing the source panel leaves the selected CSV in place. Use **Clear selected CSV** to remove it. A page hide also clears this generated selection. Only submitting the form sends the CSV. If your browser cannot select the generated file, download it and select it manually.

### Compare overlapping CSV exports

On the writable import page, choose the current file, its account and format. Expand **Compare with an earlier CSV or Gemini workbook** and choose an earlier export from the same account. Select **Check CSV before upload**. Each file has a 4 MB limit. The browser uses the same account and format setting for both files. With automatic detection, both files must resolve to the same importer. The earlier file stays on the device and is excluded from the upload form data. Remove it to return to a single-file check.

For Gemini Exchange Transaction History, the earlier file can be an original single-sheet .xlsx workbook. The preview converts it locally using the same rules as the current workbook. Line numbers, exact matches and receipt lookups refer to the prepared CSV. Different workbooks can produce the same CSV, for example if only a balance changed. A conversion failure leaves the current preview available. The earlier workbook and its CSV are excluded from submission.

If the earlier CSV repeats a recognized column name or has a misplaced or unclosed quote, the preview identifies the affected line in that file. When formats differ it names both formats. For an ambiguous header it lists the possible formats, and for an unrecognized header it shows the columns required by the current format. The current file’s check stays visible. Correct or replace the earlier file and run the check again. No column values or parser messages are displayed.

The preview checks both files against the same receipt history loaded on the page. Look under **Earlier CSV · Import history** to see which receipts match the original bytes of the comparison file. If all of its matches use another account or format, check the account before relying on the comparison. An unavailable or incomplete history does not block the comparison. When both files are byte-for-byte identical, even with different filenames, the preview flags this and shows their common receipt history once. The original files and their checksums remain in the browser during the check.

The comparison uses the first accepted transaction for each ID in each file. It counts unchanged IDs, IDs with changed transaction details, and IDs found in only one file. Source line changes alone do not change transaction details. Withdrawal fees with their own IDs count separately. A changed generated ID can appear as two one-sided entries. Review warnings and repeated IDs separately. The comparison is between files only and cannot establish which transactions are currently saved.

**Withdrawal fee changes** compares separate fees for canonical withdrawals with the same supplied ID. A fee can be added, removed or changed even when the withdrawal itself has the same details. The comparison checks the parsed fee amount and asset. A change to the date alone does not change the fee. It excludes repeated IDs, independent transactions using the fee ID, generated parent IDs and ledger restores. Up to five examples show both withdrawal lines. **Download withdrawal fee changes and line numbers** saves all affected pairs in current file order, without IDs or values. The four ID counts remain unchanged. These changes describe only the files.

For IDs in just one export, expand **When do transactions found in only one file occur?** to distinguish transactions inside the other file's observed time range from those before or after it. Each file's range uses the earliest and latest parsed timestamps among the first candidates for each ID, including shared IDs. Times are compared as instants to the millisecond. Both endpoints count as within the range. A file with no accepted candidates has no usable range. This is not proof that either file covers a complete period or that any transaction was omitted. The separate timing CSV includes only the comparison side, source line and relative position (`before`, `within`, `after` or `unknown`). No transaction timestamps are exported.

For ordinary canonical rows, **Same details under different IDs** groups entries that appear on only one side by their parsed transaction details. The check compares whole source rows, including wallets, exact amounts and separate withdrawal fees. It skips ledger restores and any row with an event ID that repeats in its own file or appears in both exports. The page shows up to five groups. **Download matching groups** includes every matching line, its file and whether its ID was supplied or generated. Group numbers follow the current file’s processing order. Multiple entries in either file stay together without guessing which rows correspond. These are review suggestions only. The comparison keeps the original counts and never merges transactions.

If a later candidate for an ID differs from its first candidate in either file, a separate notice flags that ID once. It includes one-sided entries and IDs whose first candidates match across files. **Download comparison conflicts** gives the comparison category, the affected file or files, the first line in each file and the first conflicting repeat in each file. Blanks indicate absent or unavailable positions. Identical repeats alone do not trigger this notice. **Download earlier warnings and repeats** lists all warnings and repeated candidates in the earlier file, including identical repeats. Both downloads omit IDs and transaction values. These checks leave the four first-candidate totals unchanged.

The page shows up to five changed pairs. Under **Changes by field**, open a field to see its first five affected line pairs, including changes beyond the initial examples. Download all pairs for that field to get its fixed label and both source positions in current-file processing order. Each changed ID counts once per affected field, so adding the field counts can exceed the number of changed IDs. Unchanged and one-sided entries stay out of this breakdown. Later repeats are handled separately.

**Download CSV comparison** saves all compared IDs as rows in current-file processing order, followed by earlier-only rows. The columns are `comparison`, `current_line`, `earlier_line` and `changed_fields`. The file contains only fixed labels and line numbers. A grouped transaction uses the first referenced line. A blank position means the transaction is absent from that file or its location is unavailable. The comparison never removes, corrects or submits rows.

### Downloading import history

The upload receipt shows how many source rows the importer parsed and how many ledger transactions it inserted or updated. A conflicting ID can reduce the saved count. A withdrawal with a separate fee can create two transactions from one row. Past imports shows both counts. Receipts from before saved counts were collected show “Not recorded” for ledger writes.

In **Import → Past imports**, filter receipts by account, by the presence of warnings, or by a recorded zero saved transactions. The zero-write filter excludes older receipts whose count is unknown. History shows up to 25 matching receipts per page. Changing or clearing a filter returns to the first page. **Download matching imports (JSON)** saves all matching receipt summaries across pages in the same order. A successful empty history or a filter with no matches produces an empty `imports` array. An unavailable history offers a retry.

**Only imports with recorded ID conflicts** finds both partial and fully blocked imports, even when the parser produced no warnings. Each conflicting occurrence counts once. If both IDs conflict on one withdrawal, the receipt counts two ID conflicts and one skipped withdrawal and fee pair. Corrections that retire an earlier fee are shown separately. The matching file preview shows the same counts. Earlier receipts without conflict information show “Not recorded” and stay out of this filter. Re-importing a file leaves its earlier receipts unchanged.

The upload receipt and Past imports offer a conflict CSV when locations were recorded. GET `/v1/users/{userId}/imports/{importId}/conflicts.csv` returns the complete private report without filters. Missing reports, including older receipts and those without conflicts, return 404. Each row identifies the start line in the submitted CSV (after any mapping), sorted in file order with unknown lines blank and last. For `repeated_id`, `first_id_line` points to the first occurrence even if it was skipped. `other_account` means the ID belonged to a different account at upload time. Only generated withdrawal pairs specify a member (`withdrawal` or `fee`). The file contains no transaction IDs, account names, amounts or raw CSV fields.

Search **Past imports** by part of the filename, import ID or format identifier. Matching ignores surrounding spaces, letter case and differences between full-width and half-width forms. Each field is checked separately as literal text. The search combines with the other filters across all pages and resets to the first page on edit. Expand **Import ID** on a row to check the exact receipt identifier. The search runs on the history in the browser and stays out of URLs. The JSON download includes all matches in their original order. It adds `filters.searchApplied: true` when a nonblank search was used. The search text itself is omitted because it can contain unrelated private material.

After an upload with more than one warning type, the result lists each type and its count. Select one to review its source rows, including matches beyond the initial page. Changing the type starts on the first page of matching rows.

Select a receipt’s warning count to open its saved warnings in a new tab. Both the upload result and saved receipts list warnings by ascending CSV line number, including when an importer checks a transaction in multiple passes. Warnings on the same line keep their original order. File-level warnings follow the numbered rows. Use **Warning type** to filter the whole receipt before paging. The saved-warnings API accepts the same filter as `?code=invalid_timestamp`. A filtered response echoes the code, reports the matching total and preserves source order. If the warning request loses its connection or the service is temporarily unavailable, retrying reopens the same receipt, warning type and page. The history tab retains its page, filters and selected upload while you read the warnings. **Download this warning page (JSON)** saves the displayed rows in source order, including any linked earlier ledger IDs. The file identifies the receipt, account, warning filter, page number, page size and total matching warnings. An empty result exports an empty warnings array.

Choose a numbered line in the upload result, saved warnings or a retained CSV row to open all saved warnings for that line in a new tab. The link uses the receipt for the displayed row. It drops the warning type, page and earlier-entry filters so other messages for that record are visible. File-level warnings have no numbered line. A retained row can have no matching warnings. When reviewing a saved calculation this lookup reads the import receipt separately and leaves the saved evidence unchanged.

Use **CSV line** to find every warning for one physical record start across the receipt. Enter a positive line number of up to nine digits without leading zeroes. For a quoted multiline field, use the line where the record starts. Leave it blank to include file-level warnings. A warning type and a line together must both match. **Clear warning filters** returns to the whole receipt.

The warnings API accepts `?line=42` alone or with a warning code and applies both filters before pagination. It echoes the numeric `line` when filtered. The JSON page download includes the selected line. Page navigation and retries preserve the line. If an older service ignores the line, the page withholds results and downloads until the filters are cleared or confirmed.

The saved **Warning type** menu shows counts for the entire receipt, including types with zero matches. The API returns `countsByCode` alongside the filtered `total`. It counts individual warnings before filtering and paging, including file warnings and multiple warnings on one line. Missing codes count as zero. When an older API omits the breakdown, the menu keeps its original labels. For results spanning multiple pages, enter a page number and select **Go to page** to move within the current type. Applying a different type starts again at page one.

**Download all matching warnings (CSV)** includes every matching warning on the saved receipt, even when you start on a later page. Each row has just the warning code (`issue`) and the physical CSV record start (`source_line`). File-level warnings have a blank line field and follow the numbered warnings. Multiple issues on one line retain their recorded order. An empty selection produces a header only. The download excludes filenames, receipt and ledger identifiers, account names, raw cells and messages. This export uses saved warnings, so preview-only repeats are excluded.

The API serves the same file at `GET /v1/users/{userId}/imports/{importId}/warnings.csv`. Supply optional `code` and `line` filters once each and omit pagination parameters. The response confirms the requested code or `all` in `X-Svdt-Warning-Code`. The selected line or `all` appears in `X-Svdt-Warning-Line`. The web app checks both values before starting a download. A receipt with no selected line also works with earlier services that omit the line header.

The `svdt.import-history.v1` file records the selected filters. Each match includes its import ID, original timestamp, account, filename, importer ID, parser row counts and warning count. The `stats.imported` value counts source rows converted by the parser. When available, `upserted` records the number of transactions inserted or updated at the time of that upload, including zero. When recorded, `writeDetails` includes `conflictCount`, `skippedWithdrawalPairs` and `supersededWithdrawalFees` for that upload. The conflict filter adds `filters.conflictsOnly: true` when selected. The history file contains counts only for these outcomes. It omits the conflicting transaction IDs. The file is generated from the history already loaded in the browser.

## 3. Importer interface

Implemented for CSV in `packages/importers` (v0.1):

```ts
interface CsvImporter {
  id: string;                       // "coinbase.transactions.csv.v2"
  markets: ('us' | 'jp')[];
  format: { status: 'verified' | 'unverified'; sources: string[]; notes?: string };
  requiredColumns: string[];        // header fingerprint used for detection
  parse(table: CsvTable, ctx: { accountId }): { events: LedgerEvent[]; warnings: ImportWarning[]; stats };
}

importCsv(text, { accountId, importerId? })   // detect + parse
decodeText(bytes)                             // UTF-8, falling back to Shift_JIS
matchTransfers(events, { windowHours?, maxFeeRatio? })
```

- One module per source. Parsing is pure; network fetch (API sync, indexers) will be a separate layer so it can be mocked.
- CSV amount cells use a decimal point for fractions. Optional commas separate groups of three digits in the integer part, as in `"1,234.50"`. Quote cells containing commas. A space, nonbreaking space or narrow nonbreaking space may also separate thousands groups in place of commas. A currency symbol may appear before or after the amount. The parser rejects ambiguous forms such as `"0,25"`, `1 2.50` and `1$2.50`.
- API and on-chain importers will emit the same `LedgerEvent`s.
- Automatic detection prefers the matching format with the most required headings. When two or more formats tie for the best match, the API returns HTTP 422 with code `ambiguous_format` and their `matchingImporterIds`. The form lists the choices. Selecting a format allows the user to retry the same file before anything is written to the ledger.
- The browser checks the 4 MiB transaction CSV limit before sending the file. Choosing a file at or below the limit clears the size error. The API and server action also enforce the limit.
- When a user selects a format and the CSV has no matching header, the API and upload form name the selected format and list its required headings. After a failed upload, the form keeps the valid account name and selected format for the retry. The user can edit either before choosing the corrected file. A successful import clears the fields for the next upload. Automatic detection retains the general format-conversion guidance.
- A Coinbase transaction-history CSV must contain each heading used to interpret a transaction at most once. If a heading such as `Quantity Transacted`, `ID` or `Subtotal` repeats after whitespace normalization, the upload reports the header line and the repeated name before saving anything. Extra and unnamed columns remain accepted.
- For Coinbase buys and sells, the reported subtotal takes precedence over the unit price. If the subtotal is blank, the importer multiplies the absolute quantity by a positive unit price. An unreadable or zero reported subtotal, a zero traded quantity, or an unusable fallback price produces a row warning. Signed sale quantities and subtotals are read as magnitudes.
- Coinbase income and crypto movements require a nonzero asset quantity. A zero or signed zero produces a source-line warning even if the row reports a positive fiat subtotal. On Coinbase income, crypto movements and conversions, fiat market value is optional. A reported subtotal takes precedence over the unit price, including when the subtotal is zero. A blank subtotal allows a non-negative unit price, including a stated zero such as `-0.00`. An unreadable supplied subtotal or unusable fallback price produces a source-line warning and excludes the row. For income and crypto movements, a stated subtotal or unit price, including zero, requires a price currency. With a blank price currency the receipt flags the line and preserves any earlier ledger entry. Conversions with a blank price currency and no fee can still record the two assets and quantities from Notes. Two blank valuation fields leave the market value unknown. A fiat quote such as `USD` or `fiat:USD` records the ISO currency code `USD` in the valuation.
- When a Coinbase subtotal, fallback unit price or nonzero fee carries a trailing currency code, it must match the Price Currency used to record that amount. For example, a JPY trade with a subtotal of `100 USD` produces a source-line warning and is excluded. A valid subtotal still takes precedence over an unused unit price.
- Coinbase buys, sells and conversions accept a blank or zero fee. A nonblank fee must parse as an amount, and a nonzero fee needs a price currency. An invalid fee produces an `invalid_number` warning on its source line. Other valid rows in the upload are imported.
- **Warnings** carry a line number and a code: `unknown_type`, `unsupported_type`, `invalid_number`, `invalid_timestamp`, `unrecognized_row`, `assumption`. A row is never dropped without one, except intentional skips (fiat deposits, internal moves), which are counted in `stats.skipped`.
- The web import receipt displays up to 50 warnings per page. Previous and Next cover every warning from that upload, including multiple warnings on the same source line. On a receipt with both linked and unlinked warnings, a checkbox shows only warnings with earlier ledger entries. Its count is the number of matching warnings. Changing the filter returns to the first page and preserves source order.
- A Coinbase conversion note must describe a single trade in the form `Converted X A to Y B`. A note with additional terms, including a received amount split by a space, produces a source-line warning and no trade. Each quantity must be positive. Use a decimal point for fractions and optional three-digit comma groups for thousands. An invalid amount produces a source-line warning and the row is excluded.

From an upload result, the link labeled with the first visible source line (or a file-level warning) opens the saved receipt at the first warning on the displayed page. It preserves the selected warning type when supported. If the upload is showing only warnings with earlier entries, the saved receipt also includes unlinked warnings and highlights the corresponding row. Each upload receipt links to the current transactions for its source account. Opening an earlier entry from a warning keeps that account selected when returning to the list or downloading matching transactions. When a Coinbase conversion note has an unreadable trade or an invalid quantity, its warning links to any earlier entry imported from that same row. The transaction detail and saved report figure also flag the affected original Coinbase row so the reviewer can compare both assets and quantities with the exchange record. New Coinbase and bitFlyer receipts record possible earlier event IDs by CSV line at upload time. Older receipts recover those IDs from the retained CSV. On each read, saved warnings link only to current entries that match the account, original file and physical line. The stored warning text and line stay available.

Transactions, import history and correction history display timestamps in the reporting time zone. US workspaces use the time zone selected in Settings, defaulting to New York. Japanese workspaces use Tokyo.

The Transactions page can filter normalized events by the exact source account and event type. Its **Trade** filter includes buys, sales and swaps. The API accepts the same filters on `GET /v1/users/{userId}/events` as `account` and `kind`. Both filters apply before pagination. Repeat them when requesting the next cursor.

### 3.1 Format verification policy
- `unverified` importers are built from public descriptions and synthetic fixtures. They must not be offered to users as "supported" until tested against anonymized real exports, which are then committed as fixtures.
- `verified` importers carry real-export fixtures. Any format change found in the wild becomes a new importer version (e.g. `…csv.v3`); old versions stay so older files still import.

#### Check a redacted exchange fixture

Keep both files outside the checkout. Make a separate copy with fictitious identifiers, notes, addresses, dates and amounts. Include the preamble in your review. Replace repeated IDs consistently and keep linked rows together. Keep the original unchanged.

```sh
pnpm --filter @svdt/api --silent check-fixture /private/original.csv /private/candidate.csv
```

The offline check accepts two regular files up to 4 MiB each. It runs automatic CSV detection for Coinbase transactions, Kraken ledgers, bitFlyer trade history, the Japanese industry format used by Coincheck, Gemini Exchange Transaction History saved as CSV, Binance.US tax report CSV, Crypto.com App Token Wallet, GMO Coin 明細, bitbank brokerage and executions, BitTrade brokerage and exchange, and SBI VC Trade execution reports. For SBI, use the execution CSV alone. Check the CASHFLOW file separately. Use CSV on both sides for Gemini. A workbook needs a separate privacy review. It reads no database and prints one JSON result. The result excludes paths, raw cells, warning text and transaction IDs.

- Exit 0 means `structure_match`. The result gives the importer ID and counts of data rows, events and warnings. `privacyReviewed` is always false.
- Exit 1 means `different`. The reason names the first mismatch. Check detected importer and encoding, header fields, physical record starts, column counts and populated positions. Check warning codes and lines, staking pair diagnostics, event kinds, income categories, source rows, fee and valuation presence, repeated event IDs and asset relationships. Keep the ordering and ties of parsed instants at millisecond precision. Import totals must agree.
- Exit 2 means `invalid`. Check arguments, file access, size, encoding and CSV syntax. Both files must produce events. At least one trimmed data cell must change. Changing only a preamble or line endings is insufficient.

To locate a mismatch on your machine, add `--locate` before both paths.

```sh
pnpm --filter @svdt/api --silent check-fixture --locate /private/original.csv /private/candidate.csv
```

When a difference can be located, the JSON adds an `at` object with one-based positions. For example, `{"status":"different","reason":"layout","at":{"record":4,"originalLine":5,"candidateLine":5,"column":2}}` points to the second field of the fourth CSV record. Quoted newlines can make a record span several physical lines.

- For a header mismatch, compare the indicated column on the two header lines. For different record totals, compare the two counts. The totals alone cannot identify a missing record.
- For `identifiers`, check the indicated column and both record lines. Within each column, replace each distinct value consistently and keep distinct originals separate. The comparison uses exact trimmed text, including long IDs and rows with warnings. Splitting two fills of one order flags the second fill. Keep the original cell layout.

  | CSV | Identifier columns checked when present |
  | --- | --- |
  | Coinbase | ID |
  | Kraken | txid, refid and the effective group described below |
  | Japanese industry standard | 注文ID, 取引ID, 登録番号 |
  | bitFlyer | 注文ID, 取引ID including spaced headings |
  | Gemini | Trade ID, Order ID, Tx Hash |
  | Binance.US | User ID, Order ID, Transaction ID including `_Id` and `_ID`. Blank identifiers and the case-insensitive `NULL` marker represent missing values. |
  | Crypto.com | Transaction Hash |
  | GMO Coin | 注文ID, 約定ID, 建玉ID, トランザクションID |
  | bitbank and BitTrade | Order IDs in both reports, plus 取引id in bitbank executions |
  | SBI VC Trade | 取引番号 |

- Kraken groups rows by refid, falling back to txid and then a generated line key. If a row with a blank refid uses the same txid as another row’s refid, replace both with the same value. The check points to the first row where grouping changes, using the physical CSV line. If both cells are empty, it points to refid. Leave the missing values empty.
- Keep the same ID format. For example, masking a numeric GMO Coin fill with letters can make the importer identify the event by its row instead. This gives an `events` difference. A `warnings` difference can also mean that a rejected row lost its reference to a possible earlier entry. This compares lookup keys locally without checking any account.
- For warnings, staking pairs, unmatched staking entries and events, the position is in the importer output. Line numbers refer to the input files. A grouped event can have several lines. A staking pair lists the spot line first. A missing entry or file-level warning has no corresponding line.
- For chronology, compare `event` with `relatedEvent` in both files. Their order or tie changed. The two line lists apply to both files because the source references already matched.

File-wide differences such as encoding have no position. The default report, exit codes and checks are unchanged. Keep diagnostics local because positions can reveal the shape of a private export.

#### Check for values left in a candidate copy

```sh
pnpm --filter @svdt/api --silent check-fixture --check-redaction --locate /private/original.csv /private/candidate.csv
```

The optional `--check-redaction` runs only after a structural match. It collects nonempty cells from the original preamble and from these original columns, including rows that produced warnings.

- English headings include `ID`, `txid`, `refid`, `Notes`, `Address`, `Memo`, `Email`, `Account ID`, `Order ID` and `Transaction ID`.
- Gemini checks also include Trade ID, Tx Hash and API Session. Binance.US adds User ID, Payment Method, Withdrawal Method and Additional Note. For both, order IDs remain in scope. The Binance.US `NULL` marker in ID fields contributes no original value.
- The scan includes all identifier columns listed above, Crypto.com Transaction Description and GMO Coin 送付先/送付元. Review generic descriptions that match across files alongside the other flagged cells.
- Japanese headings include `注文 ID`, `取引 ID`, `備考`, `送付元アドレス`, `送付先アドレス`, `登録番号` and `社名`.

The check looks for those **whole values** in every non-header cell of the candidate, including its preamble and columns the importer ignores. It normalizes Unicode with NFKC, lowercases text, trims it and collapses whitespace. When matching headings it also ignores spaces, underscores and hyphens.

- Exit 3 means `review_required`. Inspect the copy locally. With `--locate`, `at` gives the first matching candidate cell and its first occurrence among checked original cells. Line numbers point to the start of the record. A shared value such as standard wording may be harmless.
- `checkedCells` counts original cells, including repeated values. `retainedCells` counts each matching candidate cell once. Zero checked cells means the scan had no values to compare. With no hits, exit 0 still means only `structure_match`.
- Exit 1 or 2 means the structural check did not pass and the scan did not run. Put all flags before the paths. Prefix a filename beginning with `--` with `./`.

To inspect several matches in one pass, start with the first match on your machine.

```sh
pnpm --filter @svdt/api --silent check-fixture --check-redaction --list-retained=1 /private/original.csv /private/candidate.csv
```

On exit 3, `retainedLocations` lists up to 20 pairs of original and candidate coordinates, in candidate record and column order. Each pair points back to the first checked occurrence in the original. No values or paths appear. Repeat with `--list-retained=21` if `nextRetained` is 21. Stop when it is null. Keep both files and column choices unchanged between pages. Restart at 1 after editing either file.

The start is a one-based match number. Use one positive decimal integer with no leading zeros and include `--check-redaction`. A start past the last match returns exit 2. When there are no matches, start 1 gives the usual exit 0 receipt. Total counts cover both complete files. Adding `--locate` still points `at` to the first match overall. A structural difference takes precedence over scanning.

To include custom source fields, count from 1 at the left of the original CSV header. Count CSV fields, including empty fields. A comma inside quotes stays in the same field. For example, if columns 8 and 9 contain a customer name and desk identifier, run

```sh
pnpm --filter @svdt/api --silent check-fixture --check-redaction --review-columns=8,9 --locate /private/original.csv /private/candidate.csv
```

This adds those positions to the standard checks. A standard field selected again still counts once. The scan continues to check every candidate column for matches. Use a single comma-separated list of distinct positive decimal positions with no spaces or leading zeros. Missing `--check-redaction`, an empty list, repeated positions or a position outside the original header returns exit 2. Keep names and cell values out of command arguments.

**Always review the entire file privately.** The scan can miss part of a note, an ID embedded in longer text, unselected custom fields, dates and amounts. It never marks privacy as reviewed. It writes no files.

**A match cannot establish anonymity or numerical correctness.** A single changed cell can leave private data elsewhere. Review every field locally, including free text and unused columns. Check the intended normalized values independently and add an expected-output test for the reviewed fixture. Never commit the original. This command does not create files or change importer verification status.

### 3.2 Transfer matching
- Runs after all of a user's sources are imported.
- A withdrawal from account A matches a deposit into account B when all of these hold:
  - same asset;
  - the deposit's timestamp is between 30 min before and 72 h after the withdrawal's (exchanges stamp at different moments, so a deposit can appear slightly "early");
  - the deposit is ≤ the withdrawal, with a shortfall of at most 2% (the network fee).
- Withdrawals are processed in time order, and each takes the deposit closest in time by absolute gap. For equal gaps, the smallest quantity shortfall wins. If that also ties, the lexicographically smallest deposit ID wins, including when one deposit precedes the withdrawal and the other follows it.
- Timestamps are parsed once; deposits are indexed per asset and sorted, so each withdrawal only scans its own window.
- The pair becomes one `transfer`, with the shortfall as its fee.
- When either side falls in the selected tax year in the report’s time zone, the report records both source accounts, timestamps, exact quantities, the asset and the inferred fee. It links the original transactions. The accountant package labels each pair in `transfer-matches.csv` as `recorded`, `outside_report_year` or `unrecorded` (older saved matches). The last two retain the source IDs and leave the evidence columns blank.
- A deposit with an imported cost basis or original acquisition date stays a separate transaction. A date alone preserves the lot’s acquisition date and leaves its missing basis visible in the fix queue. The withdrawal can still match another eligible deposit.
- For ledger calculations and proposed sales, an active deposit basis correction or a withdrawal classified as spent keeps that source separate. The matcher can still use another eligible row. An own-wallet confirmation allows a match. The engine resolves the latest valid choice for the reporting currency before matching. A revoked decision no longer blocks a match.
- A new correction targeting a derived transfer must name the pair selected in the current ledger. When the pair differs by currency, supply `action.currency` for the report where it appears. A new untagged transfer correction requires the pair in both USD and JPY. If a later import changes the match, submitting the old pair returns HTTP 422 (`unknown_event`) and leaves correction history intact. The web form explains the failed save and links to the current Fix queue. An undo can still refer to the old pair while its source rows exist.
- Unmatched rows stay external and appear in the engine's fix queue.

#### Preview two exports locally

On the writable Import page, choose two distinct accounts and one CSV per account (up to 4 MiB each). The browser worker uses the selected or detected importer for each file and the same transfer matcher as the ledger. Only external withdrawals and deposits participate. Existing ledger records, saved corrections and explicit transfers do not participate, so the final matches can differ.

The preview rejects identical text after normalizing line endings and trailing whitespace, mismatched account IDs, conflicting repeats and transaction IDs shared between files. Within a file it counts identical ID repeats once. Check skipped rows and warnings with the single-file preview before importing.

The screen shows up to five examples per category. The optional CSV lists all possible pairs, unmatched withdrawals, unmatched deposits and excluded deposits. It contains only file letters, first source line numbers (blank if unavailable), status, flags for a shortfall or earlier deposit and an `unmatched_reason` code. Neither file is submitted. Editing a field cancels the check and clears the previous result. Closing the panel clears both files.

For each unmatched line, the checker explains the closest stage reached across all same-asset movements in the other account. It considers rows already used in a possible pair. These checks never reassign a pair. The reason stays blank for matched pairs and deposits kept separate.

| Code               | What to check                                                                 |
| ------------------ | ----------------------------------------------------------------------------- |
| `no_counterpart`   | Check whether the other export covers the opposite movement of this asset.     |
| `protected_only`   | All deposits for this asset in the other account have acquisition details.     |
| `outside_window`   | Check dates and time zones. No eligible counterpart is in the time window.     |
| `received_more`    | Every comparison in the time window has a larger deposit than withdrawal.      |
| `received_less`    | Every comparison in the time window has a shortfall over 2%.                   |
| `quantity_range`   | Both quantity problems occur. Check the units and fees.                         |
| `paired_elsewhere` | All eligible counterparts were used by other pairs. Review the possible pairs. |

For `paired_elsewhere` lines, expand **Which pair used the other transaction?** to see how many eligible counterparts each unmatched line had and the pair that used the earliest one. Tied times use ascending transaction ID. This example helps locate the relevant records in both files. The original matching order and results stay unchanged.

**Download competing lines (CSV)** includes every such line, with its movement type, file letter, first source line, eligible count and the two file letters and source lines for the example pair. A missing source line stays blank. The separate download omits names, account IDs, transaction IDs, timestamps, assets and amounts.

## 4. On-chain decoding

- Use an indexer provider abstraction (e.g. a commercial indexer for EVM and Solana) behind an interface. This avoids lock-in and lets providers be swapped per chain.
- Decode known protocols (DEX swaps, LP, staking, bridges) via a **protocol registry**:
  - versioned data that maps contract addresses and event signatures to classification hints;
  - unknown contract interactions fall back to a generic decoding of balance deltas, with `unknown` classification and an issue.
- **Spam detection:**
  - a token allow/deny list;
  - heuristics: unsolicited transfer, no liquidity, airdrop to many addresses;
  - spam is auto-classified `spam`, excluded from reports and pricing, and visible and reversible.

## 5. Asset identity

- Canonical `AssetId`:
  - on-chain assets: `chain:contract`;
  - exchange-native listings: `exchange:symbol`, mapped to a canonical asset where known.
- An asset map service resolves symbols such as `ETH`, `WETH`, and `ETH.ARB` to the
  canonical asset, keeping the relationships needed for wrap/bridge rules.

## 6. Sync scheduling
- B2C: on connect, then daily; manual refresh available.
- B2B: partner push, or scheduled pull per partner contract.
- Jobs run on a Postgres-backed queue initially. See [ADR-0010](../adr/0010-postgres-primary-store.md).

## 7. MVP source list

Launch markets: US and Japan ([ADR-0013](../adr/0013-launch-jurisdiction.md), [ADR-0015](../adr/0015-japan-second-jurisdiction.md)).

| Source | Market | Mechanism | Status |
|---|---|---|---|
| svdt canonical CSV | all | CSV | ✅ verified (our own format) |
| Coinbase | US | CSV (transaction history) | 🟡 implemented, unverified |
| Coinbase Advanced | US | [Saved spot fills](#saved-coinbase-advanced-fills) to canonical CSV | 🟡 experimental, unverified |
| Kraken | US | CSV (ledgers) | 🟡 implemented, unverified |
| Kraken Spot REST | US | [Saved ledger replies](#saved-kraken-ledger-pages) to Kraken CSV | 🟡 experimental, synthetic checks only |
| Coincheck (業界標準フォーマット) | JP | CSV | 🟡 implemented, unverified |
| bitFlyer | JP | CSV (取引履歴) | 🟡 implemented, unverified |
| bitFlyer Lightning | JP | [Saved JPY spot executions](#saved-bitflyer-spot-executions) to canonical CSV | 🟡 experimental, synthetic checks only |
| Coincheck lending-account staking reward history | JP | [Manually map reward columns](#coincheck-lending-account-staking-rewards) | 🟡 experimental, native format unverified |
| Crypto.com App Token Wallet | US | CSV | 🟡 implemented, unverified |
| Binance.US | US | Tax report CSV, selected trades, transfers and staking rewards | 🟡 experimental, unverified |
| Gemini | US | Exchange Transaction History sheet saved as CSV | 🟡 experimental, unverified |
| Robinhood Crypto | US | [Saved order pages](#saved-robinhood-crypto-orders) to canonical CSV | 🟡 experimental, unverified. Native CSV and connected sync pending |
| GMO Coin 明細 CSV | JP | JPY spot exchange and dealer trades | 🟡 implemented, unverified |
| bitbank brokerage (販売所 売買履歴) | JP | CSV | 🟡 implemented, unverified |
| bitbank exchange (取引所 約定履歴) | JP | 14-column CSV, JPY spot executions | 🟡 implemented, unverified |
| SBI VC Trade | JP | [Pair check and spot execution import](#check-sbi-vc-trade-files) | 🟡 experimental, unverified |
| BitTrade | JP | [Brokerage and exchange execution CSVs](#bittrade-spot-executions), JPY spot | 🟡 experimental, unverified |
| Exchange API sync (Coinbase, Kraken, bitFlyer) | US/JP | Read-only API keys (ADR-0014) | ⏳ |
| BTC mainnet wallet | all | Saved Esplora pages or opt-in Blockstream lookup to canonical CSV | 🟡 experimental, unverified |
| Ethereum mainnet | all | Saved Etherscan V2 normal transactions to canonical CSV | 🟡 experimental, unverified |
| Solana mainnet | all | Saved raw `getTransaction` replies or opt-in public RPC lookup for legacy and v0 SOL transfers | 🟡 experimental, unverified |
| BTC, EVM (Ethereum, Base, Arbitrum, Optimism, Polygon), Solana | all | Address import via indexer | ⏳ |

For canonical and exchange CSVs, a populated field beyond the final heading prevents that row from entering the ledger. The receipt identifies the source line. Quote a quantity such as `"1,234"` to keep it in one field. Empty trailing fields are accepted. For Coinbase, bitFlyer and Japanese industry-standard rows rejected for extra values, re-uploading the identical file to the same account can link the warning to surviving entries recorded by an earlier importer. The source line and event ID must match, including the occurrence for row-based IDs. Review separate Japanese fee entries as well as the transaction. No earlier event is corrected automatically. For a Kraken trade, an invalid leg or fee-credit row with the same reference withholds the whole trade. Independent deposits and withdrawals are checked individually.

Coinbase buys, sells, sends, withdrawals, receives, deposits and income rows require an `Asset` value. If it is blank, the importer reports the source line and omits that row. A trailing code on `Quantity Transacted` must match that asset, including recognized aliases such as XBT for BTC. Coinbase amount cells also accept short, long and alphanumeric tickers such as `OP`, `RENDER`, `ETH2` and `1INCH`. This applies to quantities, subtotals, fallback unit prices and fees. For example, `0.5 ETH2` matches an ETH asset, and `1 234e2 OP` denotes 123400 OP. A mismatch flags the source line and excludes the transaction. Conversions identify both assets in the `Notes` field. When a conversion uses the reported quantity and a fiat unit price to calculate its value, a stated quantity code must match a traded asset in `Notes` and the `Asset` column if supplied.

### BitTrade spot executions

Use one original **販売所の約定明細書** (brokerage) or **取引所の約定明細書** (exchange) from [BitTrade](https://support.bittrade.co.jp/hc/ja/articles/360025740933). The two importers require [different column sets](https://support.cryptolinc.com/hc/ja/articles/8403347379599). An exchange file also contains the brokerage headings. A manual selection cannot discard its fee and order status fields. Extra, missing or repeated headings require review. Other reports, including periodic purchases and asset movements, are outside this format.

Check the unverified preview against the original. Each accepted row assumes a single spot execution with the reported crypto quantity and gross yen total. The [column descriptions](https://cryptolinc.com/blog/bittrade-pl-calculation) inform the currency and fee checks. The pair and both currency fields must agree. Quantity times unit price must equal the total exactly. Review rounded totals manually. Timestamps without offsets use Japan time. Confirm this in the source. A brokerage row assumes no separate fee. Exchange rows require a numeric fee, including an explicit zero when free. A positive fee needs its own currency from the pair. Rebates, partial fills and ambiguous orders require manual review.

Use a consistent account for overlapping files. Brokerage and exchange IDs stay separate. Verify that one order ID denotes one execution across statements. Within one file, all rows sharing an order ID are withheld, including identical rows. An order ID alone cannot distinguish repeated downloads from separate fills. Correct the source or use canonical rows with distinct verified execution IDs for split fills. Inspect previous entries before submitting corrections. Tests use synthetic data. Anonymized exports are still needed to verify both layouts, time zone, order labels and fee conventions.

### Coincheck lending account staking rewards

Use **Map Coincheck lending account staking rewards** in Import for the separate reward history described in [Coincheck’s download instructions](https://faq.coincheck.com/answer/6875ea449cb3d9ba8e3572c6/). Trading account rewards belong in the industry-standard import. Keep loan principal, lending fees and transfers out of this mapping. The tool cannot verify the source or decide which rows qualify.

Map the receipt timestamp, token ticker and positive decimal quantity. Map a consistent transaction ID when available. Explicitly omit other columns. Choose how to handle times without a zone, or require offsets on every row. The tool preserves explicit offsets. Confirm the full file contains only staking rewards. Changing any choice resets confirmation. Column suggestions and saved mappings are unavailable for this mode.

The local check creates one canonical income event with subtype `staking` per row and a source line guide. Check the original against the result. Use a distinct account for the lending history. You can download the CSV or place it in the import form for preview. Neither action uploads it. Check for overlap before submitting, especially when IDs are generated. This workflow uses synthetic tests. Automated detection still requires an anonymized export with verified headings, units and timestamp conventions.

### Check SBI VC Trade files

Use **Check SBI VC Trade files** in Import. Extract the two CSVs from the same report before selecting them together. [SBI’s export guide](https://www.sbivc.co.jp/columns/content/n7rgh0osqvel) identifies `TRADE_RECORD_LIST` for executions and `CASHFLOW` for cash flows. See also the [SBI report FAQ](https://www.sbivc.co.jp/faqs/content/apvc2fpgs6). This experimental check recognizes the base names with an optional underscore suffix. File names cannot establish ownership, date coverage or origin.

Both files stay in a browser worker. Each must fit within 4 MiB, decode as UTF-8 or Shift_JIS and contain 2–64 distinct nonempty column headings followed by consistent comma-separated records. The tool reports the first malformed record by source line, identifies identical bytes and flags a header without data. The initial check reports counts, encoding and file roles. It also identifies a matching execution layout without returning file names, column values or account details.

When both files have data and you know they share a reference, choose its column in each CSV by number, starting at 1. **Compare locally** counts distinct values in common. A repeated value counts once even if it occurs on several rows. Whitespace-only cells count as blank. Other values match exactly, preserving case, spaces and leading zeros. For up to five shared values in trade file order, use the first physical line and row count on each side to check the originals. Only counts and positions leave the worker. **Download all shared references by line (CSV)** saves `svdt-sbi-shared-lines.csv` when at least one value matches. It includes every distinct match in trade file order, even beyond the first five. Each file contributes the selected column number, first physical line and number of matching rows. The reference values, file names and amounts are omitted. Changing either column clears the download until the next comparison. A shared reference can associate multiple cash flows with one execution. It does not establish duplicate transactions.

If the trade file contains data and matches one of the two known layouts, choose **Use this CSV in the import form**. This places the original execution bytes in the form under the generic name `TRADE_RECORD_LIST.csv` with the SBI importer selected. No upload occurs until you submit. Check the account and run **Check CSV before upload**. You can also select the execution CSV directly. The pair check never sends the cash-flow file to the importer. [Execution and cash-flow records can overlap](https://support.cryptact.com/hc/ja/articles/24392589557145). Review other movements separately.

The experimental importer recognizes [the 14-column execution report](https://support.cryptolinc.com/hc/ja/articles/8029872430479) and [the layout with a funding-rate column](https://grid.cryptact.com/exchanges/sbivc). It requires exactly one of レバレッジ手数料 and ファンディングレート（円）. Both layouts use the same transaction number for an overlapping execution. Keep the account consistent. Repeated transaction numbers within a file are withheld for review.

Only explicit spot buys and sells with a crypto/JPY pair are supported. Verify the local Japan time assumption for timestamps without offsets. Compare quantity times rate with the actual gross yen amount. The trading fee must be zero or a positive amount explicitly marked as yen. Check unlabeled nonzero fees, rebates, leverage, position amounts and foreign exchange manually. Do not change labels to force a match. Inspect line warnings before submitting. The examples are synthetic. Anonymized real exports are needed to verify labels, units, rounding, dates and identifier stability.

### Compare saved exchange pages

The Robinhood Crypto, bitFlyer, Kraken ledger and Coinbase Advanced previews offer **Source page and CSV checksums**. After review, choose **Download checksums (JSON)**. Keep this file private with the original replies. Version 1 records the exchange format, each page position, byte counts and SHA-256 digests of the original page bytes and the generated CSV. It excludes names, IDs, balances, cursors and any optional Coinbase comparison history. It cannot recover missing files or establish who supplied them. The original replies stay on your device.

To repeat a check, preview the replies in the original order and choose **Compare a previous checksum file locally**. Use the unedited JSON download. The first differing page can reflect a missing or reordered file, changed whitespace or a different byte order mark. Open **Review all page differences** for the saved and current page counts, every match in a different position, and unmatched pages on each side. Positions start at one in selection order. An identical page at the same position takes priority. The comparison then pairs remaining identical copies once each in order. An unmatched page can be an edited file or an extra copy. The comparison cannot tell why the files changed.

Use **Compare a saved CSV with this preview locally** to check a file on disk against the CSV produced by the current preview. Renaming a file does not change the result. A different byte count, byte order mark, line ending or value can produce a mismatch. **Clear CSV comparison** removes the selection and returns focus to the file picker. This read-only comparison runs separately from the saved JSON report and leaves review and upload controls unchanged.

The CSV result is independent. Different inputs can produce identical CSVs, and a changed converter can produce different CSV bytes from the same pages. This comparison neither submits a file nor replaces the import checks. If browser hashing is unavailable the ordinary preview remains available.

In **Past imports → Find imports by CSV checksum**, select a saved Robinhood Crypto, bitFlyer, Kraken or Coinbase Advanced checksum download. You can find receipts without the original pages or CSV. The browser checks the generated CSV’s SHA-256 against uploads across all accounts, regardless of filename or selected importer. Other filters narrow those results. Receipts without a checksum are counted separately across all accounts and cannot match. A match says nothing about the current ledger, the source pages or whether all rows were saved. Check the account, saved counts, warnings and conflicts on each receipt.

An unreadable report hides the results and disables the receipt download until you choose another report or clear the lookup. **Clear checksum lookup** retains the other filters. The history JSON adds only `filters.csvChecksumApplied: true` for this filter. Neither the report nor its digests go into the history download or URL. The read-only demo omits this lookup.

### Saved bitFlyer spot executions

Choose **Preview bitFlyer spot executions (experimental)**. Select 1–100 original UTF-8 JSON arrays from [private executions](https://lightning.bitflyer.com/docs) (`GET /v1/me/getexecutions`), up to 4 MiB combined. Use one account, one spot market and one time zone. Keep the original requests separate. Never include signatures, credentials or headers. This local worker makes no live calls.

Select BTC, ETH, XRP, XLM or MONA against JPY and the verified execution time zone, UTC or JST. Neither selection has a default. The reply alone cannot establish the product or account. An explicit timestamp offset must agree with the selected zone. A duplicate execution ID, unsupported field, missing order reference, invalid time or unsupported numeric value stops the conversion. Separate fills of one order retain distinct IDs.

The preview multiplies price and size without rounding and flags fractional yen. Only use it if each amount matches the settlement and each nonzero commission is a positive charge in the base asset. [Fee units vary by market](https://bitflyer.com/ja-jp/s/commission). Rebates, derivatives and other fee conventions are unsupported. Verify every source position, fee and gross amount before enabling the download or moving the CSV into the normal form. Do not also import overlapping trade-history CSVs. The formats use different identifiers.

In **Check each execution and its source**, combine source page, trade side, whole or fractional yen and zero or nonzero fees. The list keeps the original CSV line and the input page and row of each match. Each filter change restarts the list at the first match. **Reset execution filters** restores the full list. Totals, checksums, CSV download and handoff to the import form always include every execution, even if the visible list is empty.

The generated canonical CSV includes the pair and execution ID, excludes order references and retains fractional seconds. Ledger timestamps use milliseconds. The optional checksum file identifies the source format and exact input and generated CSV bytes. Confirming a preview neither uploads it nor proves that the pages are complete.

### Saved Kraken ledger pages

On the writable Import page, choose **Preview Kraken ledger pages (experimental)**. Select 1–100 original UTF-8 [Get Ledgers Info replies](https://docs.kraken.com/api-reference/account-data/get-ledgers-info) from one account and query, newest page first, up to 4 MiB combined. Keep the originals private. Do not include requests, keys, signatures, permission replies or headers. A local worker reads the files. No credentials, live sync or scheduled calls are involved.

For cursor pagination, supply each successive reply through the one without a next cursor. A single full page with a null count and no continuation is ambiguous and is withheld. For offset pagination, use pages of 50 plus a final shorter page, even if empty. A full page’s count is not a reliable total. The short page’s count must reconcile to the selected entries. A provider error, out-of-order page range, repeated ID, repeated cursor, duplicate JSON field or malformed currency entry prevents export. The replies alone cannot prove account ownership, filter consistency or an unbroken sequence.

The worker joins entries across pages before applying the existing Kraken ledger importer. It shows event, skip and warning counts plus source positions. Check the account, sequence, skipped rows and warnings before enabling the CSV actions. The CSV preserves ledger and reference IDs and UTC timestamps with up to six fractional digits. Balances and cursors stay out of it. The importer uses millisecond precision. **Use this CSV in the import form** selects the Kraken importer without submitting. Use the normal preview to inspect warnings and compare earlier exports before submitting. Do not combine overlapping exports under different account aliases.

### Saved Coinbase Advanced fills

Choose **Preview Coinbase Advanced fills (experimental)** on the writable Import page. Select 1–100 original UTF-8 [List Fills responses](https://docs.cdp.coinbase.com/api-reference/advanced-trade-api/rest-api/orders/list-fills) from one user and retail portfolio, totaling at most 4 MiB. Keep the originals. This local preview never requests a credential, calls Coinbase or follows a cursor. Only the converted CSV can be submitted through the normal form. Connected sync remains pending.

- Review the file counts and continuation markers. A page without a cursor cannot establish that you selected the full period. A response requiring additional proof, an invalid page or an unsupported fill blocks the batch.
- The experimental layout requires a fill, order, trade, user and portfolio ID, a UTC trade time, an explicit BUY or SELL side, a crypto-USD spot pair and a base quantity (`size_in_quote: false`). Quantities and prices are positive decimal strings. Gross USD is quantity times price. Compare it with your own records. Quote-sized trades, futures legs, unknown fields, rebates, an inconsistent fee breakdown and nonzero fee components need separate review.
- The preview lists totals by asset and side. Expand **Review fills** for the price, quantity, gross amount and commission at each original position. Each file and fill number starts at 1. One order can have several fills. A repeated entry with the same order, trade and normalized execution counts once. Conflicting entries and multiple entry IDs for the same order and trade block the export and show both positions.
- Optionally compare one Coinbase transaction history CSV from the same account locally (UTF-8, up to 4 MiB, 100 header columns and 100,000 records including the preamble). The preview groups unique fills and history rows by UTC second, normalized asset and side. Only readable USD buys and sells with explicit nonzero subtotals and quantities are compared. History rows are counted separately even when repeated. Amounts can have up to 40 digits on each side of the decimal. Other history rows are counted as omitted. An invalid file or no comparable rows blocks the comparison. Remove the CSV to continue without it.
- Expand **Why rows were left out** to see the count and first physical line for each reason. The download lists one line number and one fixed reason code per omission in file order, including when no trades qualify. Check the original row for other issues as well. The report contains no input cells. A blank fee is treated as unknown and stays in the comparison. A malformed fee excludes that row.
- Check each candidate against the originals. The positions report lists each group's fill file and row numbers and physical history line numbers, starting at 1. The first occurrence represents a repeated fill. `equal` means quantity, gross USD and reported fees or spread match in aggregate. `fees` means only fees differ or are missing. `amounts` means quantity or gross differs. Unrelated trades can share a second, and shifted times or omitted rows can hide duplicates. Confirm the comparison separately. No candidate is removed.
- Check for overlap with earlier Coinbase transaction-history CSVs. The two formats have different identifiers and can represent the same trades. Confirm coverage, totals and overlap before proceeding. For any positive commission, first verify against your records that every such charge was separate and denominated in USD. If you cannot confirm this, keep the batch out of the ledger.
- The CSV records each fill separately, ordered by UTC time and entry ID, with any confirmed commission as a USD fee. It retains the entry ID and up to nine fractional digits of the original time. The ledger stores milliseconds. Use the same account label for future imports of the same portfolio. User IDs, portfolio IDs, order IDs, trade IDs and cursors are excluded from the CSV. Both download and form selection require the same checks. Choosing another batch resets the acknowledgements.

Synthetic fixtures only. Anonymized real responses and comparisons against account statements are still needed.

### Saved Robinhood Crypto orders

To compare a repeat conversion, keep the [source page and CSV checksums](#compare-saved-exchange-pages) with the original order files. The report includes every selected page in selection order, even when overlapping orders contribute no additional trades. Compare the full CSV independently of the visible execution search. Check the selected pages, amounts and quantities before downloading either file. **Past imports** can find matching CSV receipts using the saved report alone, including receipts for renamed files.

Use **Preview Robinhood Crypto orders (experimental)** on Import for saved JSON responses from [Get Crypto Orders](https://docs.robinhood.com/crypto/trading/). The [US brokerage activity CSV](https://robinhood.com/us/en/support/articles/finding-your-reports-and-statements/) excludes crypto. Do not select credentials, statements or trade confirmations. This adapter has only been tested with synthetic records. It does not connect to an account.

- Select up to 100 UTF-8 response pages (4 MiB combined) from the same account. Each page needs `results`, `previous` and `next`. Include the entire period yourself. The browser never follows pagination links or verifies completeness.
- The reader checks final USD orders. It reconciles the filled quantity against individual executions. Each execution becomes a trade at its own UTC time and quantity multiplied by its effective price. Decimal numbers require browser access to their original JSON tokens. Transfers, rewards and non-USD pairs are outside this format. No estimated price or order average substitutes for a fill.
- A canceled order retains its executed portion. Unfilled cancellations and failures are counted and excluded. Open or pending orders, failed orders with fills, unknown order or execution fields, positive fees or withholding, mismatched totals and conflicting order copies block the whole batch. Review those records separately. Never drop charges to make a file pass.
- If valid execution quantities do not add up to the reported filled quantity, the error shows the number of executions checked and whether their sum falls below or exceeds the reported total. An empty execution list counts as zero for a canceled or failed order. Invalid decimal fields do not produce a comparison. The diagnostic excludes the amounts and IDs. Check the original order records before trying again.
- Repeated copies of the same order count once. Within an order the reader sorts executions by instant, then by normalized decimal price and quantity text to assign reproducible sequence numbers. Identical executions within one order remain separate. The CSV preserves nine fractional digits in UTC. The ledger uses milliseconds.
- Open **Review selected files** to see which pages added executions, which were empty and which repeated earlier orders. File numbers follow the selected list. Order numbers follow each page’s original array, starting at 1. Expand a repeat count to find both copies. If two copies disagree, the preview stops and identifies both positions. It names differences in asset, side, status and execution count. For the first mismatch in sorted execution order it lists the differing time, effective price or quantity and points to the original array positions. An absent entry is marked explicitly. Ordered comparisons identify where to start checking, without assuming which copy is correct. The diagnostic omits IDs and raw values. The whole batch stays blocked. No file names or page links are included in the report. These counts cannot prove that an export is complete.
- Compare each asset’s buys and sells separately under **Totals by asset and side**. Each group shows executed quantity, USD amount, filled order count and any canceled orders with fills. Expand a group to match each execution ID to the CSV. **All executions** preserves chronological order across groups. The review covers every selected page even when one group is open.
- Each execution shows its original file, order and execution positions, all starting at 1. The execution position follows the saved order’s original array. It can differ from the sorted CSV sequence. Expand **Other copies of this execution** to see its position in each repeated order, even if the execution order differs. Identical fills are paired in their original relative order. Positions stay in the preview and never enter the CSV.
- Use **Find an order ID or CSV execution ID** to look across all files and pages. A partial ID matches without regard to case. A complete CSV execution ID matches just that fill, so sequence 1 excludes sequence 10. Choose **Only executions from canceled orders** to see fills that survived cancellation. Search stays in the browser. Totals, download, confirmation and import still apply to all executions.
- Review the counts and paged execution details before enabling the download. The CSV includes order IDs and sequence numbers. It excludes account numbers, client references, pagination links and credentials. Keep it private. Select it above with the same account label for subsequent uploads, run the usual preview and review overlaps with other sources.

### Gemini exchange history CSV

Download [Exchange Transaction History](https://support.gemini.com/hc/en-us/articles/209113526-How-can-I-view-my-transaction-history) and keep the original Excel file. On **Import**, expand **Prepare a Gemini workbook (.xlsx)** and select the file. The browser replaces the current CSV selection with `gemini-exchange.csv` and selects the Gemini importer. Enter the account and use **Check CSV before upload**. Review every warning before submitting.

The workbook stays on the device. A local worker reads a single visible worksheet, preserving the stored digits of identifiers and amounts. Numeric dates use the workbook’s [Excel date system](https://support.microsoft.com/en-us/excel/date-systems-in-excel), and UTC clock fractions round to milliseconds. Only the prepared CSV can be submitted. It contains the transaction fields including trade IDs, order IDs, transfer hashes and output indices. The workbook converter omits session details, balances, destination addresses and the informational trading fee rate. Only recognized amount and fee headings supply monetary values. If an unfamiliar amount, fee or commission column contains data, conversion stops for review before producing a CSV. These rules also apply to an earlier workbook used for comparison. The workbook and resulting CSV are each limited to 4 MiB. The selected XML parts can total up to 24 MiB. Formula cells, merged cells and multiple sheets require manual review.

For manual conversion, save the exchange sheet as UTF-8 CSV. Keep the original English headings, each currency’s amount and fee columns, and all digits of trade IDs and quantities. Use YYYY-MM-DD dates and a 24-hour UTC clock with seconds and up to three fractional digits. An ID already rounded by a spreadsheet cannot be recovered.

To trace a warning back to Excel, expand **Find a row in the current workbook** under the prepared file. For an earlier workbook, open **Find a row in the earlier workbook** in the comparison. Enter the starting CSV line from the preview. To start from Excel, choose **Look up by worksheet row**. Switching direction keeps the matching position or clears an unmatched value. A missing worksheet row has no entry in the prepared file. Each file has its own mapping even when the prepared CSVs are identical. Empty worksheet rows are omitted and a quoted value can span several CSV lines. A continuation line has no separate record. Save the two-column CSV before importing to use the mapping with a later receipt. It includes the header position and each record’s start line and worksheet row. The browser keeps the mappings local. They are excluded from the import and saved receipt.

Choose **Gemini Exchange Transaction History (CSV)** or automatic detection. This experimental parser uses synthetic data based on [documented columns](https://rdrr.io/cran/cryptoTax/man/data_gemini.html) and [illustrative rows](https://cryptotaxowl.com/export/gemini). Verification against anonymized exports remains open.

- For Exchange buys and sells, the symbol must agree with two opposite signed quantities. Negative amounts and accounting parentheses represent debits. A single negative fee is recorded separately. Balances and fee rates never substitute for amounts. Each fill needs its own Trade ID. Repeats count once and conflicting copies are withheld together.
- Single-asset crypto credits marked Deposit and debits marked Withdrawal require a transaction hash, consistent symbol and direction, and no separate fee. Keep output indices when supplied. Transfers without a hash, interest, rewards, reversals, rebates and other unsupported entries need separate review. Check for earlier records before adding omitted activity via [canonical CSV](canonical-csv.md).

### Binance.US tax report CSV

Use the [Binance.US report download](https://support.binance.us/en/articles/9842967-how-to-download-your-transaction-history-or-tax-report) and keep one source account per user. Choose **Binance.US tax report (CSV)** or use automatic detection. This experimental parser uses synthetic examples based on [published column descriptions](https://daybook.griffen.codes/docs/source-adapters) and [reported direct purchase differences](https://discuss.koinly.io/t/binance-us-unknown-binance-operation-buy/15738). It still needs a real anonymized export. Check amounts and fees against the exchange before relying on the preview.

- Keep the original headings. The preview recognizes Time, Category, Operation and the Primary, Quote and Fee asset and realized quantity pairs. Base columns are optional. Each accepted row needs its own Transaction_Id or Transaction_ID. Order IDs cannot distinguish fills. Overlapping identical rows are counted once. Conflicting copies and mixed user IDs stay out of the ledger.
- Use year-first timestamps. The parser respects an explicit offset. A missing zone produces a file warning and assumes UTC. Verify the zone before importing.
- On a two-asset trade or conversion the negative side is sent and the positive side is received. With two positive magnitudes, only a direct Buy or Sell with matching category and operation and exactly one USD side in Base and Quote is accepted. Check that the trade amounts exclude the separate fee. A nonzero fee is recorded by magnitude in its own asset. USD estimates never replace the actual amounts traded.
- A single primary crypto amount can record a positive deposit, a negative withdrawal or a named positive staking reward. A positive reported USD value can value a staking reward. Deposits receive no assumed basis. Transfers with separate fees, unsigned swaps, other distributions and unknown operations require manual review. If needed, convert just the omitted activity to [canonical CSV](canonical-csv.md) after checking for earlier entries.

### CSV quoting across formats

New uploads, local checks and transfer comparisons reject quotes inside unquoted fields and any text after a closing quote before the next delimiter or record boundary. A quantity such as `"1"23` cannot become `123`. The error identifies the physical line where the record starts, including for multiline records. The upload returns HTTP 422 (`invalid_csv_quote`) before saving any rows. Put quotes around the entire field and double literal quotes within it. Existing archived source rows keep their original reading behavior.

## 7a. Kraken ledger specifics
- Each independently imported movement and any separate withdrawal fee point to the physical CSV line that produced them. A trade points to all rows in its reference group, in file order.
- A ledger row needs an asset ticker, including before any staking suffix. If a trade reference contains an invalid asset, timestamp, amount or fee, the importer flags the affected lines and omits that entire trade. Independent funding rows continue to import.
- If a reference mixes trade and non-trade rows, the importer flags that reference before matching staking movements. Fee-credit rows do not determine the reference's type or the trade timestamp.
- Crypto deposits and income use the quantity received after the ledger fee. On trades with fees on both legs, the received-leg fee is deducted from the incoming quantity. If the resulting quantity is zero or negative, the importer flags the affected lines and omits the event.
- Zero quantities, including signed zero, invalidate a trade leg or a crypto transfer. The importer ignores fee-credit (`KFEE`) rows when checking trade quantities. A zero-amount crypto withdrawal with a positive fee records only the fee. Otherwise the zero withdrawal is flagged.
- **Pending + credited rows.** Kraken lists a funding movement twice: pending (blank `txid`) and credited (with `txid`). A blank-`txid` deposit or withdrawal is skipped when the same `refid` has a credited row of the same type and asset, including its staking or earn suffix. A spot deposit and a staking deposit can share a reference and still represent separate movements. Without a credited twin it is imported, with an `assumption` warning.
- **Spot ↔ staking.** Rows on staking assets (`DOT.S`, `ETH2.S`, …) are internal. The spot-side withdrawal or deposit is paired with the closest staking row of the same quantity (≤ 2% apart, within 14 days) and skipped too, so staking never strips basis. When pending and credited entries describe one movement, only the credited entry participates in matching on either side.

A crypto deposit must have a positive amount after fees before it can match either side of a staking movement. A rejected deposit gets an `invalid_number` warning on its own source line. It cannot hide a valid withdrawal or its fee. A pending twin cannot replace a rejected credit, including a credit with an invalid timestamp, unreadable amount or fee, or extra columns. Twin detection requires a shared nonempty ledger reference. A generated row ID or transaction ID cannot stand in for a missing reference.

In **Check CSV before upload**, expand **Kraken staking pairs** to inspect up to five inferred internal transfers. Each entry shows the physical lines in movement order. For example, a spot withdrawal on line 3 and a staking deposit on line 8 appear as **Spot line 3 → staking line 8**. Check the inference against your records. The importer is still unverified.

Download all pairs from the current file as `svdt-kraken-staking.csv`. Comparing a different earlier Kraken CSV adds its own list and `svdt-earlier-kraken-staking.csv` when it has pairs. Both files contain only `direction` (`stake` or `unstake`), `spot_line` and `staking_line`. Counts exclude pending twins and unmatched suffix rows. These diagnostics stay in the browser and do not change the saved receipt.

**Unmatched Kraken transfers** lists skipped staking or earn funding rows without a spot match. Check the export date range and compare the indicated lines with the original statement. A row can be unmatched even if another export contains its counterpart. The preview checks each CSV independently and shows up to five examples per file. Identical files share a single report.

Download all unmatched rows as `svdt-kraken-unmatched.csv` or `svdt-earlier-kraken-unmatched.csv`. The only columns are `direction` (inferred from the suffix row), `staking_line` (physical source line) and `reason`. Rejected rows and superseded pending copies do not participate. An unmatched row remains skipped. These diagnostics do not create or remove ledger events.

| Reason | What to check |
| --- | --- |
| `no_spot` | The export lacks a spot movement of the same asset in the opposite direction. |
| `time` | The spot withdrawal must come before or at the staking deposit, or the spot deposit at or after the unstaking withdrawal. The maximum gap is 14 days. |
| `quantity` | No candidate in that window has a nonzero larger quantity and a difference of at most 2% of that larger quantity. |
| `already_paired` | All compatible spot rows were already assigned. Suffix rows are processed in file order. The nearest eligible spot row wins, with file order breaking ties. |

### Review reasons in Ethereum and Solana previews

Select **Show only entries for review** to see the count for each reason in the full preview. If every transaction needs review, the breakdown appears automatically. Choose a reason to narrow the list, or **All reasons** to keep all flagged rows. A single reason appears with its count. Text search narrows the displayed rows without changing these counts. Changing a reason returns to page one. Turning off review mode clears the reason and keeps the search. The review CSV includes every flagged entry. Payment exports, fee choices and confirmation requirements stay independent of these filters.

### Saved Solana mainnet history

Search transaction signatures, token accounts or mints with their original case. Open token details to inspect account and mint matches. Search works together with **Show only entries for review** and returns to page one on edit. Searches stay in the browser. Downloads, signature coverage and the import selection remain independent of the visible matches.

In **Import → Preview Solana history**, enter one public wallet address and choose UTF-8 files with saved [getTransaction](https://solana.com/docs/rpc/http/gettransaction) replies. Use an original JSON-RPC envelope or a batch per file, up to 100 files and 4 MiB total. Request `encoding: "json"`, `maxSupportedTransactionVersion: 0` and `commitment: "finalized"` on mainnet. Keep the original number tokens intact. An intervening spreadsheet or JSON formatter can round balances. A browser worker reads exact lamport digits locally and stops if the browser cannot expose them. No RPC calls, uploads, signing or keys are needed.

The preview accepts a single successful legacy or v0 [System Program transfer](https://github.com/solana-program/system/blob/main/clients/js/src/generated/instructions/transferSol.ts) between two accounts, with the sender paying the fee. It checks the raw instruction and both balance changes against the [transaction metadata](https://solana.com/docs/rpc/json-structures). A recipient records only the receipt. A sender records the payment and fee separately on import. Failed, unsupported and complex activity stays on a separate review list with the signed SOL balance change. Missing evidence, conflicting positions, incompatible network or finality hints and inconsistent payment balances stop conversion. Identical results with the same signature count once, even across different request IDs.

For [version 0 transactions](https://solana.com/docs/core/transactions/versioned-transactions), include both the lookup list and resolved addresses, even when empty. The payer and System Program must appear in the static account list. The recipient may be static or the only writable address resolved by a single table lookup. In the latter case the recipient follows the program in the balance arrays. The preview checks the supplied positions and balances. It cannot independently verify a table’s contents at the time of execution.

Check the address, mainnet origin, finality, amounts and fees before download. Verify completeness and transaction order independently. Within a slot, replies with a transaction index sort first by index, followed by unindexed replies in input order. These files do not prove the network, signatures or completeness. When review entries exist, acknowledge that the import CSV omits those entries and their fees. Both downloads contain public transaction signatures. Import the canonical CSV under a separate account for this address. Fixtures are synthetic and real provider exports remain unverified.

#### Record fees on failed SOL transfers

Open **Fees on failed SOL transfers** to prepare a separate canonical fee CSV. The preview verifies that the selected wallet is the [fee payer](https://solana.com/docs/core/transactions/transaction-structure), the reported fee is positive, the wallet balance fell by exactly that many lamports and every other balance stayed unchanged. It accepts the same single System Program transfer layout as the payment preview, with an instruction error at index zero. A conflicting status, unsupported error shape or missing response from a selected signature list keeps those fees out. Failed transfers remain on the review list. The payment CSV is unchanged.

Check each original response, slot and public signature. Select the fees to record across pages and confirm the network, finality and absence of duplicate charges. Changing any selection clears confirmation. **Download selected fees (.csv)** saves one `fee` row per selected signature in history order. It uses nine decimal places and includes the signature in the transaction ID. The file omits addresses, error messages and attempted payment amounts. Import it under the same wallet account as the payment CSV. A balance match alone cannot establish the authenticity or completeness of the records.

#### Compare SOL balances between replies

After sorting and removing duplicates, the preview compares the selected wallet’s balance after each transaction with its balance before the next. Failed and review-only entries participate. If any listed replies are missing, the comparison waits. When multiple replies share a slot and any lacks a transaction index, the comparison skips every pair touching that slot.

Expand **SOL balance differences between replies** to see up to five differences. The signed difference is the next opening balance minus the preceding closing balance. The JSON download includes all nonzero differences in SOL, original file and reply positions, slots and balances. It omits addresses, signatures and memos. Verify the original records independently. A mismatch does not establish missing activity, and matching balances cannot prove that the history is complete. The comparison never creates transactions or changes either CSV.

#### Review Solana token balances

Expand **Inspect reported token balances** on a review entry. For successful legacy and v0 transactions the preview reads the [reported token balances](https://solana.com/docs/rpc/json-structures) for accounts whose owner matches the entered address. It uses raw integer strings and shows the mint and decimal count separately. It never uses the rounded display amount. A change is shown only when the same account, mint, program, owner and decimal count appear on both sides. A missing side stays unknown, including when an account changes hands.

Use **Filter by mint, program and decimals** to find transactions with that exact combination. The summary counts each signature once, even with multiple accounts. It adds increases and decreases separately in raw units from matched account pairs across all replies before other filters. An unchanged pair counts once. A one-sided record contributes no amount. If no pair exists the preview shows no totals. Missing or ambiguous records can leave gaps, and transfers between your own accounts can contribute to both totals. The figures cannot establish net holdings or taxable activity. Search and review filters narrow the list further. Expand a transaction to see the selected token alongside its other accounts. Filtering leaves downloads and imports unchanged.

Use **Token balance change** across all mints or within the selected mint. **Before only** and **After only** identify a missing side, including when the reported side is zero. **Unchanged** requires a verified pair. Each option counts distinct transactions before search and review filters. A transaction containing several accounts can appear in more than one category. Search by account or mint must match the same record as the filters. A signature search matches the whole transaction. The preview marks matching records and retains neighboring accounts for context. Changing the mint clears the change filter.

**Save token balances for review** downloads JSON for the current set of replies, including public account addresses and signatures. Keep it private. The file preserves exact raw amounts as strings. An incomplete flag marks missing ownership, one-sided balances or inconsistent data. Ambiguous pairs and duplicate indexes suppress that transaction’s token details. Failed transactions and unsupported versions have no token breakdown. The file cannot establish wallet history or classify a trade. These entries stay out of the import CSV.

#### Optional public Solana lookup

Saved files are the default. Choose **Use a public Solana lookup**, enter one public address and consent for that lookup. [Solana’s public mainnet endpoint](https://solana.com/developers/docs/references/clusters) sees the IP address, wallet address and signatures it serves. It may restrict requests or omit history. Only synthetic replies have passed the end-to-end checks. No local files, private keys or cookies are sent. Editing the address, switching back to files or closing the panel stops outstanding work. Each new lookup needs fresh consent.

The worker checks the [full mainnet genesis hash](https://solana.com/developers/docs/payments/agentic-payments/x402) before sending the public address. It requests finalized signatures, checks for overflow beyond 1,000 and reads one raw transaction per signature in order. It rechecks the list before releasing the preview. With exactly 1,000 signatures, it also asks for one older entry before and after downloading transactions. Both requests must return an empty list. Missing, duplicate, mismatched, changing or oversized results stop the lookup. The 4 MiB budget includes the exported JSON array punctuation. The service cannot prove that the list is complete. For rate limits or refused access, use the saved-file workflow.

If a request is rate limited, loses its connection or returns a server error after at least one transaction has arrived, **Save incomplete replies** can preserve the original listing and the replies already checked against it. Save before leaving or changing the address. The browser keeps no persistent copy. The listing has not been rechecked. Verify it independently, prepare requests for the missing signatures and select the incomplete file with the remaining replies in saved files mode. The interrupted lookup shows no transactions or CSV. There is no automatic retry. Access refusals, invalid replies, conflicting records and failures during the final list check produce no recovery file.

**Save original replies** creates a single JSON file containing the signature page and raw transaction replies for offline preview, preserving original numeric precision and any memos. Keep the file private. The network identification and repeated checks are excluded. Offline and online previews share the same classification limits and CSV confirmations.

#### Compare saved Solana signature pages

To check for missing transaction replies, include one or more saved [getSignaturesForAddress](https://solana.com/docs/rpc/http/getsignaturesforaddress) JSON-RPC replies for the same address. Each page must list 1–1,000 finalized signatures, newest slot first. Pages can overlap. The preview checks slot, success or failure and available block time, and stops on discrepancies or a transaction outside the supplied list. A signature page alone cannot establish the requested address or prove that the history is complete. Check the origin of every file.

**Prepare missing transaction requests** creates local JSON-RPC batches of up to 50 unresolved signatures, including failed transactions. IDs refer to the first appearance of each distinct signature in the selected page order. No memos or address fields are copied. A provider can link signatures you send together. Save the raw replies and preview them with the original pages and earlier replies. The import CSV stays unavailable until every listed signature has a transaction reply. The original conversion and review rules still apply. For large histories, work in smaller complete sets within the selection limits.

### Saved Ethereum mainnet history

Search the preview by transaction hash, counterparty or token contract, ignoring letter case. Open a receipt to see matching contracts first when there are more than five. The JSON retains the original order and all movements. Search combines with **Show only entries for review** and resets the list to its first page. It changes neither the downloads nor the import selection.

Choose **Preview Ethereum history** on the writable import page. Enter one public address and select the original UTF-8 JSON responses from [Etherscan V2 normal transactions](https://docs.etherscan.io/api-reference/endpoint/txlist) for chain ID 1. Use only mainnet pages for that address, up to 100 files and 4 MiB combined. The browser reads them locally. Keep the originals. No API key is needed. Synthetic fixtures are the only verification so far.

The preview checks address shape and transaction membership, explicit network hints, confirmation counts, block positions and sender nonces. A conflicting record stops the whole conversion. Identical transactions count once even as confirmations increase. Most pages lack a chain identifier. Address checksums, network origin and history completeness require independent verification.

**Gaps in outgoing nonces** compares consecutive transactions sent by the selected wallet after deduplication and sorting by block position. Failed transactions, interactions and payments back to the same address participate. A decreasing nonce stops conversion. A forward gap may reflect omitted pages or [account authorizations](https://eips.ethereum.org/EIPS/eip-7702). The preview shows up to five gaps. The JSON download includes the file and row numbers on both sides of every gap. Nonces and skipped counts use exact decimal strings. It excludes addresses and hashes. The check leaves both CSVs unchanged and cannot establish whether earlier, later or incoming transactions are missing.

The converter accepts successful simple ETH payments with empty input and 21,000 gas used. It reads integer wei and calculates sender fees from the reported gas price times gas used. Compare fees with transaction receipts before importing. [Ethereum transaction reference](https://ethereum.org/developers/docs/transactions/). A payment back to the same address records only the gas fee. Incoming payments exclude sender fees.

Use **Show only entries for review** to see failed transactions, contract activity, zero-value or zero-fee rows and zero-address transfers. The review CSV contains the source file and row numbers, UTC time, public transaction hash and reason. The separate import CSV excludes these entries and all their fees. Confirm that exclusion before downloading. If every row needs review, the regular payment CSV is unavailable. Some failed transactions may qualify for the separate fee export below.

Upload the import CSV separately under a consistent account dedicated to the address. IDs include the network and transaction hash. Review transfers and cost basis afterwards. Token transfers, internal transfers, contract balance changes, L2 fees and automatic sync remain open.

#### Compare saved Ethereum receipts

Select saved [eth_getTransactionReceipt](https://ethereum.org/developers/docs/apis/json-rpc/#eth_gettransactionreceipt) JSON-RPC 2.0 responses alongside the Etherscan pages in the same file picker. The combined selection shares the file and byte limits. Each receipt file can be one response or a nonempty batch. Include mined receipts with type, status, effective gas price and logs. Log entries must include their block and transaction positions and an explicit false removed flag. No RPC call is made.

**Prepare missing receipt requests** saves [JSON-RPC batches](https://www.jsonrpc.org/specification#batch) of up to 50 eth_getTransactionReceipt calls, one per unmatched transaction including review rows. Numbers refer to positions in the full deduplicated preview, independent of filters. Each request carries only the method, protocol version, number and transaction hash. Sharing a batch allows a provider to associate those hashes. Use a trusted mainnet node that accepts batches. Select the response files alongside the original pages and any previous responses. Request files are not responses. Saving a batch leaves the import CSV unchanged.

With receipts selected, a payment without a matching receipt stays in the review list. A duplicate, unmatched or contradictory receipt stops the preview. The comparison checks sender and recipient, transaction hash, block hash and number, transaction index, type when present on the history row, success status, gas used and effective gas price. The execution fee in wei is gas used multiplied by the effective price. Additional fee components, such as blob charges, are outside this calculation. Receiving ETH never assigns the sender's fee to this wallet.

Expand a matched receipt to see execution charges. Any event log or unsupported transaction type keeps the transaction out of the import CSV. For logs shaped like an [ERC-20 Transfer](https://eips.ethereum.org/EIPS/eip-20), the preview summarizes received, sent and net raw units by Ethereum chain ID and contract. The first five contracts appear in each row. **Save receipt comparison** includes all matching contracts and source log indices in JSON. Self-transfers count in both directions. Other event shapes and the [system emitter](https://eips.ethereum.org/EIPS/eip-7708) are excluded from the token breakdown. Logs can be misleading or incomplete. These figures are unverified evidence for review. They establish neither actual balance changes nor asset identity beyond the reported contract. No token symbols, decimal scales, valuations or taxable classifications are inferred.

#### Review possible token spam

Open **Review token spam** to inspect each contract across the selected receipts. Within this preview the automatic rule marks possible spam only when all history rows have receipts and all movements for that contract are positive credits on other people's transactions. A debit, a zero-only movement, or a wallet-paid transaction to the contract vetoes the rule. For each sender crediting the wallet, at least ten distinct other addresses must also receive a positive amount of the same token from that sender in that same receipt. Burns, self-transfers and repeated recipients do not increase that count. The displayed count is the lowest across senders and receipts. This experimental threshold can flag legitimate distributions. There is no liquidity check or proof of intent.

Choose **Keep** or **Mark as spam** to override a label for this exact chain and contract. Select **Manual decisions** to find overrides and **Auto** to undo one. **Show transactions** replaces the current search and review filters with the contract. The labels reset with the preview. They never remove evidence or change downloaded files. All token movements remain outside ETH imports, pricing and reports regardless of the label.

**Reuse manual decisions** saves just the current preview’s manual labels. Keep the file private. It reveals the contracts you reviewed. Load a trusted list to preview the number of matching decisions, existing overrides and absent contracts. Choose **Apply matching decisions** to add only matching rules where the current decision is **Auto**. Existing manual decisions win. To replace one, return it to **Auto** before applying. Rules apply by contract across wallets on Ethereum mainnet. No rule is saved automatically. **Save manual decisions** includes only the current preview’s manual decisions.

Before applying or discarding a list, choose **Save a combined copy** to keep decisions for contracts outside this preview. The copy adds new manual labels. For conflicting labels, choose **Use preview decision in copy** individually. Otherwise the loaded label stays. Changing a manual decision resets its replacement choice. Auto has no effect on the loaded file. Saving a copy neither applies the list nor changes your original file. The combined download is unavailable above 1 MiB.

The UTF-8 text file starts with `ethereum-token-rules-v1`. Each subsequent line contains `keep` or `spam`, one space and a lowercase `1:0x` contract ID with 40 hexadecimal digits after `0x`. Every line ends in LF or CRLF. Lists over 1 MiB, empty lists, duplicate contracts and invalid entries are rejected in full.

#### Record gas on failed Ethereum transactions

A [failed Ethereum transaction can still consume gas](https://ethereum.org/developers/docs/gas/). Open **Gas paid on failed transactions** to review positive execution charges on failed transactions sent by the selected wallet. This section appears only for fees backed by matching receipts. It accepts receipt types 0–2 and excludes contract creation results and blob fee indicators. Failures with missing receipts and charges paid by other senders stay out of this export. The original review list keeps all failures.

Check the source positions, hashes and amounts against your mainnet records. Select individual fees or all eligible fees across pages. The total uses exact wei. Confirm that the fees have not been recorded elsewhere and choose **Download selected fees (.csv)**. Changing the selection clears confirmation. The file contains one canonical `fee` row per selected transaction in block order, keyed by network and hash. It omits addresses and attempted transfer amounts. Import it separately under the same wallet account as the payment CSV. This does not classify contract activity or change the payment CSV. Wallet, network and completeness checks remain the user's responsibility.

#### Choose a reporting year for ETH or SOL fees

The failed-fee preview shows each charge’s local calendar date in the report time zone alongside the original UTC time. When eligible fees span several years, **Fee year** starts on **All years**. Choose a year to see only its charges. The counts cover eligible fees across all pages. Choosing another year clears the selection and confirmation and returns to the first page. **Select all fees on all pages** now covers the chosen year only. For example, 31 December 2025 at 15:00 UTC belongs to 2026 in Asia/Tokyo.

The CSV keeps each selected transaction’s original UTC timestamp and ID. The year filter only affects this separate fee export. Review and payment files still cover the entire preview. If the browser cannot display the report time zone, the fee download stays unavailable.

### Bitcoin address lookup

On the writable import page, open **Preview Bitcoin history**. The default is **Saved JSON files**. To request confirmed history for one mainnet wallet, choose **Blockstream**, supply up to 20 public receive and change addresses, review the disclosure, consent and request the lookup. Blockstream can link the addresses and IP. Never enter secrets or extended keys. The browser validates every address and checksum before any lookup. Editing the list, switching modes or starting a request consumes the consent. Cancel stops further requests but cannot retract previous requests.

The browser adapter uses [Esplora](https://github.com/Blockstream/esplora/blob/master/API.md) over HTTPS with credentials, redirects, caching and referrers disabled. It checks each address’s confirmed transaction count before and after fetching its pages and follows the last transaction ID cursor. Repetition within one address, unexpected counts, unrelated transactions, a failing request or exceeding 100 pages or 4 MiB stops the lookup. Requests are sequential with a half-second minimum between starts and a 15-second timeout per request. Rate limits require a later retry. These checks cannot guarantee a consistent chain snapshot, detect missing addresses or independently verify blockchain data.

Save the ZIP of original transaction pages privately before leaving. It contains addresses and financial history. The pages stay in browser memory until cleared. The existing local preview and CSV workflow below still applies. No account is connected, no scheduled sync is enabled and no data is written to the ledger by this lookup. Verification uses simulated responses.

### Saved Bitcoin history

**Preview Bitcoin history** converts saved [Esplora confirmed transaction pages](https://github.com/Blockstream/esplora/blob/master/API.md) locally. Supply one wallet’s public mainnet receive and change addresses and all of its UTF-8 JSON arrays from `/address/:address/txs/chain[/:last_seen_txid]`. Each page contains up to 25 transactions. Select up to 100 files totaling 4 MiB. Saved-file mode verifies mainnet formatting and checksums for up to 256 distinct wallet addresses locally before reading the pages. An error identifies the first invalid entry by position, counting repeated addresses and ignoring whitespace. Legacy addresses require a secure browser context. This makes no address queries and does not establish ownership or validate every address inside the files. Scheduled sync, extended keys, chain verification and history completeness checks remain open. Only synthetic fixtures have been tested.

The preview counts overlapping transactions once. It adds incoming outputs to the wallet, excludes owned change from payments and assigns network fees only to wallet-funded transfers. A transfer between owned addresses exports just the fee, or no row when free. Mixed funding, multiple external payments, conflicting records, unsupported transactions or invalid amounts block the entire download. Review every recipient before confirming. An omitted change address can turn an internal transfer into a withdrawal, and an omitted sending address can make it look like a deposit. Block timestamps may coincide and do not provide within-block ordering.

When only some inputs belong to the entered wallet, open **Review inputs outside your address list**. For the first blocked transaction, the local view shows five outside inputs at a time. Check each original zero-based input number, address, amount, earlier transaction ID and output number against independent wallet records. A shared address can appear more than once. Add only verified wallet addresses, supply all relevant pages and preview again. A fresh Blockstream lookup requires new consent. Mixed funding still blocks the CSV, and the preview never assumes that a contributor belongs to your wallet.

When several nonzero outputs fall outside the address list in a wallet-funded transaction, open **Review outputs outside your address list**. The first blocked transaction shows its ID and each outside output’s original zero-based index, address and BTC amount, five at a time. Repeated destinations stay separate. These local details are available for both sources. They cannot establish ownership or confirm that the page data is accurate. Verify any missing change address against independent wallet records before editing the list. Preview again with all relevant pages or consent to a fresh lookup. Multiple outside outputs still block the CSV.

Search the transaction list by any part of a transaction ID or recipient address. Each outside-input, outside-output and unmatched-input list has its own search for the references it displays. Searches stay local. Transaction IDs and SegWit addresses ignore letter case. Legacy addresses retain their original case. Each edit returns to the first page of matches. Clear the field to see the full list. Transaction pages show up to 25 matches and diagnostic pages show up to five. Search leaves the original order, confirmation requirements and entire CSV unchanged.

Open **Review address activity** after a successful preview to see the input and output counts for each distinct address in entry order. Net change is the sum of outputs to the address less the inputs spent from it, including change and internal transfers. It covers only the loaded pages and can be negative. An address with zero net change can still have activity. **Show missing addresses only** isolates addresses with no matching inputs or outputs so you can check the spelling and the page selection. These details stay out of the CSV. The same review is available after a successful public lookup.

For each wallet input, the preview checks the earlier transaction ID and output index against the supplied pages. Expand **Review unmatched inputs** to find the earlier ID, output number, amount and spending transaction for each unmatched input. Choose **Show spending transaction** to focus its exact row in the full history, even if the transaction search currently hides it. **Back to unmatched input** restores the previous transaction search and page and returns focus to the same input. Changing the unmatched input search or page ends the temporary view. These amounts include any change and can differ from the amount paid. Add earlier pages and preview again. The check includes internal transfers, excludes other people's inputs on deposits and counts overlapping records once. A missing earlier transaction leaves the CSV available. A conflicting output blocks it. Even a complete match cannot establish that you supplied every address or transaction.

Keep the original pages. The downloaded CSV contains public transaction IDs and omits addresses. Uploading the CSV separately preserves it as the import source. Reuse the same account ID so the transaction IDs stay stable. Check transfer matches, acquisition costs and same-time entries before using the ledger.

### Crypto.com App Token Wallet CSV

Choose **Token Wallet** when exporting from the Crypto.com App. Taxable reads UTC timestamps, signed wallet movements, explicit two-leg purchases, sales and swaps, Crypto Earn interest, staking rewards and credited referral or Supercharger bonuses. Transfers between the App and Exchange import as movements for matching against the other account. Internal Earn, lockup and purchase-order reservation rows are skipped. Cash Wallet, Visa card statements and Exchange trade files are separate formats. [Crypto.com export instructions](https://help.crypto.com/en/articles/3438579-how-do-i-export-my-transaction-history-app)

Explicit fiat legs supply the actual payment or proceeds. Other valued legs use the native amount when available and fall back to a reported USD equivalent with a warning. A single-leg card purchase uses the native valuation as estimated cost and raises a warning to check the card charge. Unsupported kinds, including cashback, reversals and token migrations, return a source-line warning. Review them before using the report. The format has been exercised with public fixtures and still needs an anonymized customer export.

The currency columns identify the units. A text currency code inside a quantity makes that quantity unreadable. Repeated headings used by the Token Wallet importer reject the file, including duplicate optional valuation and transaction hash columns. A row with populated fields past its header gets a line-specific warning. If an overlong row has a dust or unreadable transaction kind, the other dust legs at that timestamp are held for review together. Independently identifiable movements and complete conversions at other times still import.

For an intact Token Wallet export, the importer groups dust entries by UTC timestamp. One CRO credit and up to five distinct asset debits become one swap per debit. For several debits, the importer splits the received CRO and its stated value in proportion to the debits’ reported USD amounts, falling back to a shared native currency. The credit line carries an allocation warning and each swap links all contributing lines. Ambiguous or unallocatable groups return a warning for each row. Use complete exports for each selected date range. If someone removes a debit from a multi-asset conversion, the remaining rows can look like a valid smaller conversion because the credit carries no constituent count. A single debit needs no estimated allocation and can retain exact quantities even when the statement rounds its fiat value to zero. [Crypto.com dust conversions](https://help.crypto.com/en/articles/3701820-how-to-convert-crypto-dust-into-cro)

## 8. Japan-specific handling
- **Encoding:** files may be Shift_JIS. `decodeText` tries strict UTF-8 first, then Shift_JIS. Hermes lacks Shift_JIS, so mobile uploads are decoded server-side.
- **Missing currencies:** A nonzero quantity or fee needs its currency. If an industry-standard or bitFlyer row omits it, the importer identifies the line and column and omits the whole row. On bitFlyer, a charged fee needs 通貨1 even when the file supplies its yen value. A standalone 手数料(JPY) amount is denominated in yen.
- bitFlyer identifies AssetLock movements with the exact remarks `AssetLock Start`, `AssetLock End` and `AssetLock Cancel` in 備考. The importer emits an `unsupported_type` warning for the complete source row. Review any fee on that row separately. If an earlier import produced ledger entries for that movement, re-uploading preserves those existing entries and they need review. When the same file is uploaded to the same account, the receipt links the warning to any surviving ledger entries whose original event ID and recorded CSV line match, including separately recorded fees. The transaction detail and saved figure show a notice beside each matching original CSV line when the source importer is known. [bitFlyer trade history FAQ](https://bitflyer.com/ja-jp/faq/37-12)
- **bitFlyer trade fees:** On a two-sided trade with a charged fee, match the pair in 通貨 to the two amount currencies. The fee is in the base (left-hand) currency regardless of column order. For example, BCH/BTC charges its fee in BCH. A contradictory pair produces a source-line warning and excludes the row. Without a pair, or on one-sided movements, the importer retains its 通貨1 assumption and reports it. A negative 手数料(JPY) on a crypto fee is ambiguous and produces a source-line warning. The row is excluded from the import. A standalone yen charge still uses the magnitude of the reported amount. [bitFlyer trade report guide, pp. 2–3](https://bitflyer.com/pub/trade-report-renewal-and-virtual-currency-taxes-ja.pdf)
- **Time:** exports use JST without an offset. Importers attach `+09:00`; Japan has no DST.
- **Labels:** 取引種別 values vary by exchange. Importers decide what happened from structure (増加/減少 columns, signed quantities). Labels are used only to recognise income (ステーキング, 貸暗号資産, エアドロップ, 報酬 …). Anything else crypto-in-only becomes a deposit with unknown basis, for the user to review.
- **Values:** bitFlyer's positive 通貨1の対円レート values the crypto amount in 通貨1 on either side of a trade or movement. A withdrawal carries the absolute quantity times that rate in JPY, independently of any fee. A blank or zero rate leaves the value unknown. A negative or unreadable rate produces an `invalid_number` warning on the source line and excludes that row.
- **GMO Coin:** Extract the statement CSV from the downloaded ZIP and select the account it belongs to. The importer checks each spot purchase or sale against the signed yen settlement. A charged order fee is recorded separately. A maker rebate reduces the yen paid on a buy or increases the yen received on a sale. Within a statement, repeated numeric execution IDs are compared separately for the exchange and dealer. Equivalent fills count once. Conflicting or malformed fills with the same ID are withheld together, and the receipt identifies the source lines. When a withheld numeric execution already has a trade in this account and venue, the upload and saved warning link to that earlier trade even if the statement or line number changed. A later replacement removes the link from the old warning. Spot rows with a separate deposit, withdrawal or transfer field are held for review. Blank and explicitly zero movement amounts are accepted. JPY deposits and withdrawals are skipped unless the row also records a crypto transfer field. Other settlement categories and inconsistent rows produce line-specific warnings. This format has been tested with synthetic statements and a published worked example. [GMO Coin export instructions](https://support.coin.z.com/hc/ja/articles/115007387148) · [Worked statement](https://cryptolinc.com/blog/gmo-coin-pl-calculation)
- **Coincheck receipts:** For Coincheck trading accounts, the standard CSV can identify staking rewards and airdrops in 備考. The importer uses exact reward markers on positive crypto receipts from the named issuer. When both 社名 and 備考 are present, each must occur only once. Lending-account staking rewards have a separate CSV. [Staking history](https://faq.coincheck.com/answer/6875ea449cb3d9ba8e3572c6/) · [Airdrop history](https://faq.coincheck.com/answer/6880b55cf8887fd2d09b45a7/)
- **Negative increases:** In 業界標準フォーマット a negative 増加数量 contradicts the direction of the column. The importer flags the source line and excludes the whole row, including any attached fee. Check the original record before importing. No reversal or positive credit is inferred. Re-uploading the identical file to the same account links the warning to surviving entries from that source line and occurrence, including a separately recorded fee. Transaction details and saved figures flag negative increases beside the original rows when the importer is known. Duplicate increase headings are marked as ambiguous. These notices leave the historical ledger and source intact.
- **Industry standard format:** Coincheck's 業界標準フォーマット follows the JCBA reference format (2021). Other Japanese exchanges adopting it should be covered by the same importer once verified.

### Reviewing bitbank statements

Use a separate account for each trading account. Both bitbank formats reject a repeated heading used to interpret a row. If a row has a populated cell past the header, the importer withholds all rows sharing its ID. Blank trailing cells are allowed. The upload receipt and saved warnings link a withheld trade to a still-current earlier entry for the same account, format and order or execution ID. This includes an order whose 売/買 value is neither 買 nor 売. A saved warning cannot link to an order first imported later. Replacing the earlier entry removes that link. A warning never removes a saved trade.

### bitbank brokerage CSV

In bitbank’s データ screen, download 販売所 → 売買履歴 → 売買. Each order records a buy or sale for yen. The importer reads the order time in Japan time and uses the account and order ID to recognize overlapping downloads. The spread is included in the price. Each imported row carries a warning because the file omits the settled yen amount. Taxable multiplies the displayed quantity by the unit price, which can differ from the account statement when the displayed quantity was rounded. [Download instructions](https://support.bitbank.cc/hc/ja/articles/360038712134) · [bitbank's column definitions](https://github.com/bitbankinc/bitbank-lab-cli/blob/288c6bcfa46a6bb1fb737cecfb5d2e2903ae0ac5/cli/tax/import-csv/brokerage-columns.ts)

An identical repeated order in one file counts once. If rows disagree for the same order ID, each conflicting line receives a warning and the order is withheld from that import. Recurring purchases (定期購入) and exchange executions (取引所 約定履歴) use separate formats. Verification against a customer export is pending.

### bitbank exchange execution CSV

Choose **取引所 → 約定履歴** on bitbank’s data page. Extract the 14-column CSV from the ZIP and import it under the same Taxable account each time. The statement can mix spot fills and margin activity. Taxable imports the rows marked 現物 for yen-quoted pairs and reports the source line for unsupported rows. Individual fills on the same order retain their own execution IDs and Japan timestamps.

For a spot fill, the incurred and realized fee columns describe the same yen amount. Taxable checks that they agree and records a positive fee once. A negative fee reduces the yen paid on a buy or increases the yen received on a sale. Gross consideration comes from executed quantity multiplied by execution price. The format remains unverified pending an anonymized customer export. [bitbank export instructions](https://support.bitbank.cc/hc/ja/articles/360038712134) · [Worked execution statement](https://cryptolinc.com/blog/bitbank-pl-calculation)

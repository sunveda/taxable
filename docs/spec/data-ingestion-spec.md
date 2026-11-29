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
| Generic CSV | Upload of the [svdt canonical CSV](./canonical-csv.md) or an explicit mapping of source column names | Fallback for the long tail; saved mappings are reusable |
| Wallet address | Chain indexer (provider abstraction) | BTC (xpub/address), EVM chains, Solana in MVP |
| Broker tax forms | 1099-DA CSV/PDF | Stored as the **reported-figures** layer, not as ledger events |
| B2B push | Tax API batch import | Partner-provided events in the canonical schema |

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
- API and on-chain importers will emit the same `LedgerEvent`s.
- **Warnings** carry a line number and a code: `unknown_type`, `unsupported_type`, `invalid_number`, `invalid_timestamp`, `unrecognized_row`, `assumption`. A row is never dropped without one, except intentional skips (fiat deposits, internal moves), which are counted in `stats.skipped`.

On the web import form, **Preview CSV** reads the selected file on the device using the same decoder and importer as the upload. It shows the recognized format, encoding, parsed row counts, up to ten normalized transactions and every parser warning with its source line. Edit the file, account or format to discard the preview. **Import** saves the original file and checks for conflicts with existing ledger transactions.

### 3.1 Format verification policy
- `unverified` importers are built from public descriptions and synthetic fixtures. They must not be offered to users as "supported" until tested against anonymized real exports, which are then committed as fixtures.
- `verified` importers carry real-export fixtures. Any format change found in the wild becomes a new importer version (e.g. `…csv.v3`); old versions stay so older files still import.

### 3.2 Transfer matching
- Runs after all of a user's sources are imported.
- A withdrawal from account A matches a deposit into account B when all of these hold:
  - same asset;
  - the deposit's timestamp is between 30 min before and 72 h after the withdrawal's (exchanges stamp at different moments, so a deposit can appear slightly "early");
  - the deposit is ≤ the withdrawal, with a shortfall of at most 2% (the network fee).
- Withdrawals are processed in time order, and each takes the deposit closest in time (absolute gap, then smallest shortfall).
- Timestamps are parsed once; deposits are indexed per asset and sorted, so each withdrawal only scans its own window.
- The pair becomes one `transfer`, with the shortfall as its fee.
- Deposits with a user-stated basis are never matched.
- Unmatched rows stay external and appear in the engine's fix queue.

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
| Kraken | US | CSV (ledgers) | 🟡 implemented, unverified |
| Coincheck (業界標準フォーマット) | JP | CSV | 🟡 implemented, unverified |
| bitFlyer | JP | CSV (取引履歴) | 🟡 implemented, unverified |
| Coincheck 暗号資産報酬履歴 (staking) | JP | CSV | ⏳ format needed |
| Gemini, Robinhood Crypto, Crypto.com, Binance.US | US | CSV, then API | ⏳ |
| bitbank, GMO Coin, SBI VC Trade, bitTrade | JP | CSV (several may offer 業界標準フォーマット) | ⏳ |
| Exchange API sync (Coinbase, Kraken, bitFlyer) | US/JP | Read-only API keys (ADR-0014) | ⏳ |
| BTC, EVM (Ethereum, Base, Arbitrum, Optimism, Polygon), Solana | all | Address import via indexer | ⏳ |

## 7a. Kraken ledger specifics
- **Pending + credited rows.** Kraken lists a funding movement twice: pending (blank `txid`) and credited (with `txid`). A blank-`txid` deposit or withdrawal is skipped when the same `refid` has a credited row of the same type and asset. Without a credited twin it is imported, with an `assumption` warning.
- **Spot ↔ staking.** Rows on staking assets (`DOT.S`, `ETH2.S`, …) are internal. The spot-side withdrawal or deposit is paired with the closest staking row of the same quantity (≤ 2% apart, within 14 days) and skipped too, so staking never strips basis.

## 8. Japan-specific handling
- **Encoding:** files may be Shift_JIS. `decodeText` tries strict UTF-8 first, then Shift_JIS. Hermes lacks Shift_JIS, so mobile uploads are decoded server-side.
- **Time:** exports use JST without an offset. Importers attach `+09:00`; Japan has no DST.
- **Labels:** 取引種別 values vary by exchange. Importers decide what happened from structure (増加/減少 columns, signed quantities). Labels are used only to recognise income (ステーキング, 貸暗号資産, エアドロップ, 報酬 …). Anything else crypto-in-only becomes a deposit with unknown basis, for the user to review.
- **Values:** bitFlyer's 通貨1の対円レート gives a JPY value for received coins, used for income and deposits.
- **Industry standard format:** Coincheck's 業界標準フォーマット follows the JCBA reference format (2021). Other Japanese exchanges adopting it should be covered by the same importer once verified.

### Reuse an import column mapping

On **Import**, choose a CSV, enter the account, and select **Map CSV columns**. Map the timestamp and transaction type first, then the amounts, assets and other fields used by those transaction types. Use **Preview CSV** to inspect transactions and line-specific warnings before importing. If the export begins with account details or a report title, choose **Header row** from the first 15 nonempty CSV records. The selector displays the original line number and sample cells. Import starts after that header. Blank lines are skipped and a quoted field spanning multiple lines counts as one record. Warnings refer to the original file lines. Values follow the [canonical CSV rules](./canonical-csv.md). For a file with its own transaction labels, select **Add label**, enter the original text (for example `入金`) and choose the corresponding type (for example **Deposit**). The source field suggests custom labels from the first 50 data rows. You can also enter labels from later rows. Matching trims outer whitespace and preserves case. Standard type names retain their existing meanings. Unknown labels produce a warning on the original line. **Skip row** counts a matching row as skipped subject to the usual canonical validation. Re-importing skips does not delete previously imported ledger events.

Column and label mappings are saved together and can be reused when a later file contains only some of the original labels. The canonical parser validates the fields required for the chosen type, including both trade legs.

After import, choose **Reuse a previous mapping** with the next file. Column names may appear in a different order. A missing or repeated mapped name requires a correction. Each saved import records its mapping. The API keeps the original uploaded bytes and computes the file hash from those bytes.

API clients can post the original CSV to the existing imports endpoint with `importerId=svdt.mapped.v1` and the `X-SVDT-Column-Mapping` header. Percent-encode a JSON object such as `{"timestamp":"Time","type":"Action","received_asset":"Currency","received_quantity":"Units"}`. The import list returns the mapping under `columnMapping` for that user.

For custom transaction labels, use the same header with a version 2 object. For example, `{"version":2,"columns":{"timestamp":"Time","type":"Action","received_asset":"Asset","received_quantity":"Units"},"transactionTypes":[{"source":"入金","type":"deposit"}]}`. The 6,000-character limit applies to the whole percent-encoded header. Column-only mappings keep the original flat shape.


### Day-first and month-first dates in mapped files

Choose **Date order** when a source puts a four-digit year last. With **Day / month / year**, `03/04/2025 09:30` means 3 April. With **Month / day / year**, it means March 4. Both the transaction timestamp and the optional acquisition timestamp use this choice. The importer accepts slash or hyphen separators and requires a time. Year-first timestamps and explicit UTC offsets keep their existing interpretation. An invalid date receives a warning on its original line.

Preview the dates before importing. The reuse list shows the chosen order beside the filename. API clients can add `"dateOrder":"dmy"` or `"dateOrder":"mdy"` to the version 5 mapping fields and set `"version":6`. The default and earlier mappings accept year-first dates only.

### Timestamps without a zone in mapped files

Set **UTC offset for timestamps without a zone** to the offset used by the source export. For example, an unzoned `2025-01-01 00:05` from a Japanese exchange with `+09:00` becomes `2025-01-01T00:05:00+09:00`. Preview displays the interpreted transaction timestamp before saving. The same choice applies to an unzoned acquisition time (`acquired_at`). A value with its own offset retains it. For a region that observes daylight saving, supply offsets per row if the file spans a clock change.

The mapping defaults to UTC (`Z`). Previous mappings also reopen with UTC. A saved fixed offset appears beside the filename in the reuse list. Re-importing the same source rows into the same account with a corrected offset updates their times under the original event IDs.

API clients can send a version 3 definition in the same percent-encoded mapping header, for example `{"version":3,"columns":{"timestamp":"Time","type":"Action","received_asset":"Asset","received_quantity":"Amount"},"transactionTypes":[],"defaultOffset":"+09:00"}`. Supply `Z` or a signed `HH:MM` from `-14:00` through `+14:00`. The unknown offset `-00:00` is invalid as a default. Standard canonical CSV and exchange-specific importers keep their documented timestamp conventions.

### Semicolon and tab-separated source files

For a custom export, choose **Map CSV columns** and set **Column separator** to **Comma**, **Semicolon**, or **Tab** before selecting column names. Tab-separated files may use the `.tsv` extension. The preview and import use the selected separator for both the header and the data. Quoted fields can contain a separator, a line break, or a doubled quote. Set **Decimal mark** to **Period (1.25)** or **Comma (1,25)** for ungrouped quantities, fees, values and cost basis. A number that does not match the selected mark produces a warning on its source line.

A saved mapping restores its separator, decimal mark, column names, transaction labels and time offset. Mappings without a delimiter use commas. API clients can supply a version 4 mapping with the same fields as version 3 and a `delimiter` field. Its JSON value is `","`, `";"`, or `"\t"`. The optional `decimalMark` is `"."` (default) or `","`. Upload the original bytes as `text/csv` or `text/tab-separated-values`.

A version 5 mapping adds `headerRecord`, a 1-based integer between 1 and 15. Versions 1–4 use the first record. Reusing the mapping restores the selected record and checks its column names again. If a later export adds or removes preamble records, choose the new header position before importing. Explicit decimal marks follow the version 4 rules. Omitting the mark in version 5 uses standard CSV numbers for a comma-separated file and ungrouped period decimals for semicolon or tab.

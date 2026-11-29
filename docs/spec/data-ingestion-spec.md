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
| Generic CSV | Upload of the [svdt canonical CSV](./canonical-csv.md) (later: column-mapping UI) | Fallback for the long tail; saved mappings are reusable |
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
| Exchange API sync (Coinbase, Kraken, bitFlyer) | US/JP | Read-only API keys (ADR-0014) | Kraken manual sync is experimental (below). Hosted sync, Coinbase and bitFlyer are pending. |
| BTC, EVM (Ethereum, Base, Arbitrum, Optimism, Polygon), Solana | all | Address import via indexer | ⏳ |

## 7a. Kraken ledger specifics
- **Pending + credited rows.** Kraken lists a funding movement twice: pending (blank `txid`) and credited (with `txid`). A blank-`txid` deposit or withdrawal is skipped when the same `refid` has a credited row of the same type and asset. Without a credited twin it is imported, with an `assumption` warning.
- **Spot ↔ staking.** Rows on staking assets (`DOT.S`, `ETH2.S`, …) are internal. The spot-side withdrawal or deposit is paired with the closest staking row of the same quantity (≤ 2% apart, within 14 days) and skipped too, so staking never strips basis.

### Manual Kraken spot ledger sync (experimental)

Run the local command with a dedicated Kraken Spot API key that can query ledger entries and has unrestricted history dates. Supply the key and its base64 secret through the process environment as `KRAKEN_API_KEY` and `KRAKEN_API_SECRET`. The command checks permissions on every sync. Trading, funding writes and unrecognized permissions are rejected. It reads the default wallet account's currency ledger. [Kraken key permissions](https://docs.kraken.com/api-reference/account-data/get-api-key-info) · [Ledger history](https://docs.kraken.com/api-reference/account-data/get-ledgers-info)

```sh
pnpm --filter @svdt/api kraken:sync ~/taxable-data/kraken
```

The JSON result gives the path to a full-history Kraken CSV. Select that file in Taxable's Import page or send it to the existing CSV import API, using the same account name on each refresh. Review importer warnings. Re-importing updates events with matching IDs. Use the reconciliation command below to retire events absent from a later full-history snapshot. The web and HTTP import limit is 4 MiB. The local archive can hold larger histories.

Each sync stores original ledger response bytes by SHA-256 in a private local SQLite archive. The first sync follows all pages through a fixed end time. Later syncs refresh the interval beginning three days before the latest saved entry. Use `--full` to pick up older corrections. The key fingerprint binds each archive to one key. A replacement key needs a new directory. Use `--export-only` to regenerate the last committed CSV offline. A failed fetch leaves the last completed ledger available for export.

This command runs on demand. Hosted connections, encrypted credential storage and nightly scheduling are pending. Its parser and connector have been exercised with synthetic fixtures. Verification with an anonymized account export is pending. [Kraken request signing](https://docs.kraken.com/exchange/guides/rest/authentication)

### Reconcile a full-history Kraken snapshot

Run database migrations before using this operation. Set `SVDT_API_URL`, `SVDT_API_KEY` and `SVDT_USER_ID` for the Taxable tenant and user. Use the same account name previously used for that Kraken wallet. The chosen file becomes the complete Kraken currency ledger for that named account.

```sh
pnpm --filter @svdt/api kraken:reconcile spot "$snapshot"
pnpm --filter @svdt/api kraken:reconcile spot "$snapshot" --apply "$review_id"
```

The first command returns the new, corrected and retired event counts, exact before-and-after values, importer warnings and a review ID. A change in the source line number alone counts as unchanged. The preview shows up to 50 changes and warnings per page. Use `--offset 50` (then 100, etc.) to review further pages. Inspect warnings before applying, especially if the importer could not normalize a source row. Applying the displayed review ID imports the raw snapshot and updates the normalized ledger in one transaction. The API rejects a stale preview and returns the original receipt on retry, even if a later import has changed the ledger. To check which events are currently active after later imports, run a fresh preview.

The ordinary CSV upload remains additive. Reconciliation marks absent Kraken events retired, so future calculations and the transactions list exclude them. The original payloads and overrides remain available for audit. Re-importing an event reactivates it. Other accounts and other importers are outside the reconciliation scope.

The authenticated API accepts the original CSV bytes at `POST /v1/users/{userId}/imports/kraken-reconciliation?account=spot&sha256={digest}`. The digest is in the archive CSV filename. Omit `reviewId` for a preview or include it to apply. Read the saved receipt at `GET /v1/users/{userId}/imports/{importId}/kraken-reconciliation`. Its paginated changes link each corrected or retired ID to the prior source import. Both endpoints accept `offset` and `limit` (up to 100).

In the web app, open **Kraken reconciliation receipt** on the applied snapshot in import history. The receipt shows the historical change counts, apply time, review ID and snapshot digest. Page through changed transaction IDs and follow a previous source link to its original import history row.

## 8. Japan-specific handling
- **Encoding:** files may be Shift_JIS. `decodeText` tries strict UTF-8 first, then Shift_JIS. Hermes lacks Shift_JIS, so mobile uploads are decoded server-side.
- **Time:** exports use JST without an offset. Importers attach `+09:00`; Japan has no DST.
- **Labels:** 取引種別 values vary by exchange. Importers decide what happened from structure (増加/減少 columns, signed quantities). Labels are used only to recognise income (ステーキング, 貸暗号資産, エアドロップ, 報酬 …). Anything else crypto-in-only becomes a deposit with unknown basis, for the user to review.
- **Values:** bitFlyer's 通貨1の対円レート gives a JPY value for received coins, used for income and deposits.
- **Industry standard format:** Coincheck's 業界標準フォーマット follows the JCBA reference format (2021). Other Japanese exchanges adopting it should be covered by the same importer once verified.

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
- Deposits with an imported or active user-stated basis and withdrawals classified as sold or spent are excluded from matching. Revoking a correction makes its source eligible again if it otherwise qualifies. A confirmed own-wallet withdrawal can match a later import from the receiving account.
- Unmatched rows stay external and appear in the engine's fix queue.

## 4. On-chain decoding

- Use an indexer provider abstraction (e.g. a commercial indexer for EVM and Solana) behind an interface. This avoids lock-in and lets providers be swapped per chain.
- Decode known protocols (DEX swaps, LP, staking, bridges) via a **protocol registry**:
  - versioned data that maps contract addresses and event signatures to classification hints;
  - unknown contract interactions fall back to a generic decoding of balance deltas, with `unknown` classification and an issue.
- **Spam detection:**
  - Each user can allow or deny an exact EVM contract or Solana mint in Settings → Token receipt rules, or open the form from a ledger receipt. A deny rule excludes matching deposits and income across existing and future imports before transfer matching and valuation. The ledger shows the source receipt and lets the user include it individually. Settings retains a dated history of each change and removal, with its author. Resubmitting the current rule leaves that history unchanged.
  - Manual receipt treatments (include, exclude, stated basis, or income classification) take precedence over token rules. Trades, fees, withdrawals and same-symbol tokens on another chain retain their own treatment.
  - heuristics: unsolicited transfer, no liquidity, airdrop to many addresses;
  - spam is auto-classified `spam`, excluded from reports and pricing, and visible and reversible.
  - The transaction ledger also supports manual review. A user can exclude one incoming crypto receipt, inspect its original row and undo the correction. Other receipts of the same asset keep their existing treatment.

## 5. Asset identity

- Canonical `AssetId`:
  - on-chain assets: `chain:contract`;
  - exchange-native listings: `exchange:symbol`, mapped to a canonical asset where known.
- The canonical CSV accepts EVM ERC-20 contract IDs and Solana mint IDs on individual asset legs. See the [column definitions and example](./canonical-csv.md#chain-qualified-tokens).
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
| Crypto.com App Token Wallet | US | CSV | 🟡 implemented, unverified |
| Gemini, Robinhood Crypto, Binance.US | US | CSV, then API | ⏳ |
| bitbank brokerage (販売所 売買履歴) | JP | CSV | 🟡 implemented, unverified |
| bitbank exchange, GMO Coin, SBI VC Trade, bitTrade | JP | CSV (several may offer 業界標準フォーマット) | ⏳ |
| Exchange API sync (Coinbase, Kraken, bitFlyer) | US/JP | Read-only API keys (ADR-0014) | ⏳ |
| Bitcoin mainnet address | all | Confirmed Esplora history and offline snapshot | Implemented for one address per lookup |
| Bitcoin xpub, EVM (Ethereum, Base, Arbitrum, Optimism, Polygon), Solana | all | Address import via indexer | ⏳ |

The CSV upload response reports parsed source rows in `stats.imported` and new or updated ledger events in `upserted`. These counts can differ when one row produces multiple events, several rows produce one event, or a write is skipped. For each skipped write, `conflictDetails` returns the event ID, its source reference when available, and a reason. A later occurrence of the same ID within the file receives `duplicate_in_file`. An ID held by a different account receives `other_account`. The existing `conflicts` array lists the same IDs in the same order.

Import history records the saved count and skipped writes for each new upload. Re-importing the file creates a separate history entry and preserves the earlier result. Open the skipped-event count to see the original reasons and source lines. The API exposes them in pages at `GET /v1/users/{userId}/imports/{importId}/conflicts`. Earlier uploads have null save and conflict counts and no outcome resource. Reconstructing an old result from the current ledger would lose information about subsequent updates.

## 7a. Kraken ledger specifics
- **Pending + credited rows.** Kraken lists a funding movement twice: pending (blank `txid`) and credited (with `txid`). A blank-`txid` deposit or withdrawal is skipped when the same `refid` has a credited row of the same type and asset. Without a credited twin it is imported, with an `assumption` warning.
- **Spot ↔ staking.** Rows on staking assets (`DOT.S`, `ETH2.S`, …) are internal. The spot-side withdrawal or deposit is paired with the closest staking row of the same quantity (≤ 2% apart, within 14 days) and skipped too, so staking never strips basis.

### Crypto.com App Token Wallet CSV

Choose **Token Wallet** when exporting from the Crypto.com App. Taxable reads UTC timestamps, signed wallet movements, explicit two-leg purchases, sales and swaps, Crypto Earn interest, staking rewards and credited referral or Supercharger bonuses. Transfers between the App and Exchange import as movements for matching against the other account. Internal Earn, lockup and purchase-order reservation rows are skipped. Cash Wallet, Visa card statements and Exchange trade files are separate formats. [Crypto.com export instructions](https://help.crypto.com/en/articles/3438579-how-do-i-export-my-transaction-history-app)

Explicit fiat legs supply the actual payment or proceeds. Other valued legs use the native amount when available and fall back to a reported USD equivalent with a warning. A single-leg card purchase uses the native valuation as estimated cost and raises a warning to check the card charge. Unsupported kinds, including cashback, reversals and token migrations, return a source-line warning. Review them before using the report. The format has been exercised with public fixtures and still needs an anonymized customer export.

For an intact Token Wallet export, the importer groups dust entries by UTC timestamp. One CRO credit and up to five distinct asset debits become one swap per debit. For several debits, the importer splits the received CRO and its stated value in proportion to the debits’ reported USD amounts, falling back to a shared native currency. The credit line carries an allocation warning and each swap links all contributing lines. Ambiguous or unallocatable groups return a warning for each row. Use complete exports for each selected date range. If someone removes a debit from a multi-asset conversion, the remaining rows can look like a valid smaller conversion because the credit carries no constituent count. A single debit needs no estimated allocation and can retain exact quantities even when the statement rounds its fiat value to zero. [Crypto.com dust conversions](https://help.crypto.com/en/articles/3701820-how-to-convert-crypto-dust-into-cro)

### bitbank brokerage CSV

In bitbank’s データ screen, download 販売所 → 売買履歴 → 売買. Each order records a buy or sale for yen. The importer reads the order time in Japan time and uses the account and order ID to recognize overlapping downloads. The spread is included in the price. Each imported row carries a warning because the file omits the settled yen amount. Taxable multiplies the displayed quantity by the unit price, which can differ from the account statement when the displayed quantity was rounded. [Download instructions](https://support.bitbank.cc/hc/ja/articles/360038712134) · [bitbank's column definitions](https://github.com/bitbankinc/bitbank-lab-cli/blob/288c6bcfa46a6bb1fb737cecfb5d2e2903ae0ac5/cli/tax/import-csv/brokerage-columns.ts)

An identical repeated order in one file counts once. If rows disagree for the same order ID, each conflicting line receives a warning and the order is withheld from that import. Recurring purchases (定期購入) and exchange executions (取引所 約定履歴) use separate formats. Verification against a customer export is pending.

## 8. Japan-specific handling
- **Encoding:** files may be Shift_JIS. `decodeText` tries strict UTF-8 first, then Shift_JIS. Hermes lacks Shift_JIS, so mobile uploads are decoded server-side.
- **Time:** exports use JST without an offset. Importers attach `+09:00`; Japan has no DST.
- **Labels:** 取引種別 values vary by exchange. Importers decide what happened from structure (増加/減少 columns, signed quantities). Labels are used only to recognise income (ステーキング, 貸暗号資産, エアドロップ, 報酬 …). Anything else crypto-in-only becomes a deposit with unknown basis, for the user to review.
- **Values:** bitFlyer's 通貨1の対円レート gives a JPY value for received coins, used for income and deposits.
- **Industry standard format:** Coincheck's 業界標準フォーマット follows the JCBA reference format (2021). Other Japanese exchanges adopting it should be covered by the same importer once verified.

### Bitcoin mainnet address history

On the import page, enter a public Bitcoin mainnet address to request its confirmed history from Blockstream’s Esplora indexer. The browser sends the address directly to Blockstream. The preview can be downloaded as a Taxable snapshot or saved to a named account. A snapshot contains the original address statistics, transaction pages and both observed tip hashes. It can be uploaded again offline through the ordinary web or API CSV import. [Esplora API](https://github.com/Blockstream/esplora/blob/d75380589f2a0cbd6bdaf32547287b85bfdfa87a/API.md)

Each address is tracked separately. Outputs received from outside become deposits with unknown basis. When the address supplied every input, each outgoing output becomes a withdrawal and the miner fee becomes a separate event. Change returned to the same address remains in place. Importing a second address you own lets Taxable match both sides by transaction ID and output index. If both addresses share a ledger account, the coins keep their original tax lot. An exchange record without an on-chain output identifier can still use the usual time and quantity matching. Transactions with both owned and outside inputs require individual review because the chain does not attribute each payment or fee to a particular input. Each positive output from a coinbase transaction has a separate review warning with its output index, amount and a link to the saved ledger entry. Block rewards cannot be matched to an earlier withdrawal or assigned its basis. The user can record mining income from that ledger entry and undo the correction in the fix queue. Older receipts without output links can be regenerated by replaying the original snapshot.

Refreshes recheck the confirmed transaction count, funded and spent output counts and satoshi totals before saving. A different tip during collection, incomplete history or a snapshot that would silently drop previously saved events requires another lookup or reconciliation. The upload limit is 4 MiB. Mempool activity, extended public keys and automated chain-reorganization reconciliation remain open.

On the import page, **Compare Bitcoin snapshots** opens two downloaded Taxable snapshot CSVs locally. Choose the earlier file first and the file to compare it with second. Both must contain complete confirmed histories for the same mainnet address. The comparison shows added and missing transaction IDs, changed block confirmations and differences in the input, output or fee data used by the importer. Mixed-input and self-change transactions are included even when they produced no ledger events. Each changed entry shows the block, UTC time, total satoshis received and spent by the address, and the fee for the entire transaction. A new chain tip alone leaves the address transaction list unchanged. The comparison reads files from the browser and makes no ledger changes.

# svdt Canonical CSV (v1)

_Status: Stable v1 · Importer: `svdt.canonical.v1` (`packages/importers/src/formats/canonical.ts`)_

A documented, exchange-neutral CSV that any history can be converted into. It's the
fallback for exchanges we don't support yet, the target for partner exports (B2B), and
the format our own "export ledger" feature will write (gap G7: data ownership).

## Rules
- UTF-8, comma-separated, RFC 4180 quoting, first row is the header. Column order doesn't matter; unknown columns are ignored.
- `timestamp`: ISO-8601. An offset is recommended (`2025-01-02T10:00:00Z`, `2025-01-02T19:00:00+09:00`); if it's missing, UTC is assumed.
- **Quantities are positive.** The direction comes from the column (`sent_*` vs `received_*`).
- **Assets** are tickers (`BTC`, `ETH`, `USDC`). Common fiat currencies use their ISO code (`USD`, `JPY`, `NZD`, `MXN`; the list is `packages/importers/src/assets.ts`). Write any other fiat currency as `fiat:XXX` (e.g. `fiat:MNT`): some ISO codes are also crypto tickers, so a bare unknown code is read as crypto.
- `account` is optional; the account chosen at upload is the default.
- `id` is optional but recommended. Re-importing rows with the same `id` doesn't duplicate them. Without an `id`, a hash of the row's content is used.

## Columns

| Column | Used by | Meaning |
|---|---|---|
| `timestamp` | all | When it happened |
| `type` | all | `trade`, `transfer`, `income`, `fee`, `deposit`, `withdrawal`, `ignore` |
| `account` | all | Account the row belongs to (optional) |
| `sent_asset`, `sent_quantity` | trade, transfer, withdrawal | What left the account |
| `received_asset`, `received_quantity` | trade, income, deposit | What arrived |
| `fee_asset`, `fee_quantity` | trade, transfer, fee, withdrawal | Fee paid (separate from `sent_quantity`) |
| `sent_asset_id`, `received_asset_id`, `fee_asset_id` | any corresponding asset leg | Optional chain-qualified token ID. Takes precedence over the ticker for that leg. |
| `value`, `value_currency` | trade, income, deposit, withdrawal, fee | Market value of the received (or sent/fee) amount, if known |
| `to_account` | transfer | Destination account the user owns |
| `income_type` | income | `staking`, `mining`, `airdrop`, `interest`, `hard_fork`, `other` |
| `cost_basis`, `cost_basis_currency` | deposit | Original cost of coins arriving from outside, if known. Must not be negative |
| `acquired_at` | deposit | Original acquisition time, if known. Must not be later than `timestamp` |
| `id` | all | Stable row id (optional) |

### Chain-qualified tokens

When a wallet export supplies a chain and a contract or mint, put the full token identifier in the corresponding `*_asset_id` column. The ticker can be left empty. Quantities are in token units. The same contract address on two EVM chains represents two separate assets, and a qualified token is tracked separately from a bare ticker.

| Token | Identifier format | Import behavior |
|---|---|---|
| EVM ERC-20 | `eip155:<decimal chain ID>/erc20:0x<40 hex digits>` | Use up to 32 chain ID digits with no leading zeroes. Contract hex digits are stored in lowercase. |
| Solana fungible token | `solana:<32-character genesis hash prefix>/token:<base58 mint>` | The mint must decode to 32 bytes. The cluster prefix and mint retain their original case. |

Use a stable transaction `id` when changing a ticker, contract spelling or column layout between exports. Without one, canonical v1 derives the row ID from the original CSV cells.

The importer checks identifier syntax locally. An invalid or unsupported explicit ID produces a warning on its source line and skips that row. Token metadata and contract deployment require independent verification. See the [EVM asset namespace](https://namespaces.chainagnostic.org/eip155/caip19) and [Solana asset namespace](https://namespaces.chainagnostic.org/solana/caip19).

For example, this deposit uses the Solana mainnet USDC mint:

```csv
timestamp,type,received_asset,received_asset_id,received_quantity,id
2025-01-02T10:00:00Z,deposit,USDC,solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v,10,deposit-17
```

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

## Reimporting a Taxable ledger download

Rows marked `ledger_format=svdt-ledger-v1` carry Taxable's original importer event IDs. Select the original import account to update existing records and keep their saved corrections. If another account already owns an ID, the import reports a conflict. Standard canonical CSV rows continue to receive IDs in the account's canonical namespace.

For a marked archive, the reader restores the stored asset string, including case-sensitive Solana mints in older downloads. Explicit token-ID columns can also identify each leg. The reader decodes the archive's `apostrophe-v1` spreadsheet text and restores separate `sent_value` and `fee_value` valuations with their currencies. Source line numbers refer to the uploaded archive. The CSV restores source events. Corrections already attached to those events remain in the ledger.

A missing or unsupported source event ID produces a row warning. Use the original Bitcoin address snapshot for Bitcoin outpoint and coinbase metadata. Reconstructed transfer and tax-lot IDs are derived results.

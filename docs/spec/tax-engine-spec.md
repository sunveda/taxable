# Tax Engine Spec

_Status: Draft v0.2 · Last updated: 2026-10-12 · Implementation: `packages/tax-engine` v0.2.0 (see §13)_

The tax engine is the product. It is a **pure, deterministic library**
([ADR-0006](../adr/0006-tax-engine-pure-library.md)). It turns a normalized ledger plus a
jurisdiction rule pack ([ADR-0007](../adr/0007-jurisdiction-rule-packs.md)) into tax
results, with full provenance ([ADR-0012](../adr/0012-explainability-and-provenance.md)).

## 1. Pipeline

```
Raw imports ──► Normalize ──► Match transfers ──► Classify ──► Lot engine ──► Tax calc ──► Reports
 (immutable)    (canonical     (own-wallet         (taxable     (per wallet,   (rule pack)  (forms,
                 events)        moves, bridges)     meaning)     per method)                 exports)
      ▲                                                 │
      └──────────── user overrides (versioned, auditable) ◄──────── Fix queue
```

- Each stage is a pure function: `(inputs, config, ruleVersion) → outputs + provenance + issues`.
- Stages can be recomputed independently, and results are cached by content hash.

## 2. Canonical event model

Every source (exchange API, CSV, chain indexer, 1099-DA) is normalized into **ledger
events**.

**Two layers.**
- **Importer output (target design, below).** Importers emit raw multi-leg events with classification hints. The classifier (§3) resolves each one into one of the typed events the engine consumes.
- **Engine input (implemented in v0.1, `packages/domain/src/ledger.ts`).** A discriminated union with these kinds:
  - `trade`: buy, sell or swap, with an optional fee;
  - `transfer`: between your own accounts, with an optional network fee;
  - `income`: staking, mining, airdrop, interest, hard fork, other;
  - `fee`;
  - `external_deposit`: optional user-supplied basis and acquisition date;
  - `external_withdrawal`.

  Amounts are decimal strings. Timestamps must carry a UTC offset.

Importer output (target design):

```ts
type LedgerEvent = {
  id: EventId;                 // stable, derived from source + source row id
  accountId: AccountId;        // wallet or exchange account (the US "wallet" for per-wallet basis)
  timestamp: Instant;          // UTC, source precision preserved
  legs: Leg[];                 // one or more balance changes (multi-leg for swaps, LP, fees)
  sourceRef: SourceRef;        // pointer to raw row(s); never lost
  hints: ClassificationHint[]; // from importer: e.g. "staking_reward", "bridge_out"
};

type Leg = {
  asset: AssetId;              // canonical asset (chain + contract or exchange symbol mapping)
  quantity: Decimal;           // signed; + in, - out. Decimal, never float (ADR-0008)
  role: "principal" | "fee" | "rebate";
  fiatValue?: Money;           // if provided by source; otherwise priced later
};
```

## 3. Classification

Each event gets a **taxable meaning** from a closed set:

`acquire_purchase`, `dispose_sale`, `swap`, `transfer_self`, `transfer_in_external`,
`transfer_out_external`, `income_staking`, `income_mining`, `income_airdrop`,
`income_interest`, `income_other`, `gift_in`, `gift_out`, `fee_only`, `lp_deposit`,
`lp_withdraw`, `bridge_out`, `bridge_in`, `wrap`, `unwrap`, `margin_pnl`, `spam`,
`lost_stolen`, `unknown`.

- Every classification carries a **confidence** (0–1) and the **reason** (importer hint,
  heuristic id, user override).
- **How the rule pack uses classifications:** some are tax-neutral in some jurisdictions and
  taxable in others (e.g. `wrap`, `lp_deposit`). The classifier states *what happened*; the
  rule pack decides *what it means for tax*.
- **Unknowns are never silently dropped.** They become fix-queue issues.

### Mark a confirmed spam deposit

From engine 0.15.0, the writable Fix queue offers **Unsolicited deposit?** for a missing-basis deposit with no supplied value, acquisition date or cost basis. Review the original transaction, then explicitly confirm the account, asset and quantity. A missing basis alone never marks anything as spam. This is a manual ledger decision separate from experimental token labels in the Ethereum preview.

The append-only correction uses `type: "mark_spam"` and the original `accountId`, `asset`, `quantity` and `receivedAt` strings from the missing-basis evidence (`spamAccount` holds the account ID). It targets one event ID across report currencies. At write time the server checks the current deposit, monetary corrections and both report currencies under the ledger lock. It rejects matched transfers and full or partial returns from unconnected wallets. A stale or ineligible request returns HTTP 422 with `spam_conflict`.

Active exclusions skip valuation and lot creation. Spending remains visible, including any resulting shortfall. Every calculation checks the source again. Changed source details, a monetary correction in either currency, a match or returned coins can make an exclusion inapplicable. It can apply again if that conflict disappears. The ledger retains the import and the correction. Choose **Undo** in correction history to revoke it permanently. A saved calculation retains the inputs it used.

Choose **Review spam decisions** in correction history to see all manual flags in the current selection, including inactive decisions and their undo records. The number counts decisions, including those since revoked. Each status comes from the selected calculation. Switching history views keeps the transaction scope, issue filters and page. The issue list stays separate.

The live spam history separates **Applied in this calculation**, **Inactive** and **Status unavailable**. A flag without a calculation result matching both its correction and transaction IDs stays in the last group. Counts exclude undo records. A same-transaction undo appears alongside its flag even if the calculation has yet to process it. Only a confirmed undo links the records.

In a saved report’s figures, **Spam decisions applied when saved** shows only flags with a matching applied outcome for the same transaction and correction. **Other spam decisions** includes revoked, superseded, inapplicable and unverified flags. The lists count flags, excluding undo records. Open a decision to inspect its note, linked undo or archived source evidence when available. Later corrections cannot change this view.

### Year-end balances by lot

Engine 0.9.0 records `yearEnd.quantity` and `yearEnd.costBasis` on each lot still open in a FIFO, LIFO or HIFO pool after the last event through the report year. Both are exact decimal strings in the JSON response. The top-level lot quantities and costs still describe their original acquisition or transfer. A partial transfer can leave balances on both the source and destination lots. Fully consumed lots, lots replaced by opening positions and average-cost pools have no individual year-end fields. Older reports retain their original format.

From engine 0.10.0, `yearEnd.reductions` records the partial uses that reduced each still-open lot. The list follows engine order, including earlier years. Each entry carries the source event, timestamp, kind, units and cost removed and the remaining units and cost immediately after that use. Transfer fees and transfers can share an event ID. Transferred lots start their own list. Reductions in a parent wallet do not change the child lot after the split. An empty list means no reductions, while an absent list means the archive predates this detail. Report identities change with the engine version. Tax rules and year filtering are unchanged.

### Explicit lot selection for a trade

Engine 0.11.0 supports [specific lot identification](calculation-provenance.md#identify-lots-for-sales-and-swaps) when the rule pack enables it for the trade and report years. The draft US pack enables this mechanism under its existing `us.basis.methods` rule. The existing citations and rule dates are unchanged.

Each selection covers one sale or swap within one account and asset. The sum of positive decimal quantities must equal the trade quantity exactly. The engine validates distinct lot IDs, wallet membership and available units before consuming any selected part. Missing or future trades, synthetic transfer shortfalls and their descendants, and depleted lots fail the calculation. The choice does not change how fees, transfers or other trades select lots. Partial uses retain their proportional basis, remaining balance and position in the default queue. Each selected part creates its own disposal for a trade in the report year. The submitted order determines allocation of any division remainder. Input selections are scoped to one calculation and leave the ledger and overrides intact.

## 4. Transfer matching

- Matches `out` on account A with `in` on account B for the same asset within a configurable
  window and quantity tolerance (fees).
- Bridges match across assets via a bridge registry (e.g. ETH on L1 ↔ ETH on Arbitrum).
- Matched pairs carry their lots across accounts. US per-wallet basis moves with the lot.
- Engine 0.8.1 keeps the original lots when a recorded transfer has the same source and destination account. An attached fee follows the usual fee rules. If the principal exceeds that account’s recorded balance after the fee, the fix queue identifies the account and missing quantity. The principal leaves holdings and acquisition history intact, including when basis is pooled across accounts.
- With pooled basis, engine 0.8.2 checks the sending account’s recorded quantity before moving units to another account, including an unconnected wallet. A shortfall warning identifies the sender and uncovered quantity for that movement, after any transfer fee. The receiving account records the transfer and the pooled basis carries through.
- Unmatched outgoing transfers create an issue. The **default** suggestion is "transfer to
  external wallet you own (not imported)", because that is not a disposal. The issue's impact
  is the gain that would arise if it were a disposal.
- Coins treated as sent to the user's own wallet keep their basis: they move to a virtual
  "unconnected own wallets" account (`UNCONNECTED_WALLETS`). With per-user pools (Japan) they
  keep counting in the average cost. A later external deposit of the same asset with no
  user-supplied basis or acquisition date is treated as those coins returning, up to the
  quantity parked, and keeps their original basis and acquisition date. Any excess still gets
  `missing_basis`. A withdrawal classified as `spent` is a disposal and parks nothing.

## 5. Lot engine

- A **lot** = (account, asset, quantity, acquisition time, cost basis in reporting currency, provenance).
- Lots are tracked **per account** (required for the US from 2025). A jurisdiction may declare a
  `pooling` policy that aggregates lots (UK s.104, or pre-2025 US universal for historical
  years).
- Lot-selection methods are pluggable: `FIFO`, `LIFO`, `HIFO`, `SPEC_ID`, `UK_SHARE_POOLING`,
  `AVERAGE_COST`.
  - The rule pack declares which methods are allowed and which is the default.
- **Disposal output:**

  ```ts
  type Disposal = {
    eventId; accountId; asset; quantity; proceeds: Money; costBasis: Money;
    acquiredAt; disposedAt; holdingPeriod: "short" | "long" | RulePackDefined;
    lotsConsumed: { lotId; quantity; basis }[];
    ruleRefs: RuleRef[];      // which rule-pack rules produced this
  };
  ```

- **US safe harbor (Rev. Proc. 2024-28):**
  - a one-time allocation step at 2025-01-01;
  - stored as an immutable, user-signed allocation record;
  - recomputation never changes it.

## 6. Pricing (fiat valuation)

- A price oracle interface with sources ranked by priority:
  1. the source's own fiat value;
  2. exchange trade price at the timestamp;
  3. aggregator daily/minute candles.
- Every price used is recorded (source, timestamp, value) in provenance.
- Each disposal identifies the source of gross proceeds and, when a fee was charged, the source of selling costs. Each income row identifies its reported valuation source. Quote evidence includes the exact unit price, currency pair, source and timestamp. Corrections retain their override ID. An implied fee points to the trade valuation from which it was derived. Missing prices and rule-based zero income have separate explanations.
- Missing prices raise an issue whose impact is estimated from neighbouring prices.

## 7. Tax calculation

- The rule pack maps disposals and income events to **tax buckets**, for example:
  - US: short-term/long-term, ordinary income;
  - DE: taxable vs exempt by holding period, Freigrenze;
  - IN: VDA gains at flat rate, no loss set-off.
- **Estimated tax** is shown as a range only, and only when the user provides bracket inputs.
  The primary output is **gains and income per bucket**.

### 7.1 Report rounding
Engine figures are exact (ADR-0008). Summaries also carry figures rounded per the rule pack:
- **US:** each Form 8949 line is rounded, and `form8949Totals` (carried to Schedule D) is the sum of the rounded lines, so it always matches them. `shortTerm`/`longTerm` stay unrounded.
- **Japan:** `reported` gives 収入金額, 必要経費 and 雑所得 in whole yen (truncated). Each component is rounded first, and the income is derived from the rounded components.

### 7.2 History before a rule pack's first year
Activity older than a pack's first supported year (e.g. a 2013 purchase under the `jp` pack, which starts at 2014) is processed with the earliest supported rules. An `unsupported_history_year` issue with unknown impact flags it, because the basis it carries forward needs checking. A **tax year** outside the pack's range is still refused.

## 8. Fix queue (issue model)

```ts
type Issue = {
  id; kind: IssueKind;            // missing_basis, unmatched_transfer, unknown_classification, missing_price, negative_balance, 1099da_mismatch, ...
  eventIds: EventId[];
  asset: AssetId | null;
  impact: { min: Money; max: Money };  // change in taxable amount across plausible resolutions
  impactKnown: boolean;                // false when there is nothing to estimate from
  suggestedResolution?: { override; confidence: number; message; params }; // ready-to-apply override
  explanation: string;                 // plain language, i18n key + params
};
```

- The queue has three tiers:
  1. known, non-zero impact, sorted by `max(|impact.min|, |impact.max|)`;
  2. **unknown impact** (could be large, so never buried);
  3. known zero impact (informational).

  Ties break by tax year, then id.
- **Trade fees paid in crypto** are applied after the trade's acquisition, so a fee charged in the asset just received comes out of those units.
- **A fee paid in one of the trade's own assets** (e.g. bitFlyer charging BTC on a BTC purchase) is valued at the trade's own price when the fee states no value and no quote applies. It is the same instant and market, so no missing-price issue is raised.
- **Missing prices** are valued at 0 in every reported figure. For ranking only, impact is estimated from the nearest quote at any distance in time, or from the stated value via the nearest FX quote:
  - unpriced proceeds or taxable income: `{0, estimate}`;
  - unpriced purchase in another fiat (missing basis lowers later gains): `{−estimate, 0}`;
  - fees and non-taxable receipts: `{−estimate, +estimate}`.

  With no quote at all, the impact is unknown.
- **Suggested resolutions** are offered only where there is a defensible default. Each is a ready-to-apply override (§8.1), so accepting it is one tap:
  - `missing_price` → `set_unit_price` at the nearest quote. Confidence by the quote's distance in time: ≤ 1 day 0.8, ≤ 7 days 0.6, ≤ 30 days 0.4, else 0.2. None when there is no quote. On Overview and in the fix queue, the suggested price shows the quote date and time in the report’s time zone. The timestamp retains its original offset and precision in the HTML time element. Engine 0.8.0 also includes the reference quote’s source, asset, original unit price, reporting currency and timestamp in the suggestion. When a stated fiat value was converted, the UI labels the original exchange rate separately from the proposed price per asset.
  - `unmatched_withdrawal` → `classify_withdrawal: own_wallet` (§4's default), confidence 0.5.
  - None for `missing_basis`, `negative_balance` and the rest: only the user knows what they paid or what history is missing, and a guess could understate tax.
- Dust-level issues are auto-resolved with the default resolution and logged. _(Not built yet.)_

The overview links each issue type to the ranked Fix queue. Type counts include all issues for the calculation, even those beyond the three shown on the overview. Types appear in the order of their first ranked issue. The queue keeps these counts independent of its filters. A selected type with no remaining issues stays visible with a zero count. Unrecognized API types appear together under Other issues.

The current report links to issues by asset across all wallets, including assets with no remaining balance. Each issue counts once under its own exact asset ID or under No asset specified. The groups follow the first ranked occurrence. The Fix queue shows counts for the current scope before filtering and retains a selected asset at zero if its last issue disappears.

**Balance warnings by wallet** on the current report opens the Fix queue for the exact wallet recorded on a negative balance issue. Each warning counts once, in order of first appearance in the ranked queue. The wallet filter combines with the existing filters and transaction scope. Counts precede filtering and a selection stays visible at zero. **No wallet recorded** includes pool-level shortages and older warnings without a wallet. It excludes other issue types. No wallet is inferred from a transaction or import name.

Overview sums the larger absolute endpoint of each known impact range. Estimates can overlap and measure potential changes to taxable amounts. Unknown impacts are counted separately with a link to their own queue. With only unknown or review items, Overview displays their status instead of a numeric zero. A nonzero estimate below one cent or one yen uses a less-than label.

When a calculation includes older issues, the Fix queue offers **Issue year**. It uses the year recorded on each issue. Counts include the whole queue or the issues linked to the selected transaction, before other filters. The choice narrows the ranking before the top ten, 90% cutoff and paging. It leaves the report year and correction history unchanged. A year with no remaining issues stays selected with a zero count. **Clear issue year** returns to the first page across years and preserves the other filters.

In the Fix queue, **90% of estimated impact** selects the shortest list from the start of the same filtered ranking whose combined absolute estimates reach at least 90% of the matching total. The comparison uses unrounded amounts and retains engine order for ties. The list can span several pages. The share refers to the whole selection across pages. Unknown amounts have a separate link and neither they nor review-only items count toward the target. Estimates can overlap, so the share does not predict the effect of corrections.

The **10 largest estimates** view applies the current source, issue type, asset, wallet and suggestion filters first. It takes the first ten known nonzero estimates in engine order. When more remain, it shows the leading sum and its share of all matching nonzero estimates, rounded down to a tenth of a percent. This share describes the current ranking. It cannot predict how much uncertainty a correction will resolve. Links to all estimates and unknowns keep the other filters. The list recalculates after each correction.

The web Fix queue keeps the engine ranking when filtering by issue type, asset ID, potential impact or availability of a suggested fix. A known range with either endpoint away from zero counts as a nonzero estimate. Both endpoints must be zero for review only. Unknown impact remains separate even when the displayed range is zero. The queue shows up to 25 matches per page. Corrections and changes of year recalculate the list and move an out-of-range page to the last available page. These filters leave correction history, calculations and exports unchanged.

A transaction detail links to its issues in the selected calculation year and its correction history across years. When the current calculation matches a withdrawal and deposit, either source opens the same review for both sources and their derived transfer. One issue counts once even if it cites several of these IDs. No association is inferred from amounts, accounts, timestamps or ID prefixes. A missing calculation allows only exact-ID history. An unavailable history remains distinct from an empty history. The ordinary queue filters and pagination stay inside the selection. Clearing them preserves the transaction, while **Show all issues and corrections** returns to the full queue.

**Correcting a false match.** From a matched pair on the current report, choose **Review this match**. In a writable Fix queue, either source lets you record a spend on the withdrawal or the original basis of the deposit, even when there is no open issue. Use only a known correction. Entering zero explicitly records zero. Leaving proceeds blank classifies the withdrawal as spent in both currencies. The other movement remains eligible for a different match. The page follows the corrected transaction after saving. Undoing a correction makes that movement eligible again unless another decision protects it.

The forms require in-year match evidence, report provenance and the same engine version on the API and web app. Before saving, the web action recalculates and checks the report ID, currency, pair and exact source role. The web app sends the pair ID, reporting currency and the current report’s ledger and override digests to `POST /v1/users/{userId}/overrides/matched-transfer`. The API serializes imports and corrections for this user. Within the write transaction it checks both digests and matches the source again. A stale or incompatible choice returns `409 match_changed` without appending anything. Refresh the report to review the current pair. An older API cannot accept this route and the app never retries through the ordinary override endpoint. Archived reports stay unchanged. No manual unpair flag or inferred cost is added.

### 8.1 Overrides (ADR-0009)

`CalculationInput.overrides` is the override layer: `{ id, eventId, createdAt, author, note?, action }`, append-only. Amounts are in the report currency.

Engine 0.14.0 records `valueSource` on every separate fee expense. Fee proceeds and the expense retain the same valuation evidence when both appear. A fee included in a trade's basis or selling costs still has no separate expense. This extends the evidence in the calculation and changes its version and fingerprint. No amount or rule changes.

Engine 0.13.0 resolves active deposit basis and withdrawal decisions before matching transfers in reports and proposed sales. A valid zero basis or zero proceeds still protects its source. A price on an original movement does not set the price on a derived transfer fee. Price the transfer itself for that purpose. Confirming an own-wallet withdrawal remains compatible with a later match. The history preserves valid undos, superseded choices and report-currency exclusions on the original rows. Only the matched transfer affects inventory when two rows pair. Saved reports retain their original versions and IDs.

Engine 0.12.0 keeps the original `action.currency` (USD or JPY) on monetary corrections. The web app supplies it for unit prices, deposit basis and explicit withdrawal proceeds, including zero. Withdrawal classifications without explicit proceeds apply across reports even if an API client sends a currency. Suggested unit prices carry the currency of the proposed amount even when the source is an exchange rate. An amount in a different currency is excluded before choosing the latest correction for that report. History shows its original currency and `not_applicable` with reason `currency_mismatch`. No conversion occurs. The mismatch alone does not create an invalid-correction issue. Missing prices, missing basis and unresolved withdrawals still appear when applicable. An undo applies to its original correction in both reports.

Existing entries and older API submissions without a currency keep the prior interpretation in the current report currency. Their original currency cannot be inferred. The Fix queue and saved evidence flag these amounts in both languages. The accountant guide explains how to check the currency in `actionDetails` without changing the CSV layout. Deploy the API before the web app so the field survives validation.

| Action | Applies to | Effect |
|---|---|---|
| `set_unit_price { asset, unitPrice }` | any event holding that asset | Values every amount of that asset in the event (incl. fees). Resolves `missing_price`. |
| `set_cost_basis { costBasis, acquiredAt? }` | `external_deposit` | Sets basis and, optionally, the original acquisition date (holding period). Resolves `missing_basis`. |
| `classify_withdrawal { as: own_wallet }` | `external_withdrawal` | Confirms a move to the user's own wallet: not taxable; clears `unmatched_withdrawal`. |
| `classify_withdrawal { as: spent, proceeds? }` | `external_withdrawal` | A disposal (`kind: 'spend'`) at `proceeds` or market value; `missing_price` if neither. |
| `revoke { overrideId }` | same event as the target | Withdraws an earlier override. |

- The Fix queue displays the latest permitted acquisition day in the report time zone. A missing acquisition date with known basis requires a date. When entering missing basis, the date stays optional. Before saving a dated correction, the web action reads the exact original deposit in the current ledger. It rejects dates after receipt and keeps a same-day acquisition no later than the receipt instant. An unavailable or mismatched lookup prevents the write. The engine still checks the event at calculation time.
- Manual unit prices, cost basis and withdrawal proceeds accept non-negative decimals. An optional matching dollar or yen symbol may appear at either end. The form rejects a different symbol or a currency changed in another tab before saving an amount. Commas or spaces may separate groups of three digits in the integer part. The form flags malformed amounts before recording a correction. Blank withdrawal proceeds remain unspecified, while an explicit zero is recorded.
- In the web fix queue, a user can attach an optional note when applying a suggestion, entering a manual correction, or undoing a correction. Each note stays with its own history entry and appears in the full JSON ledger export.
- The Fix queue links each applied undo to the withdrawn correction and back, using the exact correction IDs and transaction ID. The current calculation must confirm both outcomes. An undo that appears only in a newer history read suppresses duplicate undo actions while it awaits calculation. Following a link keeps the current filters and does not submit a correction.
- **Latest active override wins** per target (event + action type, + asset for prices), ordered by `createdAt`; when timestamps tie, by position in the input list (the API passes insertion order). Earlier ones are `superseded`.
- An override that doesn't fit its event (wrong kind, negative amount, acquisition after receipt, …) is ignored, never takes the slot from a valid earlier one, and raises `invalid_override` (zero impact; the original issue still shows its own).
- An override whose event is gone (e.g. after re-import) raises `orphaned_override` with unknown impact; it is never silently dropped.
- `CalculationResult.overrides` reports every override's status: `applied`, `superseded`, `revoked`, `event_not_found` or `not_applicable` (with `reason`).
- **Negative balance** issues (sold more than acquired) are a major source of errors in
  incumbents. When the basis pool lacks units, their impact assumes zero basis until resolved.
- Engine 0.8.3 also checks the disposing wallet when the rule pack pools basis across accounts. The fix queue identifies units with pooled basis that the wallet’s recorded balance cannot cover. This warning has unknown impact and preserves the pooled cost and gain. Any units missing from the pool itself appear in the existing zero-basis warning. An earlier transfer into the disposing wallet can resolve the wallet warning.
- Engine 0.12.1 records the debited wallet in `params.accountId` and `account_basis_shortfall` in `params.reason` when a per-account basis pool is short. The accountant package carries both fields in `issues.csv`. Transfers use the sending account. Shared pool shortages remain unassigned and separate from physical wallet warnings. The calculation amounts and issue ranking are unchanged.

## 9. 1099-DA reconciliation (US)

- Import the broker's 1099-DA (CSV/PDF parse or broker API) as a separate **reported-figures** layer.
- Match each 1099-DA line to engine disposals by broker account, asset, date, and proceeds tolerance.
- Classify each line as one of:
  - `matched`;
  - `proceeds_mismatch`;
  - `basis_missing_noncovered`;
  - `basis_mismatch`;
  - `not_in_engine`;
  - `not_on_form`.
- Output: Form 8949 rows in the correct digital-asset box, with adjustment codes and amounts.
  The 2025 statement worksheet supports G/H/J/K and conditional code B proposals. Account-wide review assigns I/L after cross-statement matching and explicit confirmation for each lot. Other adjustment codes remain open.

### 2025 Form 8949 draft PDF

Open the saved US Schedule D review and choose **2025 Form 8949 draft PDF**. The link includes the number of pages. The download route verifies the saved calculation again. An incomplete assignment, calculation issue, unresolved statement line, pending confirmation or conditional basis correction blocks the whole PDF. Every disposal must appear exactly once. A grouped broker line can account for multiple disposals. An account sale marked reported must have coverage in the selected statement.

The draft uses the [2025 IRS Form 8949 layout](https://www.irs.gov/pub/irs-prior/f8949--2025.pdf). Each of G, H and I uses Part I. J, K and L use Part II. A page has one box and up to eleven rows. Each page totals its own displayed cents. Names and taxpayer numbers stay blank. A description can include the broker transaction ID. The PDF is for review only. Never submit it as an attachment. [TaxAct’s digital asset instructions](https://support.taxact.com/support/45387/form-1099-da-entering-transactions) describe a PDF workflow. No vendor upload or acceptance test is included.

Only printable ASCII descriptions of at most 60 characters and amounts fitting 14 characters including cents and sign are supported. No clipping, transliteration or additional rounding is applied. Use the existing printable worksheets to inspect unsupported values.

The server uses a static two-page template with no forms or scripts. To reproduce it from the exact IRS archive above, run `node apps/web/scripts/prepare-form-8949.mjs /path/to/f8949--2025.pdf` at the repository root. The preparation script verifies the original digest. The download route verifies the generated template digest before rendering. Neither the template preparation nor the PDF renderer sends report data to the IRS or a vendor.

### Schedule D digital asset subtotal PDF

For an eligible 2025 Form 8949 draft, the saved review also offers page 1 of [2025 Schedule D](https://www.irs.gov/pub/irs-prior/f1040sd--2025.pdf). This review copy transfers columns (d), (e) and (h) from the rounded Form 8949 page totals. Continuations of G, H, I, J, K and L accumulate on lines 1b, 2, 3, 8b, 9 and 10 respectively. No identifiers or transaction descriptions are added. Column (g) stays empty because adjustments block this export. A combined amount exceeding 15 characters or a failed totals check withholds the Schedule D file.

This covers only the digital assets in this saved report. Other sales, carryovers, overall net gains, identity fields and tax questions remain blank. A blank cell makes no assertion about a taxpayer’s other activity. There is no Part III calculation, upload or filing. To reproduce the static first page, use `node apps/web/scripts/prepare-form-8949.mjs /path/to/f1040sd--2025.pdf schedule-d` with the linked original.

## 10. Determinism and reproducibility

- **Same-instant ordering.** Events at the same timestamp are applied as: opening positions, then events that acquire units, then everything else, then by id. Exports often share a second between a buy and a sell and list rows newest-first, so file order and ids can't decide it.
- **Lots carry their rule citations** (`Lot.ruleRefs`, e.g. trade-fee capitalisation, income basis, Rev. Proc. 2024-28 safe harbor). Child lots created by transfers inherit them, and disposals include the consumed lot's citations.

- A report is identified by `hash(normalized ledger, overrides, engine version, rule-pack version, price snapshot)`.
- Re-running with the same hash must produce byte-identical output. The API publishes [calculation provenance and offline comparison](./calculation-provenance.md). CI pins a complete 2025 synthetic US calculation response.
- Rule-pack and engine upgrades never silently change a filed report. Old versions remain runnable, and users see a diff before accepting a recompute.

## 11. Performance targets

| Workload | Target |
|---|---|
| 2k events, full recompute | < 1 s on server, < 3 s on a mid-range phone |
| 100k events, full recompute | < 30 s on server (incremental recompute < 2 s) |
| B2B batch: 1M users × avg 200 events | horizontally parallel per user; overnight batch window |

If TypeScript can't meet these at scale, hot paths may move to Rust/WASM behind the same
interface. See [ADR-0003](../adr/0003-typescript-across-the-stack.md).

## 12. Testing

- **Golden scenarios per rule pack:** hand-computed by a tax professional, citing the legal source.
- **Property tests:**
  - quantity conservation (lots in = lots out + remaining);
  - basis conservation across transfers;
  - determinism.
- **Fuzzing of importers** with malformed CSVs.

## 13. Implementation status (v0.2.0)

| Area | Status |
|---|---|
| Typed event model, decimal arithmetic, local-date tax years | ✅ `packages/domain` |
| Rule packs `us` (2009–2026) and `jp` (2014–2027), with citations | ✅ `packages/rule-packs` (all rules `draft`) |
| Lot methods FIFO / LIFO / HIFO, per-account scope | ✅ |
| Average methods: moving average and total average (year-ahead average), per-user scope | ✅ |
| Transfers move lots (with parent→child provenance) under per-account scope; no-op under pooled scope | ✅ |
| Trade fees (basis / selling costs), crypto fees as disposals, deductible-expense flag | ✅ |
| Income at fair-market value or zero basis per rule pack | ✅ |
| Valuation: report-currency side → event value → price quote (≤ 24 h old) → FX-converted value | ✅ |
| Opening positions | The partner API supports [immutable ordinary opening balances](calculation-provenance.md#declare-lots-from-before-imported-history). The engine supports the US safe-harbor allocation with a mismatch check. The user-signed allocation workflow remains open. |
| Fix queue: missing price/basis, negative balance, unmatched withdrawal, invalid method, opening-position problems; ordered by impact | ✅ |
| Suggested resolutions (missing price, unmatched withdrawal) and override layer: price, basis, withdrawal classification, revoke; latest wins; orphaned/invalid overrides become issues | ✅ (overrides are engine input; storing them needs `apps/api`) |
| US summary (short/long buckets, ordinary income, Form 8949 lines) | ✅ (the selected-statement worksheet adds 2025 box assignments) |
| JP summary (雑所得: disposals + income − expenses; loss not offsettable) | ✅ |
| Golden scenarios + property tests (conservation, determinism) | ✅ `packages/tax-engine/test` |
| Transfer matching | ✅ `packages/importers` (`matchTransfers`, ADR-0017) |
| CSV importers: canonical, Coinbase, Kraken, Coincheck (業界標準), bitFlyer | ✅ `packages/importers` (all but canonical `unverified`) |
| Classifier and protocol registry (on-chain) | ⏳ |
| 1099-DA reconciliation | [Normalized statement CSV import and snapshot retrieval](./broker-statement-csv.md) implemented in the API. US calculations can compare a selected snapshot with ledger sales and lots. For 2025 the worksheet identifies G/H/J/K and previews basis corrections. Confirmed disposals absent from all received forms have a separate I/L worksheet. Other adjustment codes still require review. |
| Specific identification (user-chosen lots) | US sale and swap selections in the API and connected web report. Verified schedules can be replayed for the same year or carried into later reports. Broker verification remains external. |
| Japan separate taxation (2028+) | ⏳ (pack refuses those years) |
| Recompute caching, report hashing | Immutable user-scoped price snapshots, API report fingerprints, offline verification and saved-report comparison implemented. Server-side caching and historical engine execution remain open. |


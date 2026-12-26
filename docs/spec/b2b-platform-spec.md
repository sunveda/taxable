# B2B Platform Spec — Exchanges, Brokers, Wallets

_Status: Draft v0.1 · Last updated: 2026-10-12_

## 1. Why B2B buyers will pay

| Driver | Detail |
|---|---|
| **Mandatory reporting** | US 1099-DA (proceeds from 2025, basis from 2026); EU DAC8 from 2026; OECD CARF in 46+ jurisdictions. Every in-scope platform must comply. |
| **Support cost** | Users receiving their first 1099-DA (often with blank basis for transferred-in assets) will flood support. A tax center that explains the form cuts tickets. |
| **Retention and engagement** | Pre-trade tax preview and year-round tax position keep users on-platform. |
| **Incumbent gap** | Taxbit and CoinTracker's broker suite target Tier-1 exchanges via enterprise sales. Mid-size and regional exchanges are underserved: they need **self-serve onboarding, published pricing, and multi-regime compliance in one integration**. |

## 2. Products

### 2.1 Tax API (Phase 2 beta)
- REST + JSON, OpenAPI 3.1 spec, versioned (`/v1`). SDKs generated for TS, Python, Go.
- Endpoints (draft):
  - `POST /v1/users/{externalUserId}/events:batchImport`: push normalized or raw events.
  - `POST /v1/users/{id}/calculations`: run with `jurisdiction`, `taxYear`, `method`. Returns a calculation id.
  - `GET /v1/calculations/{id}`: buckets, disposals, income, issues.
  - `GET /v1/calculations/{id}/explain?path=...`: provenance graph for any figure.
  - `POST /v1/users/{id}/preview-disposal`: **pre-trade tax preview** ("selling 0.5 BTC now → est. gain $X, long-term").
  - `GET /v1/calculations/{id}/reports/{format}`: 8949 PDF, CSV, etc.
- To preview a fiat sale, submit `jurisdiction`, `accountId`, the ledger `asset`, a positive decimal `quantity`, total gross `proceeds`, `currency` (USD for US or JPY for Japan), and an ISO instant `asOf`. An optional `sellingFee` uses the same currency. Methods, time zone, opening-balance declaration and price snapshot use the calculation API's options. The result includes estimated gain, selling costs, cost basis, per-lot holding terms where applicable, and calculation issues. Each allocated lot carries the same lot ID as the calculation engine. Average-cost pools and a sale directly exceeding the available pool have a null lot ID. Units created to cover an earlier transfer shortfall retain their lot ID and zero basis. The affected allocations and the overall preview flag a basis shortfall even after further transfers.
- The preview includes eligible activity through the proposed instant, including existing sales at that instant. The web form accepts UTC sale times through millisecond precision, so two events within one minute can fall on opposite sides of the estimate. It uses current corrections and omits later transactions, opening positions and quotes. Subsequent purchases can change the full-year Japanese total-average result. The preview creates no transaction or saved report.
- An optional US `specificIdentifications` array uses the calculation API format. It selects lots for **recorded** sales and swaps through the proposed instant. The hypothetical sale uses the resulting inventory and the effective method. The response gives the number of replayed trades in `replayedTrades`. Missing, later, duplicate or unavailable selections reject the entire request with HTTP 422. A proposal cannot identify its own lots.
- To compare a US replay with the same proposed sale using the workspace method alone, set `compareWithoutSelections` to `true` along with `specificIdentifications`. The primary estimate still uses the submitted choices. Its optional `withoutSelections` field contains a second estimate with no lot selections on prior trades. Both use the same ledger read, instant, prices, opening balances and corrections. Missing or invalid selections reject the entire comparison with HTTP 422. The web form offers this option for verified saved schedules and shows the signed gain difference (with selections minus without), both cost bases, holding periods, allocations and issues. A dash in a holding period means there are no allocations for it. Neither estimate is saved.
- A year-end holding with positive crypto units links to the sale preview. The form starts with the ledger asset and, for an account-specific holding, the recorded account. For a pooled holding the user supplies the selling account. The user enters the proposed quantity and proceeds before requesting an estimate.
- Each estimate reports the tax year and time zone used for the proposed instant. `costBasisMethod` identifies the method applied to the sale asset after evaluating the per-asset election and jurisdiction rules, or null if unresolved. The web preview shows the local sale date and these calculation inputs. When a saved opening balance or price snapshot is selected, the form links to that selection.
- In the web preview, expand the estimated gain or loss on a sale allocation to see the gross proceeds, selling costs and cost basis for those units. The allocation and sale totals display the decimal amounts returned by the calculation engine in the reporting currency.
- Each preview issue includes its kind, asset, English message and string parameters for localization. The `sourceEventIds` array identifies recorded ledger entries for the issue. A matched transfer lists the withdrawal and deposit IDs in that order. An issue caused only by the proposed sale has an empty array. The web preview links to these entries, displays issues in the selected language and formats monetary amounts in the preview’s reporting currency.
- US previews include `holdingPeriodGains` with signed decimal totals for short-term, long-term and unknown holding periods. Each populated total includes its allocated selling fees. An empty category is null, while a populated category can total zero. Direct shortfalls and lots with no recorded acquisition date appear under `unknown`, including after transfers. An ambiguous lot reference also leaves the period unknown. A current acquisition-date correction can establish the period for an identifiable deposit. Japanese previews return null for the entire breakdown.
- Each preview allocation has an `acquisitionEventId`. For an identifiable US lot this points to the original purchase, swap, income or external deposit in the current ledger, including after transfers. The web preview links to that transaction and shows the acquisition date when recorded. An undated deposit can have a source link. Opening balances, shortfalls, ambiguous lot references and Japanese average-cost pools return null.
- Japanese previews include `averageBasis` on each allocation that consumes a pool. For moving average it records the quantity and cost in the pool immediately before the proposed sale. For total average it records the opening quantity and cost, acquisitions through the sale time and the resulting unit cost. In the web preview, expand the method name beside an allocation to inspect these figures. An uncovered quantity has no pool evidence.
- From the web overview, choose **Preview a sale** to estimate a fiat sale using the selected workspace method, price snapshot and opening balance. Enter the account and asset identifiers as they appear in the ledger. The form labels the sale time in UTC and shows the reporting currency beside the amounts. The sample workspace runs the same estimate on its local ledger.
- The saved-report explanation endpoint is `GET /v1/users/{userId}/calculations/{reportId}/explain?path=...`. Pass a zero-based JSON Pointer such as `/summary/form8949/0/gain`. It verifies the archived output and returns the exact stored decimal and unit, the selected row, its underlying disposal where applicable, its recorded lot ancestry and matched transfer legs, and citations available for the recorded rule-pack version. Missing lot references and basis shortfalls are identified as incomplete. A Japanese average-cost disposal carries its recorded pool inputs on the disposal row.
- Supported row fields include `proceeds`, `costBasis`, `gain`, `sellingCosts`, and `quantity` for disposals, `proceeds`, `costBasis`, and `gain` for Form 8949 lines, `value` and `quantity` for income and expenses, and `quantity` and `costBasis` for lots. Event IDs come from the archive. When the original import is recorded, `archivedSourceHref` opens the exact CSV header and rows from the first successful save of this report, with filename, import ID, and SHA-256. Older archives return a null archived link. Each `currentLedgerHref` opens the user's current imported event and source rows, which may change after re-import. An unsupported pointer returns 400, an absent report or row returns 404, and an unreadable or unverifiable archive returns 409. For a US Form 8949 part total, pass a path such as `/summary/form8949Totals/partII/gain`. The result compares the recorded total with the sum of that part’s rounded lines and provides up to 50 contributing line pointers per page. Each total echoes the zero-based `offset` (default 0), returns the count in `totalLines` and compares the full sum in `lineSum` with the recorded amount. Pass `nextOffset` as `offset` until it is null. Row requests reject an offset. For US ordinary income, `/summary/ordinaryIncome` links the unrounded total to receipts marked taxable in the archive. The explanation also shows the rounded reporting amount when the archive contains it. For Japanese reports, the income total (`/summary/incomeTotal`) includes only receipts marked taxable in the saved report. Open a recorded category, such as `/summary/income/staking`, to see just its taxable receipts. An absent category has no saved subtotal. The expense total (`/summary/expenses`) includes all saved expense rows. Both totals link to their contributing, unrounded values in archive order. For Japanese disposal totals, `/summary/disposals/{field}` accepts `proceeds`, `sellingCosts`, `costBasis` and `gain`. Each explanation compares the archived amount with the exact sum of the same field on its saved disposal rows and links to those figures in archive order. For US reports, use the same four fields under `/summary/shortTerm` or `/summary/longTerm` to trace the unrounded holding-period totals. These pointers preserve original disposal indices and use the holding period recorded in the archive. Other aggregate figure explanations remain planned.
- Idempotency keys on all writes. Webhooks for long-running jobs.

### 2.2 Embedded Tax Center (Phase 3)
- A white-label web component plus React/React Native packages. The same UI as our B2C app, themed by the partner.
- Runs on the partner's data by default. With user consent it can pull in the user's off-platform history (our B2C account), which fills in noncovered basis.

### 2.3 Broker Reporting Module (Phase 3)
- **US:** 1099-DA generation, recipient copies, IRS FIRE/IRIS e-file format, corrections, backup-withholding flags.
- **EU / OECD:** DAC8 and CARF data collection (TIN, self-certification flows), validation, and XML generation per the OECD schema.
- **Compliance dashboard:** filing status, reconciliation exceptions, missing-TIN users.

### 2.4 Basis Passport (Phase 2 download → Phase 3 network)
- **The problem:** an exchange that receives transferred-in crypto has no basis. The asset is "noncovered" (US) and the user's form shows blank basis.
- **The product:**
  - Our engine already knows the user's full lot history across platforms.
  - With **explicit user consent**, it issues a **signed basis statement** for specific lots being transferred: asset, quantity, acquisition date, basis, method, engine and rule version, and a hash of the provenance.
  - The receiving partner can verify the signature via API and use the statement to support user-facing tax displays and, where permitted, voluntary basis reporting.
- **Legal note:** this does not change an asset's covered or noncovered status. Partners decide how to use it under their own counsel's advice. Needs legal review before Phase 3.
- **Network effect:** each new partner makes the passport more valuable to users, and each user with a passport makes us more valuable to partners.

## 3. Multi-tenancy

- See [ADR-0011](../adr/0011-api-first-multi-tenant.md).
- Tenant = partner organization.
  - B2C users belong to the built-in "direct" tenant.
  - A person can link their direct account to partner identities only by explicit consent.
- Data isolation: row-level tenant ids enforced in the data-access layer plus Postgres RLS. Per-tenant encryption keys for PII.
- Rule packs are global; a tenant can pin a rule-pack version for its filing year.

## 4. Onboarding (self-serve target)

1. Sign up → sandbox API key → synthetic test data.
2. Upload a sample export → automatic mapping suggestions → verify parity on sample users.
3. Production keys after contract and DPA (data processing agreement).

## 5. SLAs (targets)
- API availability 99.9% (GA). Batch report generation for 1M users within 24 h.
- Data residency options: US, EU (needed for DAC8 customers).

## 6. Pricing hypothesis
- Self-serve: per active reporting user per year (published, tiered by volume).
- Enterprise: committed volume plus filing modules.
- Pre-trade preview: per 1k calls above an included quota.

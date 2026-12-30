import { draftBoxTotals, statementBoxTotals } from './draft-box-totals';
import { selectedBrokerSources } from '@svdt/domain';
import { correctionSourceRows } from '@svdt/tax-engine/report-provenance';
import type { ValuationSource } from '@svdt/tax-engine';
import {
  accountantTable,
  lotSchedules,
  brokerSourceSchedule,
  brokerStatementHistory,
  correctionSchedule,
  correctionSourceSchedule,
} from '@svdt/importers/accountant-csv';
import { strToU8, zip } from 'fflate';
import { statementFileStem, statementIdPattern, type Statement } from './broker-statements';
import type { Calculation } from './api-types';

function table<T>(rows: readonly T[], columns: readonly (keyof T & string)[]) {
  return strToU8(accountantTable(rows, columns));
}

// The summary has nested totals. Row schedules are exported separately.
function summaryAmounts(value: object, prefix = ''): { field: string; amount: string }[] {
  return Object.entries(value).flatMap(([key, item]: [string, unknown]) => {
    const field = prefix + key;
    if (typeof item === 'string' && /^-?\d+(?:\.\d+)?$/.test(item))
      return [{ field, amount: item }];
    if (item && typeof item === 'object' && !Array.isArray(item))
      return summaryAmounts(item, field + '.');
    return [];
  });
}

/** Keep the reported leg separate from the leg or FX pair used to value it. */
function valuationRow(
  record: { id: string; eventId: string; accountId: string; asset: string },
  field: 'proceeds' | 'sellingCosts' | 'incomeValue' | 'expenseValue',
  amount: string,
  currency: string,
  source?: ValuationSource,
) {
  const basis = source?.kind === 'trade_implied' ? source.from : source;
  const quote = basis && 'quote' in basis ? basis.quote : undefined;
  return {
    recordId: record.id,
    eventId: record.eventId,
    accountId: record.accountId,
    asset: record.asset,
    field,
    amount,
    currency,
    sourceKind: source?.kind ?? 'unrecorded',
    impliedFromKind: source?.kind === 'trade_implied' ? basis?.kind : undefined,
    valuedAsset: basis && 'asset' in basis ? basis.asset : undefined,
    unitPrice: basis?.kind === 'unit_price_override' ? basis.unitPrice : quote?.unitPrice,
    unitPriceCurrency: basis?.kind === 'unit_price_override' ? currency : quote?.currency,
    quoteAsset: quote?.asset,
    provider: quote?.source,
    quotedAt: quote?.timestamp,
    overrideId: basis && 'overrideId' in basis ? basis.overrideId : undefined,
  };
}

/** Build schedules from the supplied calculation and preserve its original JSON in the ZIP. */
export function accountantPackage(
  json: string,
  demo: boolean,
  statement?: Statement,
  worksheetStatements?: readonly Statement[],
  verifiedOriginals?: ReadonlyMap<string, Uint8Array>,
): Promise<Uint8Array<ArrayBuffer>> {
  const calc: Calculation = JSON.parse(json);
  const comparison = calc.reconciliation;
  if (
    statement &&
    (statement.id !== comparison?.statementId ||
      (comparison.statementSha256 !== undefined &&
        statement.sha256 !== comparison.statementSha256) ||
      statement.accountName !== comparison.accountName ||
      statement.taxYear !== calc.taxYear)
  ) {
    throw new Error('Broker snapshot does not match the selected calculation.');
  }
  const averageRows = calc.disposals.flatMap((d) => {
    const basis = d.averageBasis;
    const method = basis?.method ?? calc.methods[d.asset];
    if (method !== 'TOTAL_AVERAGE' && method !== 'MOVING_AVERAGE') return [];
    const annual = basis?.method === 'TOTAL_AVERAGE' ? basis : undefined;
    const moving = basis?.method === 'MOVING_AVERAGE' ? basis : undefined;
    return [
      {
        disposalId: d.id,
        eventId: d.eventId,
        accountId: d.accountId,
        asset: d.asset,
        disposedAt: d.disposedAt,
        currency: calc.reportingCurrency,
        method,
        quantity: d.quantity,
        costBasis: d.costBasis,
        evidenceStatus: d.basisShortfall ? 'shortfall' : basis ? 'recorded' : 'unrecorded',
        openingQuantity: annual?.openingQuantity,
        openingCost: annual?.openingCost,
        acquiredQuantity: annual?.acquiredQuantity,
        acquiredCost: annual?.acquiredCost,
        unitCost: annual?.unitCost,
        poolQuantity: moving?.poolQuantity,
        poolCost: moving?.poolCost,
      },
    ];
  });
  const ledgerLines = calc.summary.model === 'us_capital_gains' ? calc.summary.form8949 : undefined;
  const worksheetSources = worksheetStatements?.length ? selectedBrokerSources(calc) : undefined;
  const correctionSources = correctionSourceRows(calc);
  const schedules = lotSchedules(calc);
  const statementTotals = statementBoxTotals(comparison?.form8949Worksheet);
  const boxTotals = calc.unreportedSalesWorksheet
    ? draftBoxTotals(calc.unreportedSalesWorksheet.entries)
    : [];
  const readme = [
    'svdt accountant package v1 / 税理士向け資料',
    demo ? 'Demo / サンプルデータ' : 'Account report / アカウントのレポート',
    `Tax year / 対象年: ${calc.taxYear}`,
    `Currency / 通貨: ${calc.reportingCurrency}`,
    `Time zone / タイムゾーン: ${calc.timeZone}`,
    `Rule pack: ${calc.rulePack.id}@${calc.rulePack.version} (${calc.rulePack.status})`,
    `Engine: ${calc.engineVersion}`,
    `Report ID: ${calc.provenance?.reportId ?? 'unavailable / 旧形式'}`,
    `Open issues / 要確認事項: ${calc.issues.length}`,
    '',
    ...(schedules.identifications
      ? [
          'lot-identifications.csv lists the specific lots supplied for US trades. Match eventId and lotId to sale or swap rows for this year. Earlier selections affect the opening inventory. Check each reference against the original record.',
          'lot-identifications.csv は米国の取引で指定されたロットの一覧です。当年の売却・交換は eventId と lotId で照合してください。前年以前の指定は期首残高に影響します。参照番号を原本と照合してください。',
          '',
        ]
      : []),
    ...(calc.lots.some((lot) => lot.yearEnd)
      ? [
          'lots.csv records original amounts and the exact yearEndQuantity and yearEndCostBasis for open lots. Follow parentLotId to trace transfers.',
          'lots.csv の年末保有ロットには、当初の数量と取得費に加え、年末数量（yearEndQuantity）と年末取得費（yearEndCostBasis）が記録されます。移動元は parentLotId から確認できます。',
          '',
        ]
      : []),
    ...(schedules.reductions
      ? [
          'lot-reductions.csv shows each use of an open lot through year end, including earlier years. Match lotId to lots.csv. The remaining amounts follow each use.',
          'lot-reductions.csv では、年末保有ロットの前年以前を含む減少履歴と各処理後の残高を確認できます。lotId で lots.csv と照合してください。',
          '',
        ]
      : []),
    ...(verifiedOriginals
      ? [
          'originals/ contains the selected broker uploads as received. Match each broker-statement-<ID>.csv to its statement ID.',
          'originals/ には選択されたブローカー明細のアップロード原本が入っています。broker-statement-<ID>.csv の ID を明細 ID と照合してください。',
          '',
        ]
      : []),
    ...(statement
      ? [
          `Broker statement / ブローカー明細: ${statement.id}`,
          `Original upload SHA-256 / アップロード原本のSHA-256: ${statement.sha256}`,
          'broker-statement.json and broker-source-lines.csv contain the saved normalized statement figures.',
          'broker-statement.json と broker-source-lines.csv には保存済みの明細の正規化済みの値が含まれます。',
          '',
        ]
      : []),
    ...(worksheetStatements
      ? [
          'worksheet-statements.json contains the snapshots used by the account-wide worksheet. Match statementId and sourceLine in worksheet-source-lines.csv.',
          'worksheet-statements.json は口座全体のワークシートで使用した明細です。worksheet-source-lines.csv の statementId と sourceLine で照合できます。',
          '',
        ]
      : []),
    ...(!verifiedOriginals && (statement || worksheetStatements?.length)
      ? [
          'To check a broker statement, set snapshot_file to the extracted broker-statement.json or worksheet-statements.json. Set original_csv to the original upload and use the statement ID and CSV checksum retained with the upload.',
          'ブローカー明細の検証では、snapshot_file に展開した broker-statement.json または worksheet-statements.json、original_csv にアップロード原本を指定します。明細 ID と CSV のチェックサムにはアップロード時に控えた値を使用してください。',
          'pnpm --filter @svdt/api --silent report check-broker-statement "$snapshot_file" "$original_csv" "$statement_id" "$expected_csv_sha256"',
          '',
        ]
      : []),
    ...(calc.provenance?.format === 'svdt-calculation-v1' &&
    statement &&
    statementIdPattern.test(statement.id) &&
    verifiedOriginals?.has(statement.id)
      ? [
          'To verify the reconciliation, set package_dir to the extracted ZIP folder and expected_report_id to the report ID you retained separately. Run from the project root.',
          '明細の照合結果を検証するには、package_dir に ZIP の展開先、expected_report_id に別途控えたレポート ID を設定し、プロジェクトのルートで実行してください。',
          `pnpm --filter @svdt/api --silent report check-report-broker-statement "$package_dir/calculation.json" "$package_dir/broker-statement.json" "$package_dir/originals/${statementFileStem(statement.id, false)}.csv" "$expected_report_id" "${statement.id}" "$package_dir/broker-source-lines.csv"`,
          '',
        ]
      : []),
    ...(!verifiedOriginals &&
    calc.provenance?.format === 'svdt-calculation-v1' &&
    ((statement && comparison?.statementSha256) ||
      (worksheetStatements?.length &&
        calc.unreportedSalesWorksheet?.statementEvidence?.some((item) => item.replacedBy === null)))
      ? [
          'To check the broker upload against this saved calculation, use the report ID you retained separately and the selected statement ID. Run once per current statement with its original CSV.',
          '保存済みの計算結果と明細を照合するには、別途控えたレポート ID と対象の明細 ID を使用します。対象の明細ごとにアップロード原本を指定して実行してください。',
          'pnpm --filter @svdt/api --silent report check-report-broker-statement "$package_dir/calculation.json" "$snapshot_file" "$original_csv" "$expected_report_id" "$statement_id"',
          'To check the exported spreadsheet too, set source_schedule to broker-source-lines.csv for broker-statement.json or worksheet-source-lines.csv for worksheet-statements.json. Use the file from the extracted ZIP. The command compares every spreadsheet row with the snapshots and checks the original upload for the named statement.',
          '表計算用のCSVも検証する場合は、source_schedule に展開したZIP内のファイルを指定します。broker-statement.json には broker-source-lines.csv、worksheet-statements.json には worksheet-source-lines.csv を使用してください。CSVの全行をスナップショットと照合し、指定した明細の原本を検証します。',
          'pnpm --filter @svdt/api --silent report check-report-broker-statement "$package_dir/calculation.json" "$snapshot_file" "$original_csv" "$expected_report_id" "$statement_id" "$source_schedule"',
          '',
        ]
      : []),
    ...(!demo &&
    calc.provenance?.format === 'svdt-calculation-v1' &&
    worksheetSources &&
    worksheetStatements?.every(({ id }) => {
      const source = worksheetSources.get(id);
      return source?.sha256 && !source.conflict;
    })
      ? [
          ...(verifiedOriginals
            ? [
                'To verify every original in this worksheet, set package_dir to the extracted ZIP folder and expected_report_id to the report ID you retained separately.',
                'ワークシートの全原本を検証するには、package_dir に ZIP の展開先、expected_report_id に別途控えたレポート ID を指定してください。',
                'pnpm --filter @svdt/api --silent report check-report-broker-worksheet "$package_dir" "$package_dir/originals" "$expected_report_id"',
              ]
            : [
                'To verify the entire account worksheet at once, download every current worksheet original from Saved figures and evidence into originals_dir. Keep each download name (broker-statement-<ID>.csv). Set package_dir to the extracted ZIP folder and expected_report_id to the ID you retained separately.',
                '口座全体のワークシートを一括で検証するには、保存済みレポートの明細からワークシートで使用した各原本を originals_dir に保存します。ファイル名（broker-statement-<ID>.csv）はそのままにし、package_dir に ZIP の展開先、expected_report_id に別途控えたレポート ID を指定してください。',
                'pnpm --filter @svdt/api --silent report check-report-broker-worksheet "$package_dir" "$originals_dir" "$expected_report_id"',
              ]),
          '',
        ]
      : []),
    'calculation.json contains the complete report.',
    ...(calc.provenance?.format === 'svdt-calculation-v1'
      ? [
          'To verify calculation.json, extract the ZIP. From the project root, set package_dir to the extracted folder and expected_report_id to the report ID you retained separately. Run:',
          'calculation.json を検証するには ZIP を展開します。プロジェクトのルートで package_dir に展開先、expected_report_id に別途控えたレポート ID を設定し、次のコマンドを実行してください。',
          'pnpm --filter @svdt/api --silent report verify "$package_dir/calculation.json" "$expected_report_id"',
          'On success the command prints the report ID. / 検証に成功するとレポート ID が表示されます。',
          'Check the holdings, lots and recorded reductions against the saved calculation.',
          '保有残高、ロット、記録された減少履歴を保存済みの計算結果と照合します。',
          'pnpm --filter @svdt/api --silent report check-report-lots "$package_dir" "$expected_report_id"',
          'To verify the correction schedules, run this command on the extracted ZIP folder.',
          '修正内容と根拠の一覧を照合するには、ZIP の展開先を指定して次のコマンドを実行してください。',
          'pnpm --filter @svdt/api --silent report check-report-corrections "$package_dir" "$expected_report_id"',
        ]
      : [
          'Offline verification is unavailable for this report format. / この形式のレポートはオフラインで検証できません。',
        ]),
    ...(correctionSources.length
      ? [
          'In correction-sources.csv, join overrideId to overrides.csv. For each sourceEventId, sourceRole identifies a direct correction or the withdrawal or deposit supporting a transfer correction.',
          'correction-sources.csv の overrideId は overrides.csv の修正 ID に対応します。sourceEventId は元の取引 ID です。sourceRole は直接修正した取引（direct）、または振替の出金（withdrawal）・入金（deposit）を示します。',
        ]
      : []),
    ...(calc.overrides.length
      ? [
          'overrides.csv includes correction actions, authors, timestamps and optional notes. revokesOverrideId identifies the correction withdrawn. outside_report_scope means the target transaction could not be dated to this report year. unrecorded means a historical report saved only the outcome.',
          'For unit prices, cost basis and explicit proceeds, check currency in actionDetails. If it is missing, the report uses its own currency. Verify the amount against the source record. No conversion is implied.',
          'overrides.csv には修正内容、入力者、日時、任意のメモが含まれます。revokesOverrideId は取り消した修正の ID です。outside_report_scope は対象取引をこの年に特定できない場合、unrecorded は過去のレポートに処理結果のみが保存された場合を示します。',
          '単価、取得価額、入力した売却額は actionDetails の currency を確認してください。記録がない場合はレポートの通貨として扱います。換算は行いません。元の取引記録と金額を照合してください。',
        ]
      : []),
    ...(calc.transferMatches.length
      ? [
          'transfer-matches.csv shows both source IDs. If either side falls in the report year, recorded rows include both account movements and the fee inferred from their difference. Outside-year and historical ID-only rows leave those amounts blank.',
          'transfer-matches.csv には出金と入金の取引 ID が含まれます。いずれかが対象年内の場合、両方の口座・日時・数量と差額から推定した手数料を表示します。両方が対象年外の場合や、取引 ID のみを保存した旧形式では、数量欄は空です。',
        ]
      : []),
    'summary.csv uses the field names in the calculation summary. Amounts use the report currency.',
    'price-suggestions.csv lists proposed corrections from this calculation. issueId links to issues.csv. The original quote and provider are listed separately from the suggested price. Confidence is the engine’s estimate.',
    'disposals.csv shows gross proceeds and selling costs separately. issues.csv lists items to review.',
    'For balance warnings in issues.csv, balanceReason identifies the recorded cause, accountId identifies the affected wallet, and shortfallQuantity is the missing quantity in units of the asset. Blank fields have no recorded value.',
    'valuations.csv links each disposal, income and separate expense row to its recorded valuation, quote or correction. An unrecorded source means the report supplied no evidence for that field.',
    ...(ledgerLines
      ? [
          'form-8949-ledger-lines.csv contains the rounded ledger lines behind the Part I and II totals in summary.csv. Match disposalId to id in disposals.csv. Broker box assignments and adjustments belong to the separate broker worksheets.',
          'form-8949-ledger-lines.csv には summary.csv の Part I・II の合計に含まれる端数処理後の台帳明細を収録しています。disposalId は disposals.csv の id に対応します。ブローカー別の区分や調整は別のワークシートに記載されます。',
        ]
      : []),
    ...(averageRows.length
      ? [
          'average-basis.csv joins to disposals.csv by disposalId (id in disposals.csv). Annual inputs include all acquisitions for the year. Moving inputs are the pool immediately before the disposal. shortfall identifies uncovered units. unrecorded identifies an older row without pool evidence.',
          'average-basis.csv の disposalId は disposals.csv の id に対応します。総平均法は年初残高と年間取得分、移動平均法は譲渡直前の残高を示します。shortfall は残高不足、unrecorded は計算根拠が未記録であることを示します。',
        ]
      : []),
    'CSV timestamps retain their source offsets. Import identifiers and exact decimals as text in spreadsheets.',
    'Original imports and the full transaction ledger can be downloaded separately.',
    '',
    'calculation.json は計算結果の原本です。summary.csv の金額は上記の通貨で表示されます。',
    'price-suggestions.csv には、この計算で提示された価格修正案を記載しています。issueId は issues.csv に対応します。提案単価とは別に、参考価格と出典を記載しています。confidence はエンジンが算出した確信度です。',
    'disposals.csv の売却額と売却費用は別の列です。issues.csv には確認が必要な項目があります。',
    'issues.csv の残高警告では、balanceReason は記録された原因、accountId は対象ウォレット、shortfallQuantity は不足している資産の数量です。未記録の項目は空欄です。',
    '表計算ソフトでは識別子と高精度の数値を文字列として読み込んでください。',
    'valuations.csv では譲渡・所得・個別の経費の各金額と、使用した価格・為替・修正を照合できます。unrecorded は元のレポートに評価根拠の記録がないことを表します。',
    '元のインポートファイルと取引台帳は別途ダウンロードできます。',
    ...(statementTotals?.length
      ? [
          'draft-8949-subtotals.csv groups draft-8949-worksheet.csv by status and box in USD. Keep verify_basis_correction proposals separate until verified. Do not add these amounts to ledger totals.',
          'draft-8949-subtotals.csv は草案を状態と区分ごとに米ドルで集計しています。取得原価の修正案は確認が必要です。台帳の合計に加算しないでください。',
        ]
      : []),
    ...(boxTotals?.length
      ? [
          'unreported-draft-totals.csv sums only confirmed rows from unreported-sales-worksheet.csv by box, in USD. These amounts are already part of the ledger.',
          'unreported-draft-totals.csv は unreported-sales-worksheet.csv の確認済みの草案のみを区分別に集計した米ドル建ての金額です。台帳に含まれるため重複計上しないでください。',
        ]
      : []),
    ...(calc.unreportedSalesWorksheet?.statementEvidence
      ? [
          '',
          'broker-statement-evidence.csv lists each reviewed upload and its SHA-256. A blank replacedBy identifies a current statement.',
          'broker-statement-evidence.csv には確認した明細のIDと原本のSHA-256が含まれます。replacedBy が空欄の行は照合対象の明細です。',
          ...(!demo && calc.provenance?.format === 'svdt-calculation-v1'
            ? [
                'To verify the correction history, set package_dir to the extracted folder and expected_report_id to the report ID you retained separately. Use the CSV directly from the ZIP.',
                '訂正履歴を照合するには、package_dir に ZIP の展開先、expected_report_id に別途控えたレポート ID を設定し、展開した CSV をそのまま使用してください。',
                'pnpm --filter @svdt/api --silent report check-report-broker-history "$package_dir/calculation.json" "$package_dir/broker-statement-evidence.csv" "$expected_report_id"',
              ]
            : []),
        ]
      : []),
  ].join('\n');
  const files: Record<string, Uint8Array> = {
    'README.txt': strToU8(readme + '\n'),
    'calculation.json': strToU8(json),
    'summary.csv': table(summaryAmounts(calc.summary), ['field', 'amount']),
    'disposals.csv': table(calc.disposals, [
      'id',
      'eventId',
      'kind',
      'accountId',
      'asset',
      'quantity',
      'acquiredAt',
      'disposedAt',
      'proceeds',
      'sellingCosts',
      'costBasis',
      'gain',
      'term',
      'lotId',
      'basisShortfall',
      'ruleRefs',
    ]),
    'income.csv': table(calc.income, [
      'id',
      'eventId',
      'accountId',
      'asset',
      'quantity',
      'incomeType',
      'receivedAt',
      'taxable',
      'value',
      'ruleRefs',
    ]),
    'valuations.csv': table(
      [
        ...calc.disposals.flatMap((d) => [
          valuationRow(d, 'proceeds', d.proceeds, calc.reportingCurrency, d.proceedsSource),
          valuationRow(
            d,
            'sellingCosts',
            d.sellingCosts,
            calc.reportingCurrency,
            d.sellingCostsSource,
          ),
        ]),
        ...calc.income.map((i) =>
          valuationRow(i, 'incomeValue', i.value, calc.reportingCurrency, i.valueSource),
        ),
        ...calc.expenses.map((e) =>
          valuationRow(e, 'expenseValue', e.value, calc.reportingCurrency, e.valueSource),
        ),
      ],
      [
        'recordId',
        'eventId',
        'accountId',
        'asset',
        'field',
        'amount',
        'currency',
        'sourceKind',
        'impliedFromKind',
        'valuedAsset',
        'unitPrice',
        'unitPriceCurrency',
        'quoteAsset',
        'provider',
        'quotedAt',
        'overrideId',
      ],
    ),
    'expenses.csv': table(calc.expenses, [
      'id',
      'eventId',
      'accountId',
      'asset',
      'quantity',
      'paidAt',
      'value',
      'ruleRefs',
    ]),
    'holdings.csv': strToU8(schedules.holdings),
    'lots.csv': strToU8(schedules.lots),
    ...(schedules.identifications
      ? { 'lot-identifications.csv': strToU8(schedules.identifications) }
      : {}),
    ...(schedules.reductions ? { 'lot-reductions.csv': strToU8(schedules.reductions) } : {}),
    'price-suggestions.csv': table(
      calc.issues.flatMap(({ id, suggestedResolution }) => {
        if (suggestedResolution?.override.action.type !== 'set_unit_price') return [];
        const { override, referenceQuote: quote, confidence, params } = suggestedResolution;
        const action = suggestedResolution.override.action;
        return [
          {
            issueId: id,
            eventId: override.eventId,
            asset: action.asset,
            suggestedUnitPrice: action.unitPrice,
            currency: calc.reportingCurrency,
            confidence,
            quoteEvidence: !quote
              ? 'unrecorded'
              : quote.asset === action.asset
                ? 'direct_quote'
                : 'exchange_rate',
            quoteAsset: quote?.asset,
            quoteUnitPrice: quote?.unitPrice,
            quoteCurrency: quote?.currency,
            provider: quote?.source,
            quotedAt: quote?.timestamp ?? params?.['quotedAt'],
          },
        ];
      }),
      [
        'issueId',
        'eventId',
        'asset',
        'suggestedUnitPrice',
        'currency',
        'confidence',
        'quoteEvidence',
        'quoteAsset',
        'quoteUnitPrice',
        'quoteCurrency',
        'provider',
        'quotedAt',
      ],
    ),
    'issues.csv': table(
      calc.issues.map((i) => {
        const balance = i.kind === 'negative_balance' ? i.params : undefined;
        return {
          ...i,
          impactMin: i.impactKnown ? i.impact.min : null,
          impactMax: i.impactKnown ? i.impact.max : null,
          matchedTransferId: i.kind === 'orphaned_override' ? i.params['transferId'] : undefined,
          balanceReason: balance?.['reason'],
          accountId: balance?.['accountId'],
          shortfallQuantity: balance?.['shortfall'],
        };
      }),
      [
        'id',
        'kind',
        'eventIds',
        'asset',
        'taxYear',
        'message',
        'impactKnown',
        'impactMin',
        'impactMax',
        'balanceReason',
        'accountId',
        'shortfallQuantity',
        'matchedTransferId',
      ],
    ),
    'overrides.csv': strToU8(correctionSchedule(calc)),
    ...(correctionSources.length && {
      'correction-sources.csv': strToU8(correctionSourceSchedule(correctionSources)),
    }),
    'transfer-matches.csv': table(
      calc.transferMatches.map(({ evidence, ...ids }) => ({
        ...ids,
        evidenceStatus: evidence
          ? 'recorded'
          : evidence === null
            ? 'outside_report_year'
            : 'unrecorded',
        ...evidence,
      })),
      [
        'transferId',
        'withdrawalId',
        'depositId',
        'evidenceStatus',
        'asset',
        'fromAccountId',
        'toAccountId',
        'withdrawnAt',
        'depositedAt',
        'sentQuantity',
        'receivedQuantity',
        'feeQuantity',
      ],
    ),
  };
  if (verifiedOriginals) {
    for (const [id, bytes] of verifiedOriginals) {
      files[`originals/${statementFileStem(id, false)}.csv`] = bytes;
    }
  }
  if (ledgerLines) {
    files['form-8949-ledger-lines.csv'] = table(ledgerLines, [
      'disposalId',
      'part',
      'description',
      'dateAcquired',
      'dateSold',
      'proceeds',
      'costBasis',
      'gain',
    ]);
  }
  if (averageRows.length) {
    files['average-basis.csv'] = table(averageRows, [
      'disposalId',
      'eventId',
      'accountId',
      'asset',
      'disposedAt',
      'currency',
      'method',
      'quantity',
      'costBasis',
      'evidenceStatus',
      'openingQuantity',
      'openingCost',
      'acquiredQuantity',
      'acquiredCost',
      'unitCost',
      'poolQuantity',
      'poolCost',
    ]);
  }
  if (statement) {
    files['broker-statement.json'] = strToU8(JSON.stringify(statement));
    files['broker-source-lines.csv'] = strToU8(brokerSourceSchedule(statement));
  }
  if (worksheetStatements) {
    files['worksheet-statements.json'] = strToU8(JSON.stringify(worksheetStatements));
    files['worksheet-source-lines.csv'] = strToU8(brokerSourceSchedule(worksheetStatements));
  }
  if (comparison) {
    files['broker-comparison.csv'] = table(comparison.lines, [
      'sourceLine',
      'statuses',
      'disposalIds',
      'engineProceeds',
      'engineBasis',
      'proceedsDifference',
      'basisDifference',
    ]);
    files['unpaired-disposals.csv'] = table(comparison.unpairedDisposals, ['disposalId', 'status']);
    const worksheet = comparison.form8949Worksheet;
    if (worksheet?.status === 'available') {
      if (statementTotals?.length) {
        files['draft-8949-subtotals.csv'] = table(
          statementTotals.map((row) => ({ statementId: comparison.statementId, ...row })),
          ['statementId', 'status', 'box', 'rows', 'proceeds', 'costBasis', 'adjustment', 'gain'],
        );
      }
      const entries = worksheet.entries.map((row) => {
        const columns = row.status === 'needs_review' ? undefined : row.columns;
        return {
          sourceLine: row.sourceLine,
          status: row.status,
          reason: row.status === 'needs_review' ? row.reason : null,
          box: columns?.box,
          description: columns?.description,
          dateAcquired: columns?.dateAcquired,
          dateSold: columns?.dateSold,
          proceeds: columns?.proceeds,
          costBasis: columns?.costBasis,
          adjustmentCode: columns?.adjustmentCode,
          adjustment: columns?.adjustment,
          gain: columns?.gain,
        };
      });
      files['draft-8949-worksheet.csv'] = table(entries, [
        'sourceLine',
        'status',
        'reason',
        'box',
        'description',
        'dateAcquired',
        'dateSold',
        'proceeds',
        'costBasis',
        'adjustmentCode',
        'adjustment',
        'gain',
      ]);
    }
  }
  const unreported = calc.unreportedSalesWorksheet;
  if (unreported) {
    if (boxTotals?.length) {
      files['unreported-draft-totals.csv'] = table(
        boxTotals.map((total) => ({ accountName: unreported.accountName, ...total })),
        ['accountName', 'box', 'rows', 'proceeds', 'costBasis', 'gain'],
      );
    }
    if (unreported.statementEvidence) {
      files['broker-statement-evidence.csv'] = strToU8(
        brokerStatementHistory(unreported.statementEvidence),
      );
    }
    const entries = unreported.entries.map((row) => ({
      accountName: unreported.accountName,
      disposalId: row.disposalId,
      status: row.status,
      reason: row.status === 'needs_review' ? row.reason : null,
      ...(row.status === 'draft' ? row.columns : {}),
    }));
    files['unreported-sales-worksheet.csv'] = table(entries, [
      'accountName',
      'disposalId',
      'status',
      'reason',
      'box',
      'description',
      'dateAcquired',
      'dateSold',
      'proceeds',
      'costBasis',
      'adjustmentCode',
      'adjustment',
      'gain',
    ]);
  }
  return new Promise((resolve, reject) => {
    zip(files, { level: 1 }, (err, bytes) => {
      if (err) reject(err);
      else resolve(bytes);
    });
  });
}

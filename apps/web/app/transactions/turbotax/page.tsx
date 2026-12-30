import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getSession } from '../../../lib/session';
import { getBackend } from '../../../lib/backend';
import { ApiError } from '../../../lib/api-types';
import { previewActivity } from './activity';
import { Download } from './download';

export const metadata = { title: 'TurboTax CSV' };

export default async function Activity({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const { account } = params;
  if (
    typeof account !== 'string' ||
    !account.trim() ||
    account.includes('\0') ||
    Object.keys(params).length !== 1
  )
    notFound();
  const session = await getSession();
  const ja = session.lang === 'ja';
  const backend = getBackend();
  let result;
  try {
    const file = await backend.exportLedger(session.userId, 'json', { account });
    result = file.ok ? previewActivity(await file.json(), account) : null;
  } catch (error) {
    if (!(error instanceof ApiError || error instanceof SyntaxError)) throw error;
    result = null;
  }
  const reasons = ja
    ? {
        time: '秒単位の UTC に正確に変換できません。',
        amount: '金額や数量が正の数でないか、小数点以下 8 桁に収まりません。',
        symbol: '米ドルと英大文字で始まる英数字の暗号資産コードのみ対応しています。',
        kind: 'この取引は自動変換できません。口座間の振替には別々の入出金記録が必要です。',
        wallet: '同じ取引元口座に複数のウォレットがあります。',
      }
    : {
        time: 'The timestamp cannot be represented in whole UTC seconds.',
        amount: 'Amounts must be positive with at most eight decimal places.',
        symbol:
          'Use USD or a crypto ticker starting with a letter and containing only uppercase letters and digits.',
        kind: 'This activity has no direct mapping. Internal transfers need separate deposits and withdrawals.',
        wallet: 'This source contains more than one wallet.',
      };
  return (
    <>
      <Link href={{ pathname: '/transactions', query: { account } }}>
        {ja ? '口座の取引に戻る' : 'Back to account transactions'}
      </Link>
      <h1>{ja ? 'TurboTax 用の取引履歴' : 'TurboTax activity preview'}</h1>
      <section className="card">
        <h2 style={{ overflowWrap: 'anywhere' }}>{account}</h2>
        <p>
          {ja
            ? 'この口座の全期間の取引履歴です。損益、修正内容、取得原価、識別子は含まれません。データは TurboTax に送信されません。'
            : 'Includes active transactions for this account across all years. Gains, overrides, basis and identifiers are excluded. Nothing is sent to TurboTax.'}
        </p>
        {!result ? (
          <p className="notice warn">
            {ja
              ? 'この口座の取引履歴を確認できませんでした。'
              : 'Could not verify this account’s activity.'}
          </p>
        ) : !result.count ? (
          <p>{ja ? '取引がありません。' : 'No transactions for this account.'}</p>
        ) : (
          <>
            <p>
              {ja ? '取引件数' : 'Transactions'} · {result.count}
            </p>
            {result.issues.length > 0 ? (
              <>
                <p className="notice warn">
                  {ja
                    ? '確認が必要な取引があるため、CSV は作成されません。'
                    : 'No CSV was created. Review the flagged transactions.'}
                </p>
                <h3>
                  {ja ? '要確認' : 'Needs review'} · {result.issues.length}
                </h3>
                <ol>
                  {result.issues.map(({ id, reason }) => (
                    <li key={id} style={{ overflowWrap: 'anywhere' }}>
                      <Link
                        prefetch={false}
                        href={{ pathname: '/transactions', query: { account, eventId: id } }}
                      >
                        {id}
                      </Link>{' '}
                      — {reasons[reason]}
                    </li>
                  ))}
                </ol>
              </>
            ) : null}
            {result.csv && (
              <>
                <p>
                  {ja
                    ? '先頭の最大 5 件を表示しています。米ドル建ての売買では、米ドル手数料を購入額に加算し、売却額から差し引きます。その他の時価は空欄です。'
                    : 'Showing up to five rows. USD market values include USD fees added to buys or deducted from sales. Other market values are blank.'}
                </p>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        {[
                          'UTC',
                          ...(ja
                            ? ['種類', '送付', '受取', '手数料', '時価（USD）']
                            : ['Type', 'Sent', 'Received', 'Fee', 'Market value (USD)']),
                        ].map((title) => (
                          <th key={title} scope="col">
                            {title}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {result.sample.map(
                        ([time, type, sent, s, received, r, fee, f, , value], i) => (
                          <tr key={i}>
                            <td>{time}</td>
                            <td>{type}</td>
                            <td>
                              {s} {sent}
                            </td>
                            <td>
                              {r} {received}
                            </td>
                            <td>
                              {f} {fee}
                            </td>
                            <td>{value}</td>
                          </tr>
                        ),
                      )}
                    </tbody>
                  </table>
                </div>
                <p>
                  {ja
                    ? '取引元が 1 つであることと、未取込であることを確認してください。TurboTax での取込は未検証です。'
                    : 'Check that this is one source and you haven’t already imported it. Acceptance by TurboTax is unverified.'}
                </p>
                <Download
                  csv={result.csv}
                  demo={backend.mode === 'demo'}
                  label={ja ? '取引履歴 CSV をダウンロード' : 'Download activity CSV'}
                />
              </>
            )}
          </>
        )}
        <p className="small">
          <a
            href="https://ttlc.intuit.com/turbotax-support/en-us/help-article/cryptocurrency/create-csv-file-unsupported-source/L1yhp71Nt_US_en_US"
            referrerPolicy="no-referrer"
          >
            {ja
              ? 'Intuit の CSV 作成手順（英語）'
              : 'Intuit’s instructions for unsupported sources'}
          </a>
        </p>
      </section>
    </>
  );
}

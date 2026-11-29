import { contractAssetId, type ReceiptTokenRules } from '@svdt/domain';
import { rulePacks } from '@svdt/rule-packs';
import type { Metadata } from 'next';
import { dateTime } from '../../lib/format';
import { getBackend } from '../../lib/backend';
import { t } from '../../lib/i18n';
import { getSession, METHODS, taxYears } from '../../lib/session';
import { saveSettings, setReceiptTokenRule } from '../actions';
import { SubmitButton } from '../submit-button';

export const metadata: Metadata = { title: 'Settings' };

export default async function Settings({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; invalidToken?: string }>;
}) {
  const session = await getSession();
  const tr = t(session.lang);
  const params = await searchParams;
  const asset = typeof params.token === 'string' ? contractAssetId(params.token) : null;
  const history = await getBackend()
    .listReceiptTokenDecisions(session.userId)
    .catch(() => null);
  const rules: ReceiptTokenRules = {};
  // Replay this same audit snapshot oldest first, including rule removals.
  for (const { asset, rule } of [...(history ?? [])].reverse()) {
    if (rule === null) delete rules[asset];
    else rules[asset] = rule;
  }
  return (
    <>
      <div className="page-head">
        <h1>{tr.settings.title}</h1>
      </div>
      <section className="card">
        <form action={saveSettings} className="stack">
          <label>
            {tr.settings.jurisdiction}
            <select name="jurisdiction" defaultValue={session.jurisdiction}>
              {(['jp', 'us'] as const).map((j) => (
                <option key={j} value={j}>
                  {tr.jurisdiction[j]}
                </option>
              ))}
            </select>
          </label>
          <label>
            {tr.settings.taxYear}
            <select name="taxYear" defaultValue={session.taxYear}>
              {taxYears(session.jurisdiction).map((y) => (
                <option key={y} value={y}>
                  {tr.yearLabel(y)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {tr.settings.method}
            <select name="method" defaultValue={session.method}>
              {METHODS[session.jurisdiction].map((m) => (
                <option key={m} value={m}>
                  {tr.method[m]}
                </option>
              ))}
            </select>
            {session.jurisdiction === 'jp' ? (
              <span className="hint">{tr.settings.methodNote}</span>
            ) : null}
          </label>
          {rulePacks[session.jurisdiction].timeZoneFromUser ? (
            <label>
              {tr.settings.timeZone}
              <input
                name="timeZone"
                list="time-zones"
                defaultValue={session.timeZone ?? ''}
                placeholder={rulePacks[session.jurisdiction].defaultTimeZone}
                autoComplete="off"
              />
              <datalist id="time-zones">
                {Intl.supportedValuesOf('timeZone').map((z) => (
                  <option key={z} value={z} />
                ))}
              </datalist>
              <span className="hint">
                {tr.settings.timeZoneNote(rulePacks[session.jurisdiction].defaultTimeZone)}
              </span>
            </label>
          ) : null}
          <label>
            {tr.settings.language}
            <select name="lang" defaultValue={session.lang}>
              <option value="ja">日本語</option>
              <option value="en">English</option>
            </select>
          </label>
          <div>
            <SubmitButton>{tr.settings.save}</SubmitButton>
          </div>
        </form>
      </section>
      <section className="card" id="receipt-token-rules">
        <h2>{tr.fixes.tokenRules}</h2>
        <p>{tr.fixes.tokenRulesHelp}</p>
        {params.invalidToken && <p role="alert">{tr.fixes.invalidToken}</p>}
        {history === null ? (
          <p role="alert">{tr.fixes.rulesUnavailable}</p>
        ) : (
          <>
            {Object.entries(rules)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([id, rule]) => (
                <form key={id} className="stack" action={setReceiptTokenRule}>
                  <code>{id}</code>
                  <input type="hidden" name="asset" value={id} />
                  <RuleSelect labels={tr.fixes} current={rule} />
                  <div>
                    <SubmitButton secondary>{tr.fixes.save}</SubmitButton>
                  </div>
                </form>
              ))}
            {(!asset || !rules[asset]) && (
              <form className="stack" action={setReceiptTokenRule}>
                <label>
                  {tr.fixes.contractId}
                  <input
                    name="asset"
                    required
                    maxLength={120}
                    defaultValue={asset ?? ''}
                    autoCapitalize="none"
                    spellCheck={false}
                  />
                </label>
                <RuleSelect labels={tr.fixes} />
                <div>
                  <SubmitButton>{tr.fixes.save}</SubmitButton>
                </div>
              </form>
            )}
          </>
        )}
        {history && history.length > 0 && (
          <details>
            <summary>{tr.fixes.tokenHistory}</summary>
            <ol>
              {history.map((item, index) => (
                <li key={index}>
                  <time dateTime={item.createdAt}>
                    {dateTime(
                      item.createdAt,
                      session.lang,
                      session.jurisdiction === 'jp'
                        ? 'Asia/Tokyo'
                        : (session.timeZone ?? 'America/New_York'),
                    )}
                  </time>
                  {' · '}
                  {item.rule === 'allow'
                    ? tr.fixes.allowToken
                    : item.rule === 'deny'
                      ? tr.fixes.denyToken
                      : tr.fixes.clearedRule}
                  {' · '}
                  <code>{item.asset}</code>
                  {' · '}
                  {item.author}
                </li>
              ))}
            </ol>
          </details>
        )}
      </section>
      <section className="card">
        <div className="stat-label">{tr.settings.backend}</div>
        <p>{getBackend().mode === 'demo' ? tr.settings.backendDemo : tr.settings.backendApi}</p>
      </section>
    </>
  );
}

function RuleSelect({
  labels,
  current,
}: {
  labels: ReturnType<typeof t>['fixes'];
  current?: ReceiptTokenRules[string];
}) {
  return (
    <label>
      {labels.tokenRule}
      <select name="rule" defaultValue={current ?? 'allow'}>
        <option value="allow">{labels.allowToken}</option>
        <option value="deny">{labels.denyToken}</option>
        {current && <option value="clear">{labels.removeRule}</option>}
      </select>
    </label>
  );
}

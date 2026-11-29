'use client';
import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition, type ReactNode } from 'react';
import { openingCopy, type BasisCurrency } from '../../lib/opening-balances';
import type { Lang } from '../../lib/i18n';
import { saveDeclaration, selectDeclaration } from './actions';

function DeclarationForm({
  children,
  label,
  lang,
  save = false,
}: {
  children: ReactNode;
  label: string;
  lang: Lang;
  save?: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState('');
  return (
    <form
      method="post"
      onSubmit={(e) => {
        e.preventDefault();
        const fields = new FormData(e.currentTarget);
        setError('');
        start(async () => {
          try {
            const result = await (save ? saveDeclaration : selectDeclaration)(fields);
            if ('error' in result) setError(result.error);
            else router.push(result.href);
          } catch {
            setError(openingCopy(lang).unavailable);
          }
        });
      }}
    >
      <fieldset disabled={pending} style={{ border: 0, padding: 0, minWidth: 0 }} className="stack">
        {children}
        <div>
          <button>{label}</button>
        </div>
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

export function SelectOpening({
  lang,
  currency,
  id,
}: {
  lang: Lang;
  currency: BasisCurrency;
  id?: string;
}) {
  const tr = openingCopy(lang);
  return (
    <DeclarationForm lang={lang} label={(id ? tr.apply : tr.clear) + ' ' + currency}>
      <input type="hidden" name="currency" value={currency} />
      {id && <input type="hidden" name="id" value={id} />}
    </DeclarationForm>
  );
}

export function NewDeclaration({ lang, currency }: { lang: Lang; currency: BasisCurrency }) {
  const tr = openingCopy(lang);
  const [rows, setRows] = useState([0]);
  const next = useRef(1);
  return (
    <>
      <section className="card">
        <h2>{tr.create}</h2>
        <p>{tr.dates}</p>
        <DeclarationForm lang={lang} label={tr.save} save>
          <label>
            {tr.currency}
            <select name="currency" defaultValue={currency}>
              <option>USD</option>
              <option>JPY</option>
            </select>
          </label>
          {rows.map((row, index) => (
            <fieldset key={row} className="stack">
              <legend>
                {tr.lots} {index + 1}
              </legend>
              <input type="hidden" name="row" value={row} />
              {(
                [
                  ['account', tr.account],
                  ['asset', tr.asset],
                  ['asOf', tr.asOf],
                  ['acquired', tr.acquired],
                  ['quantity', tr.quantity],
                  ['basis', tr.basis],
                ] as const
              ).map(([name, label]) => (
                <label key={name}>
                  {label}
                  <input
                    name={name + ':' + row}
                    required
                    inputMode={name === 'quantity' || name === 'basis' ? 'decimal' : 'text'}
                    placeholder={
                      name === 'asOf' || name === 'acquired' ? 'YYYY-MM-DDThh:mm:ssZ' : undefined
                    }
                  />
                </label>
              ))}
              {rows.length > 1 && (
                <div>
                  <button type="button" onClick={() => setRows(rows.filter((r) => r !== row))}>
                    {tr.remove}
                  </button>
                </div>
              )}
            </fieldset>
          ))}
          <div>
            <button type="button" onClick={() => setRows([...rows, next.current++])}>
              {tr.add}
            </button>
          </div>
        </DeclarationForm>
      </section>
      <section className="card">
        <h2>{tr.upload}</h2>
        <p>
          <a
            download="opening-balances.json"
            href={
              'data:application/json;charset=utf-8,' +
              encodeURIComponent(
                JSON.stringify(
                  {
                    currency,
                    positions: [
                      {
                        accountId: 'example-wallet',
                        asset: 'ETH',
                        asOf: '2025-01-01T00:00:00Z',
                        lots: [
                          { acquiredAt: '2023-01-01T00:00:00Z', quantity: '2', costBasis: '150' },
                        ],
                      },
                    ],
                  },
                  null,
                  2,
                ),
              )
            }
          >
            {tr.example}
          </a>
        </p>
        <DeclarationForm lang={lang} label={tr.save} save>
          <label>
            {tr.file}
            <input
              type="file"
              name="file"
              accept=".json,application/json"
              required
              onChange={(e) => {
                const input = e.currentTarget;
                input.setCustomValidity(
                  (input.files?.[0]?.size ?? 0) > 4 * 1024 * 1024 ? tr.badFile : '',
                );
              }}
            />
          </label>
        </DeclarationForm>
      </section>
    </>
  );
}

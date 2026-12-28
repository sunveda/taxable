import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { maxImportBytes } from '../../lib/upload-limits';
import { ReviewedCsv, ReviewedFiles } from './reviewed-csv';

function render(csv: string, disabled = false, pending = false, lang: 'en' | 'ja' = 'en') {
  return renderToStaticMarkup(
    <ReviewedFiles.Provider
      value={{
        lang,
        pending,
        choose: () => {
          throw Error('unexpected selection');
        },
      }}
    >
      <ReviewedCsv name="wallet.csv" csv={csv} disabled={disabled} />
    </ReviewedFiles.Provider>,
  );
}

it('uses a local button only after the panel checks and during idle form state', () => {
  const csv = 'private-order,0.000000000000000001';
  const html = render(csv);
  expect(html).toContain('type="button"');
  expect(html).not.toContain('disabled');
  expect(html).not.toContain('private-order');
  expect(html).not.toContain('name="file"');
  expect(render(csv, true)).toContain('disabled');
  expect(render(csv, false, true)).toContain('disabled');
  expect(render(csv, false, false, 'ja')).toContain('このCSVを取込フォームで使う');
  expect(render('')).toBe('');
});

it('applies the upload limit to the encoded file including multibyte text', () => {
  const boundary = 'a'.repeat(maxImportBytes - 3) + '円';
  expect(render(boundary)).toContain('type="button"');
  expect(render(boundary + 'x')).not.toContain('<button');
  expect(render(boundary + 'x', false, false, 'ja')).toContain('4 MiB');
});

it('offers no form action in a standalone preview', () => {
  expect(
    renderToStaticMarkup(<ReviewedCsv name="wallet.csv" csv="sample" disabled={false} />),
  ).toBe('');
});

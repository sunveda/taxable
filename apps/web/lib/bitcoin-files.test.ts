import { expect, it } from 'vitest';
import { readBitcoinPages } from './bitcoin-files';
import { maxImportBytes } from './upload-limits';

it('accepts UTF-8 pages in file order and rejects malformed bytes without partial results', async () => {
  const page = new File(['\ufeff[]'], 'page.json');
  const second = new File(['[{}]'], 'second.json');
  expect(await readBitcoinPages([page, second])).toEqual({ pages: ['[]', '[{}]'] });
  expect(
    await readBitcoinPages([page, new File([new Uint8Array([0xff])], 'private.json')]),
  ).toEqual({ error: 'page', page: 2 });
});
it('limits the complete selection before reading any pages', async () => {
  const file = new File([new Uint8Array(maxImportBytes)], 'page.json');
  for (const files of [
    [],
    Array<File>(101).fill(new File(['[]'], 'a.json')),
    [file, new File(['x'], 'last.json')],
  ]) {
    expect(await readBitcoinPages(files)).toEqual({ error: 'files' });
  }
});

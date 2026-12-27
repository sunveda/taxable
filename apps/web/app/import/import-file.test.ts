import { expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/api-types';
import { importFile } from '../actions';

const { importCsv } = vi.hoisted(() => ({ importCsv: vi.fn() }));
vi.mock('../../lib/backend', () => ({ getBackend: () => ({ importCsv }) }));
vi.mock('../../lib/session', () => ({ getSession: async () => ({ userId: 'owner' }) }));

it('uses the latest submitted destination for both local and backend failures', async () => {
  const form = new FormData();
  const importerId = 'kraken.ledgers.csv.v1';
  form.set('importerId', importerId);
  form.set('account', 'wallet-A');
  const empty = await importFile({ status: 'idle' }, form);
  expect(empty).toEqual({ status: 'error', error: 'noFile', account: 'wallet-A', importerId });
  expect(importCsv).not.toHaveBeenCalled();

  form.set('account', 'wallet-B');
  form.set('file', new File(['refid,fee,fee'], 'ledger.csv'));
  importCsv.mockRejectedValueOnce(
    new ApiError(422, 'duplicate_csv_column', 'Duplicate fee', 1, 'fee'),
  );
  const failed = await importFile(empty, form);
  expect(failed).toEqual({
    status: 'error',
    error: 'duplicateColumn',
    account: 'wallet-B',
    importerId,
    line: 1,
    detail: 'fee',
  });
  expect(importCsv).toHaveBeenCalledWith(
    'owner',
    expect.objectContaining({ account: 'wallet-B', importerId }),
  );
});

it('preserves the selected account and format after misplaced quotes', async () => {
  const form = new FormData();
  const importerId = 'kraken.ledgers.csv.v1';
  form.set('account', 'wallet');
  form.set('importerId', importerId);
  form.set('file', new File(['"private"23'], 'ledger.csv'));
  importCsv.mockRejectedValueOnce(new ApiError(422, 'invalid_csv_quote', 'private-value', 3));
  expect(await importFile({ status: 'idle' }, form)).toEqual({
    status: 'error',
    error: 'invalidQuote',
    account: 'wallet',
    importerId,
    line: 3,
  });
});

it('still enforces the transaction size limit for submissions that bypass the browser check', async () => {
  importCsv.mockClear();
  const form = new FormData();
  form.set('account', 'wallet');
  form.set('file', new File([new Uint8Array(4 * 1024 * 1024 + 1)], 'large.csv'));
  expect(await importFile({ status: 'idle' }, form)).toMatchObject({
    status: 'error',
    error: 'tooLarge',
    account: 'wallet',
  });
  expect(importCsv).not.toHaveBeenCalled();
});

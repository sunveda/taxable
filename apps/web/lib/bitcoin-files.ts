import type { BitcoinHistory, BitcoinError } from '@svdt/importers/bitcoin';
import type { LookupFailure } from './bitcoin-indexer';
import { maxImportBytes } from './upload-limits';

export interface BitcoinInput {
  addresses: string;
  pages: string[];
}
export type BitcoinResult =
  | BitcoinHistory
  | BitcoinError
  | { error: LookupFailure | 'files' | 'failed' | 'download'; page?: number; row?: number };

export async function readBitcoinPages(
  files: File[],
): Promise<{ pages: string[] } | Extract<BitcoinResult, { error: string }>> {
  if (!files.length || files.length > 100 || files.reduce((n, f) => n + f.size, 0) > maxImportBytes)
    return { error: 'files' };
  const pages: string[] = [];
  for (const file of files) {
    try {
      pages.push(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()));
    } catch {
      return { error: 'page', page: pages.length + 1 };
    }
  }
  return { pages };
}

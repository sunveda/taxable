import type { BitcoinHistory, BitcoinError } from '@svdt/importers/bitcoin';
import type { LookupFailure } from './bitcoin-indexer';

export interface BitcoinInput {
  addresses: string;
  pages: string[];
}
export type BitcoinResult =
  | BitcoinHistory
  | BitcoinError
  | {
      error: 'walletEntry' | 'walletLimit' | 'walletUnavailable';
      entry: number;
      page?: never;
      row?: never;
    }
  | { error: LookupFailure | 'files' | 'failed' | 'download'; page?: number; row?: number };

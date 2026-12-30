import { maxImportBytes } from './upload-limits';

export async function readWalletPages(
  files: File[],
  onBytes?: (bytes: ArrayBuffer) => void,
): Promise<{ pages: string[] } | { error: 'files' } | { error: 'page'; page: number }> {
  if (!files.length || files.length > 100 || files.reduce((n, f) => n + f.size, 0) > maxImportBytes)
    return { error: 'files' };
  const pages: string[] = [];
  for (const file of files) {
    try {
      const bytes = await file.arrayBuffer();
      pages.push(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      onBytes?.(bytes);
    } catch {
      return { error: 'page', page: pages.length + 1 };
    }
  }
  return { pages };
}

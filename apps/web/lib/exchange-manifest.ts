export type ExchangeSource =
  'coinbase-advanced-fills' | 'kraken-ledgers' | 'bitflyer-executions' | 'robinhood-orders';

type Fingerprint = { bytes: number; sha256: string };
export type ExchangeManifest = {
  version: 1;
  source: ExchangeSource;
  pages: (Fingerprint & { page: number })[];
  csv: Fingerprint;
};

// Hash the exact bytes read by the parser, including any original UTF-8 BOM.
// Never include file names, transaction details or the optional comparison file.
async function fingerprint(bytes: ArrayBuffer): Promise<Fingerprint> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return {
    bytes: bytes.byteLength,
    sha256: Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join(''),
  };
}

export async function exchangeManifest(
  source: ExchangeSource,
  raw: readonly ArrayBuffer[],
  csv: string,
): Promise<ExchangeManifest | null> {
  try {
    const pages = await Promise.all(
      raw.map(async (bytes, i) => ({ page: i + 1, ...(await fingerprint(bytes)) })),
    );
    return {
      version: 1,
      source,
      pages,
      csv: await fingerprint(new TextEncoder().encode(csv).buffer),
    };
  } catch {
    // Some browsers support local CSV review without Web Crypto.
    return null;
  }
}

// Only read files as large as the CSV the current preview already generated.
// Hash raw bytes so BOMs and newline changes remain visible.
export async function checkSavedCsv(
  current: ExchangeManifest,
  file: File,
): Promise<'same' | 'different' | 'unreadable'> {
  if (file.size !== current.csv.bytes) return 'different';
  try {
    const data = await file.arrayBuffer();
    if (data.byteLength !== file.size) return 'unreadable';
    const saved = await fingerprint(data);
    return saved.sha256 === current.csv.sha256 ? 'same' : 'different';
  } catch {
    return 'unreadable';
  }
}

export type ChecksumComparison =
  | { pages: 'same'; csvMatches: boolean }
  | {
      pages: 'different';
      csvMatches: boolean;
      firstDifference: number;
      savedCount: number;
      currentCount: number;
      elsewhere: { saved: number; current: number }[];
      savedOnly: number[];
      currentOnly: number[];
    };

function validPrint(value: Fingerprint): boolean {
  return (
    !!value &&
    Number.isSafeInteger(value.bytes) &&
    value.bytes > 0 &&
    typeof value.sha256 === 'string' &&
    /^[a-f0-9]{64}$/.test(value.sha256)
  );
}

// Only accept a download in our original format. Rebuild every field before
// comparing the serialization, so repeated keys or injected data cannot pass.
export async function readExchangeManifest(file: File): Promise<ExchangeManifest | null> {
  if (!file.size || file.size > 32 * 1024) return null;
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      await file.arrayBuffer(),
    );
    const saved: ExchangeManifest = JSON.parse(text);
    if (
      saved.version !== 1 ||
      (saved.source !== 'kraken-ledgers' &&
        saved.source !== 'coinbase-advanced-fills' &&
        saved.source !== 'bitflyer-executions' &&
        saved.source !== 'robinhood-orders') ||
      !Array.isArray(saved.pages) ||
      !saved.pages.length ||
      saved.pages.length > 100 ||
      !saved.pages.every((entry, i) => validPrint(entry) && entry.page === i + 1) ||
      !validPrint(saved.csv)
    )
      return null;
    const { bytes, sha256 } = saved.csv;
    const clean: ExchangeManifest = {
      version: 1,
      source: saved.source,
      pages: saved.pages.map(({ page, bytes, sha256 }) => ({ page, bytes, sha256 })),
      csv: { bytes, sha256 },
    };
    if (text !== JSON.stringify(clean, null, 2)) return null;
    return clean;
  } catch {
    return null;
  }
}

export async function compareChecksums(
  current: ExchangeManifest,
  file: File,
): Promise<ChecksumComparison | null> {
  const saved = await readExchangeManifest(file);
  if (!saved || current.source !== saved.source) return null;
  const { bytes, sha256 } = saved.csv;
  const csvMatches = current.csv.bytes === bytes && current.csv.sha256 === sha256;
  const savedCount = saved.pages.length,
    currentCount = current.pages.length;
  // Reserve equal positions before pairing repeats. Each occurrence can
  // explain just one other page. Only page numbers leave this comparison.
  const signature = (p: Fingerprint) => p.bytes + '/' + p.sha256;
  const unmatched = new Map<string, number[]>();
  const remaining: ExchangeManifest['pages'] = [];
  let firstDifference = 0;
  for (let i = 0; i < Math.max(savedCount, currentCount); i++) {
    const a = saved.pages[i],
      b = current.pages[i];
    if (a && b && signature(a) === signature(b)) continue;
    if (!firstDifference) firstDifference = i + 1;
    if (a) {
      const key = signature(a);
      const positions = unmatched.get(key) ?? [];
      positions.push(a.page);
      unmatched.set(key, positions);
    }
    if (b) remaining.push(b);
  }
  if (!firstDifference) return { pages: 'same', csvMatches };
  const elsewhere: { saved: number; current: number }[] = [];
  const currentOnly: number[] = [];
  for (const page of remaining) {
    const prior = unmatched.get(signature(page))?.shift();
    if (prior === undefined) currentOnly.push(page.page);
    else elsewhere.push({ saved: prior, current: page.page });
  }
  const savedOnly = [...unmatched.values()].flat().sort((a, b) => a - b);
  return {
    pages: 'different',
    firstDifference,
    csvMatches,
    savedCount,
    currentCount,
    elsewhere,
    savedOnly,
    currentOnly,
  };
}

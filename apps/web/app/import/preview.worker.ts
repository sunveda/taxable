import { decodeText, importCsv, UnclosedCsvQuoteError, UnknownFormatError } from '@svdt/importers';

export interface PreviewRequest {
  file: File;
  accountId: string;
  importerId?: string;
}

async function preview({ file, accountId, importerId }: PreviewRequest) {
  const { text, encoding } = decodeText(new Uint8Array(await file.arrayBuffer()));
  const { importer, stats, warnings, events } = importCsv(text, {
    accountId,
    ...(importerId ? { importerId } : {}),
  });
  return {
    name: importer.name,
    verified: importer.format.status === 'verified',
    encoding,
    stats,
    warnings,
    samples: events.slice(0, 10),
    eventCount: events.length,
  };
}

export type PreviewResult = Awaited<ReturnType<typeof preview>>;
export type PreviewReply =
  | { data: PreviewResult }
  | { error: 'unknownFormat' | 'unclosedQuote' | 'previewError'; line?: number };

self.onmessage = async (event: MessageEvent<PreviewRequest>) => {
  let reply: PreviewReply;
  try {
    reply = { data: await preview(event.data) };
  } catch (error) {
    if (error instanceof UnclosedCsvQuoteError)
      reply = { error: 'unclosedQuote', line: error.line };
    else if (error instanceof UnknownFormatError) reply = { error: 'unknownFormat' };
    else reply = { error: 'previewError' };
  }
  self.postMessage(reply);
};

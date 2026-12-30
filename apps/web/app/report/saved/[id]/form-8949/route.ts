import { downloadDraft } from './download';

export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return downloadDraft(request, params, 'form-8949');
}

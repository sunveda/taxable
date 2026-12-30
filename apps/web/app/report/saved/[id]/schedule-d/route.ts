import { downloadDraft } from '../form-8949/download';

export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return downloadDraft(request, params, 'schedule-d');
}

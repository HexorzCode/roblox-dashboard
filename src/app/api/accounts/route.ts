import { jsonResponse, optionsResponse } from '@/lib/http';
import { getSnapshot } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function OPTIONS() {
  return optionsResponse();
}

export async function GET() {
  return jsonResponse(await getSnapshot());
}

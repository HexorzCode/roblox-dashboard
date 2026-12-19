import { jsonResponse, optionsResponse } from '@/lib/http';
import { clearOfflineAccounts } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function OPTIONS() {
  return optionsResponse();
}

export async function POST(req: Request) {
  const url = new URL(req.url);
  const timeoutParam = Number(url.searchParams.get('timeoutSec'));
  const removed = await clearOfflineAccounts(Number.isFinite(timeoutParam) ? timeoutParam : null);
  return jsonResponse({ ok: true, removed });
}

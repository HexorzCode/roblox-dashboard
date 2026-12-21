import { jsonResponse, optionsResponse } from '@/lib/http';
import { requireAdminResponse } from '@/lib/key-auth';
import { clearOfflineAccounts } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function OPTIONS() {
  return optionsResponse();
}

export async function POST(req: Request) {
  const denied = requireAdminResponse(req);
  if (denied) return denied;
  const url = new URL(req.url);
  const timeoutParam = Number(url.searchParams.get('timeoutSec'));
  const removed = await clearOfflineAccounts(Number.isFinite(timeoutParam) ? timeoutParam : null);
  return jsonResponse({ ok: true, removed });
}

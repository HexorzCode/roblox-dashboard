import { jsonResponse, optionsResponse } from '@/lib/http';
import { requireAdminResponse } from '@/lib/key-auth';
import { clearTrades, getSnapshot } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function OPTIONS() {
  return optionsResponse();
}

export async function GET(req: Request) {
  const denied = requireAdminResponse(req);
  if (denied) return denied;
  const snapshot = await getSnapshot();
  return jsonResponse({ ok: true, trades: snapshot.trades });
}

export async function DELETE(req: Request) {
  const denied = requireAdminResponse(req);
  if (denied) return denied;
  const cleared = await clearTrades();
  return jsonResponse({ ok: true, cleared });
}

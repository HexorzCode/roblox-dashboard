import { jsonResponse, optionsResponse } from '@/lib/http';
import { requireAdminResponse } from '@/lib/key-auth';
import { clearMarketTransactions, getSnapshot } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function OPTIONS() {
  return optionsResponse();
}

export async function GET(req: Request) {
  const denied = requireAdminResponse(req);
  if (denied) return denied;
  const snapshot = await getSnapshot();
  return jsonResponse({ ok: true, marketTransactions: snapshot.marketTransactions });
}

export async function DELETE(req: Request) {
  const denied = requireAdminResponse(req);
  if (denied) return denied;
  const cleared = await clearMarketTransactions();
  return jsonResponse({ ok: true, cleared });
}

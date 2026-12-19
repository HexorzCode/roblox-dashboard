import { jsonResponse, optionsResponse } from '@/lib/http';
import { clearMarketTransactions, getSnapshot } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function OPTIONS() {
  return optionsResponse();
}

export async function GET() {
  const snapshot = await getSnapshot();
  return jsonResponse({ ok: true, marketTransactions: snapshot.marketTransactions });
}

export async function DELETE() {
  const cleared = await clearMarketTransactions();
  return jsonResponse({ ok: true, cleared });
}

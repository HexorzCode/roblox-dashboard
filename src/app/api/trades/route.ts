import { jsonResponse, optionsResponse } from '@/lib/http';
import { clearTrades, getSnapshot } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function OPTIONS() {
  return optionsResponse();
}

export async function GET() {
  const snapshot = await getSnapshot();
  return jsonResponse({ ok: true, trades: snapshot.trades });
}

export async function DELETE() {
  const cleared = await clearTrades();
  return jsonResponse({ ok: true, cleared });
}

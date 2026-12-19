import { jsonResponse, optionsResponse } from '@/lib/http';
import { buildDemoAccounts } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function OPTIONS() {
  return optionsResponse();
}

export async function POST() {
  await buildDemoAccounts();
  return jsonResponse({ ok: true });
}

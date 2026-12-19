import { jsonResponse, optionsResponse } from '@/lib/http';
import { resetAccounts } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function OPTIONS() {
  return optionsResponse();
}

export async function POST() {
  await resetAccounts();
  return jsonResponse({ ok: true });
}

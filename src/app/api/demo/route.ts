import { jsonResponse, optionsResponse } from '@/lib/http';
import { requireAdminResponse } from '@/lib/key-auth';
import { buildDemoAccounts } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function OPTIONS() {
  return optionsResponse();
}

export async function POST(req: Request) {
  const denied = requireAdminResponse(req);
  if (denied) return denied;
  await buildDemoAccounts();
  return jsonResponse({ ok: true });
}

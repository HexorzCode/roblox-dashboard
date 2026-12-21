import { jsonResponse, optionsResponse } from '@/lib/http';
import { requireAdminResponse } from '@/lib/key-auth';
import { getSnapshot } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function OPTIONS() {
  return optionsResponse();
}

export async function GET(req: Request) {
  const denied = requireAdminResponse(req);
  if (denied) return denied;
  return jsonResponse(await getSnapshot());
}

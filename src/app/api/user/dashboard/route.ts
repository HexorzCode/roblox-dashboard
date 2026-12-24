import { jsonResponse } from '@/lib/http';
import {
  getLinkedKeyFromRequest,
  getUserSessionFromRequest,
} from '@/lib/user-auth';
import { buildDummyUserDashboardData } from '@/lib/user-dummy';
import { buildRealUserDashboardData } from '@/lib/user-real';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const session = getUserSessionFromRequest(req);
  if (!session) {
    return jsonResponse({ ok: false, error: 'Unauthorized: Silakan login dengan Discord.' }, 401);
  }

  if (session.isDummy) {
    const url = new URL(req.url);
    const tick = Number(url.searchParams.get('tick') || '0');
    const linkedKey = getLinkedKeyFromRequest(req, session.discordId);
    const data = buildDummyUserDashboardData(session, linkedKey, tick);
    return jsonResponse({ ok: true, ...data });
  }

  const data = await buildRealUserDashboardData(session);
  return jsonResponse({ ok: true, ...data });
}

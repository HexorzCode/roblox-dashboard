import { jsonResponse } from '@/lib/http';
import { linkVipKeyToDiscordId, maskKeyCode } from '@/lib/key-store';
import {
  buildLinkedKeySetCookie,
  createLinkedKeyCookieValue,
  getUserSessionFromRequest,
} from '@/lib/user-auth';
import { DUMMY_DEMO_VIP_KEY, isValidDummyVipKey } from '@/lib/user-dummy';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const session = getUserSessionFromRequest(req);
  if (!session) {
    return jsonResponse({ ok: false, error: 'Please login with Discord first.' }, 401);
  }

  const body = (await req.json().catch(() => ({}))) as { key?: string };
  const rawKey = String(body.key || '').trim().toUpperCase();
  if (!rawKey) {
    return jsonResponse({ ok: false, error: 'Please enter a Premium Key.' }, 400);
  }

  if (session.isDummy) {
    if (!isValidDummyVipKey(rawKey)) {
      return jsonResponse(
        {
          ok: false,
          error: `Unrecognized dummy key format. Use ${DUMMY_DEMO_VIP_KEY} for simulation.`,
        },
        400
      );
    }

    const cookieVal = createLinkedKeyCookieValue(session.discordId, rawKey);
    const res = jsonResponse({
      ok: true,
      linkedKey: rawKey,
      message: 'Premium Key linked to this Discord account (Dummy Mode).',
    });
    res.headers.set('Set-Cookie', buildLinkedKeySetCookie(cookieVal, req));
    return res;
  }

  const res = await linkVipKeyToDiscordId({
    key: rawKey,
    discordUserId: session.discordId,
  });
  if (!res.ok || !res.record) {
    return jsonResponse(
      { ok: false, error: res.error || 'Failed to link Premium Key.' },
      400
    );
  }

  return jsonResponse({
    ok: true,
    linkedKey: maskKeyCode(res.record.key),
    message: 'Premium Key permanently linked to your Discord account!',
  });
}

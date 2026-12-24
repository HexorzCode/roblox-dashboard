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
    return jsonResponse({ ok: false, error: 'Silakan login Discord terlebih dahulu.' }, 401);
  }

  const body = (await req.json().catch(() => ({}))) as { key?: string };
  const rawKey = String(body.key || '').trim().toUpperCase();
  if (!rawKey) {
    return jsonResponse({ ok: false, error: 'Masukkan kode Premium Key terlebih dahulu.' }, 400);
  }

  if (session.isDummy) {
    if (!isValidDummyVipKey(rawKey)) {
      return jsonResponse(
        {
          ok: false,
          error: `Format key dummy tidak dikenali. Gunakan ${DUMMY_DEMO_VIP_KEY} untuk simulasi.`,
        },
        400
      );
    }

    const cookieVal = createLinkedKeyCookieValue(session.discordId, rawKey);
    const res = jsonResponse({
      ok: true,
      linkedKey: rawKey,
      message: 'Premium Key berhasil ditautkan ke akun Discord ini (Mode Dummy).',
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
      { ok: false, error: res.error || 'Gagal menautkan Premium Key.' },
      400
    );
  }

  return jsonResponse({
    ok: true,
    linkedKey: maskKeyCode(res.record.key),
    message: 'Premium Key berhasil ditautkan permanen ke akun Discord kamu!',
  });
}

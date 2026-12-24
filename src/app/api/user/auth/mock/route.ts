import { jsonResponse } from '@/lib/http';
import {
  buildLinkedKeyClearCookie,
  buildUserClearCookie,
  buildUserSetCookie,
  createUserSessionCookieValue,
  isDiscordOAuthConfigured,
} from '@/lib/user-auth';
import { findDummyPersona } from '@/lib/user-dummy';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (process.env.NODE_ENV === 'production' && isDiscordOAuthConfigured()) {
    return jsonResponse(
      { ok: false, error: 'Mode dummy dinonaktifkan karena Discord OAuth2 aktif.' },
      403
    );
  }

  const body = (await req.json().catch(() => ({}))) as { persona?: string };
  const persona = findDummyPersona(body.persona);

  const cookieVal = createUserSessionCookieValue({
    discordId: persona.discordId,
    username: persona.username,
    displayName: persona.displayName,
    avatarInitials: persona.avatarInitials,
    persona: persona.id,
    isDummy: true,
  });

  const res = jsonResponse({
    ok: true,
    user: {
      discordId: persona.discordId,
      username: persona.username,
      displayName: persona.displayName,
      avatarInitials: persona.avatarInitials,
      persona: persona.id,
    },
  });
  res.headers.append('Set-Cookie', buildUserSetCookie(cookieVal, req));
  res.headers.append('Set-Cookie', buildLinkedKeyClearCookie(req));
  return res;
}

export async function DELETE(req: Request) {
  const res = jsonResponse({ ok: true });
  res.headers.append('Set-Cookie', buildUserClearCookie(req));
  res.headers.append('Set-Cookie', buildLinkedKeyClearCookie(req));
  return res;
}

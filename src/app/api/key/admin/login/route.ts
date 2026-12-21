import { jsonResponse } from '@/lib/http';
import {
  buildAdminClearCookie,
  buildAdminSetCookie,
  createAdminSessionCookieValue,
  isAdminRequest,
  verifyAdminPassword,
} from '@/lib/key-auth';
import { checkRateLimit, getClientIp, sha256Hex } from '@/lib/key-store';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const configured = Boolean((process.env.KEY_ADMIN_PASSWORD || '').trim());
  return jsonResponse({
    authenticated: isAdminRequest(req),
    configured,
  });
}

export async function POST(req: Request) {
  const ip = getClientIp(req);
  const allowed = await checkRateLimit(`admin-login:${sha256Hex(ip).slice(0, 16)}`, 15, 300);
  if (!allowed) {
    return jsonResponse({ error: 'Terlalu banyak percobaan login. Tunggu 5 menit.' }, 429);
  }

  const configured = (process.env.KEY_ADMIN_PASSWORD || '').trim();
  if (!configured) {
    return jsonResponse(
      { error: 'KEY_ADMIN_PASSWORD belum diset di environment variables.' },
      503
    );
  }

  const body = (await req.json().catch(() => ({}))) as { password?: string };
  const password = String(body.password || '');
  if (!verifyAdminPassword(password)) {
    return jsonResponse({ error: 'Password admin salah.' }, 401);
  }

  const cookieVal = createAdminSessionCookieValue();
  const res = jsonResponse({ ok: true, authenticated: true });
  res.headers.set('Set-Cookie', buildAdminSetCookie(cookieVal, req));
  return res;
}

export async function DELETE(req: Request) {
  const res = jsonResponse({ ok: true, authenticated: false });
  res.headers.set('Set-Cookie', buildAdminClearCookie(req));
  return res;
}

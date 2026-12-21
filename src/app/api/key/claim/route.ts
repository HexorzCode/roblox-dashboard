import { jsonResponse, optionsResponse } from '@/lib/http';
import {
  checkRateLimit,
  claimChallengeKey,
  getClientIp,
  sha256Hex,
} from '@/lib/key-store';

export const dynamic = 'force-dynamic';

export async function OPTIONS() {
  return optionsResponse();
}

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req);
    const allowed = await checkRateLimit(`claim:${sha256Hex(ip).slice(0, 16)}`, 30, 60);
    if (!allowed) {
      return jsonResponse(
        { error: 'Terlalu banyak percobaan klaim. Tunggu sebentar.' },
        429
      );
    }

    const body = (await req.json().catch(() => ({}))) as {
      sid?: string;
      token?: string;
    };
    const sid = String(body.sid || '').trim();
    const token = String(body.token || '').trim();

    if (!sid || !token) {
      return jsonResponse({ error: 'Parameter sid/token tidak lengkap.' }, 400);
    }

    const res = await claimChallengeKey({ sid, token, ip });
    if (!res.ok) {
      return jsonResponse({ error: res.error }, res.status);
    }

    return jsonResponse({
      key: res.key,
      expiresAt: res.expiresAt,
      alreadyClaimed: res.alreadyClaimed,
    });
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Gagal mengklaim key.' },
      500
    );
  }
}

import { jsonResponse, optionsResponse } from '@/lib/http';
import {
  checkRateLimit,
  createChallenge,
  getClientIp,
  resolvePublicSiteUrl,
  sha256Hex,
} from '@/lib/key-store';
import { buildLootLabsRedirectUrl } from '@/lib/lootlabs';

export const dynamic = 'force-dynamic';

export async function OPTIONS() {
  return optionsResponse();
}

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req);
    const allowed = await checkRateLimit(`start:${sha256Hex(ip).slice(0, 16)}`, 20, 60);
    if (!allowed) {
      return jsonResponse(
        { error: 'Terlalu banyak permintaan. Tunggu 1 menit lalu coba lagi.' },
        429
      );
    }

    const baseLink = (process.env.LOOTLABS_BASE_LINK || '').trim();
    const isProd = process.env.NODE_ENV === 'production';
    const siteUrl = resolvePublicSiteUrl(req);

    if (!baseLink) {
      if (isProd) {
        return jsonResponse(
          {
            error:
              'LootLabs link belum dikonfigurasi oleh admin (set LOOTLABS_BASE_LINK di Vercel).',
          },
          503
        );
      }
      // Local dev convenience: allow instant claim flow when testing on localhost
      const challenge = await createChallenge(ip, 'dev');
      const claimUrl = `${siteUrl}/key/claim?sid=${encodeURIComponent(challenge.sid)}&t=${encodeURIComponent(challenge.claimToken)}`;
      return jsonResponse({
        redirectUrl: claimUrl,
        mode: 'dev',
        warning: 'Mode dev aktif (LOOTLABS_BASE_LINK belum diisi).',
      });
    }

    const challenge = await createChallenge(ip, 'lootlabs');
    const claimUrl = `${siteUrl}/key/claim?sid=${encodeURIComponent(challenge.sid)}&t=${encodeURIComponent(challenge.claimToken)}`;
    const ll = await buildLootLabsRedirectUrl(claimUrl, challenge.sid);

    return jsonResponse({
      redirectUrl: ll.url,
      mode: 'lootlabs',
      usedEncryptor: ll.usedEncryptor,
      warning: ll.warning,
    });
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Gagal membuat session key.' },
      500
    );
  }
}

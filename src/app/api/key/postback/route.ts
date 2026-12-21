import { jsonResponse } from '@/lib/http';
import { markChallengePostbackVerified, safeEqual } from '@/lib/key-store';

export const dynamic = 'force-dynamic';

/**
 * LootLabs Postback endpoint.
 * Configure in LootLabs Dashboard -> Postback URL:
 *   https://<your-domain>/api/key/postback?puid={CLICK_ID}&secret=<LOOTLABS_POSTBACK_SECRET>
 * Also accepts `click_id` or `sid` query params as aliases.
 */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const configuredSecret = (process.env.LOOTLABS_POSTBACK_SECRET || '').trim();
    const providedSecret = (url.searchParams.get('secret') || '').trim();

    if (configuredSecret) {
      if (!providedSecret || !safeEqual(providedSecret, configuredSecret)) {
        return jsonResponse({ ok: false, error: 'Unauthorized postback secret.' }, 401);
      }
    }

    const puid = (
      url.searchParams.get('puid') ||
      url.searchParams.get('click_id') ||
      url.searchParams.get('sid') ||
      ''
    ).trim();

    if (!puid) {
      return jsonResponse({ ok: false, error: 'Missing puid parameter.' }, 400);
    }

    const ok = await markChallengePostbackVerified(puid);
    if (!ok) {
      return jsonResponse({ ok: false, error: 'Challenge not found or expired.' }, 404);
    }

    return jsonResponse({ ok: true, verified: true });
  } catch (err) {
    return jsonResponse(
      { ok: false, error: err instanceof Error ? err.message : 'Postback error.' },
      500
    );
  }
}

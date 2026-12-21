import { jsonResponse } from '@/lib/http';
import {
  markChallengePostbackVerified,
  recordPostbackDebug,
  safeEqual,
} from '@/lib/key-store';

export const dynamic = 'force-dynamic';

/**
 * LootLabs Postback endpoint.
 * Configure in LootLabs Dashboard -> Postback URL:
 *   https://<your-domain>/api/key/postback?secret=<LOOTLABS_POSTBACK_SECRET>
 * (LootLabs auto-appends `&click_id={CLICK_ID}` when `{CLICK_ID}` is selected.)
 */
async function handlePostback(req: Request) {
  try {
    const url = new URL(req.url);
    const paramNames = Array.from(url.searchParams.keys()).join(',') || 'none';
    const configuredSecret = (process.env.LOOTLABS_POSTBACK_SECRET || '').trim();
    const providedSecret = (url.searchParams.get('secret') || '').trim();
    const ts = new Date().toISOString();

    if (configuredSecret) {
      if (!providedSecret || !safeEqual(providedSecret, configuredSecret)) {
        const msg = `${ts} | ${req.method} | 401 bad secret | params=[${paramNames}]`;
        console.warn('[postback]', msg);
        await recordPostbackDebug(msg);
        return jsonResponse({ ok: false, error: 'Unauthorized postback secret.' }, 401);
      }
    }

    const candidates = [
      url.searchParams.get('click_id'),
      url.searchParams.get('puid'),
      url.searchParams.get('sid'),
      url.searchParams.get('unique_id'),
    ]
      .map((v) => (v || '').trim())
      .filter((v) => Boolean(v) && !v.startsWith('{'));

    const puid =
      candidates.find((v) => /^[a-f0-9]{16,64}$/i.test(v)) || candidates[0] || '';

    if (!puid) {
      const msg = `${ts} | ${req.method} | 400 missing sid | params=[${paramNames}]`;
      console.warn('[postback]', msg);
      await recordPostbackDebug(msg);
      return jsonResponse({ ok: false, error: 'Missing click_id / puid parameter.' }, 400);
    }

    const ok = await markChallengePostbackVerified(puid);
    if (!ok) {
      const msg = `${ts} | ${req.method} | 404 challenge not found (${puid.slice(0, 8)}...) | params=[${paramNames}]`;
      console.warn('[postback]', msg);
      await recordPostbackDebug(msg);
      return jsonResponse({ ok: false, error: 'Challenge not found or expired.' }, 404);
    }

    const msg = `${ts} | ${req.method} | 200 verified (${puid.slice(0, 8)}...) | params=[${paramNames}]`;
    console.log('[postback]', msg);
    await recordPostbackDebug(msg);
    return jsonResponse({ ok: true, verified: true });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Postback error.';
    console.error('[postback]', errMsg);
    return jsonResponse({ ok: false, error: errMsg }, 500);
  }
}

export async function GET(req: Request) {
  return handlePostback(req);
}

export async function POST(req: Request) {
  return handlePostback(req);
}

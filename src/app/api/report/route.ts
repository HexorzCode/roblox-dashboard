import { jsonResponse, optionsResponse } from '@/lib/http';
import {
  checkRateLimit,
  getKeyRecord,
  normalizeKey,
  safeEqual,
  sha256Hex,
} from '@/lib/key-store';
import { handleReport, MAX_BODY_BYTES } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function OPTIONS() {
  return optionsResponse();
}

export async function POST(req: Request) {
  try {
    const raw = await req.text();
    if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) {
      return jsonResponse({ ok: false, error: 'Payload terlalu besar' }, 400);
    }

    const trimmed = raw.trim();
    let body: unknown = {};
    if (trimmed) {
      try {
        body = JSON.parse(trimmed);
      } catch {
        return jsonResponse({ ok: false, error: 'JSON tidak valid' }, 400);
      }
    }

    const headerKey = req.headers.get('x-hexahub-key');
    const bodyObj =
      body && typeof body === 'object' ? (body as Record<string, unknown>) : null;
    const rawLicenseKey = normalizeKey(
      String(bodyObj?.licenseKey ?? bodyObj?.key ?? headerKey ?? '')
    );

    const reportKey = (process.env.REPORT_API_KEY || '').trim();
    if (reportKey) {
      const provided =
        req.headers.get('x-report-key') ||
        new URL(req.url).searchParams.get('key') ||
        '';
      const hasValidReportKey = Boolean(provided && safeEqual(provided.trim(), reportKey));

      if (!hasValidReportKey) {
        if (!rawLicenseKey) {
          return jsonResponse({ ok: false, error: 'Unauthorized report key' }, 401);
        }
        const keyRec = await getKeyRecord(rawLicenseKey).catch(() => null);
        const now = Date.now();
        const isActiveVip = Boolean(
          keyRec &&
            !keyRec.revoked &&
            keyRec.kind === 'vip' &&
            (keyRec.expiresAt === null || keyRec.expiresAt > now)
        );
        if (!isActiveVip) {
          return jsonResponse({ ok: false, error: 'Unauthorized report key' }, 401);
        }
        const allowed = await checkRateLimit(
          `report:${sha256Hex(rawLicenseKey).slice(0, 16)}`,
          30,
          60
        );
        if (!allowed) {
          return jsonResponse({ ok: false, error: 'Terlalu banyak report. Tunggu sebentar.' }, 429);
        }
      }
    }

    await handleReport(body, { headerKey });
    return jsonResponse({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal memproses report';
    return jsonResponse({ ok: false, error: message }, 400);
  }
}

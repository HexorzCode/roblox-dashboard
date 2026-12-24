import { jsonResponse, optionsResponse } from '@/lib/http';
import { safeEqual } from '@/lib/key-store';
import { handleReport, MAX_BODY_BYTES } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function OPTIONS() {
  return optionsResponse();
}

export async function POST(req: Request) {
  const reportKey = (process.env.REPORT_API_KEY || '').trim();
  if (reportKey) {
    const provided =
      req.headers.get('x-report-key') ||
      new URL(req.url).searchParams.get('key') ||
      '';
    if (!provided || !safeEqual(provided.trim(), reportKey)) {
      return jsonResponse({ ok: false, error: 'Unauthorized report key' }, 401);
    }
  }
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
    await handleReport(body, { headerKey });
    return jsonResponse({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal memproses report';
    return jsonResponse({ ok: false, error: message }, 400);
  }
}

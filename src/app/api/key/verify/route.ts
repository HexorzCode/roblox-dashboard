import { jsonResponse, optionsResponse } from '@/lib/http';
import {
  checkMemoryRateLimit,
  getClientIp,
  sha256Hex,
  verifyLicenseKey,
} from '@/lib/key-store';

export const dynamic = 'force-dynamic';

export async function OPTIONS() {
  return optionsResponse();
}

async function handleVerify(
  req: Request,
  opts: {
    key: string;
    hwid: string;
    clientId?: string;
    hwidSource?: string;
    username?: string;
    userId?: number | null;
    heartbeat?: boolean;
    offline?: boolean;
  }
) {
  const ip = getClientIp(req);
  const allowed = checkMemoryRateLimit(`verify:${sha256Hex(ip).slice(0, 16)}`, 120, 60);
  if (!allowed) {
    return jsonResponse(
      { valid: false, reason: 'rate_limited', message: 'Too many requests. Please wait a moment.' },
      429
    );
  }

  const result = await verifyLicenseKey(opts);
  return jsonResponse(result, result.valid ? 200 : 403);
}

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      key?: string;
      hwid?: string;
      clientId?: string;
      hwidSource?: string;
      username?: string;
      userId?: number | string;
      heartbeat?: boolean | number | string;
      offline?: boolean | number | string;
    };
    const parsedUid = Number(body.userId);
    return await handleVerify(req, {
      key: String(body.key || ''),
      hwid: String(body.hwid || ''),
      clientId: body.clientId ? String(body.clientId) : undefined,
      hwidSource: body.hwidSource ? String(body.hwidSource) : undefined,
      username: body.username ? String(body.username) : undefined,
      userId: Number.isFinite(parsedUid) && parsedUid > 0 ? parsedUid : null,
      heartbeat: body.heartbeat === true || body.heartbeat === 1 || body.heartbeat === '1',
      offline: body.offline === true || body.offline === 1 || body.offline === '1',
    });
  } catch (err) {
    return jsonResponse(
      { valid: false, message: err instanceof Error ? err.message : 'Server error.' },
      500
    );
  }
}

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const parsedUid = Number(url.searchParams.get('userId'));
    const hb = url.searchParams.get('heartbeat');
    const off = url.searchParams.get('offline');
    return await handleVerify(req, {
      key: url.searchParams.get('key') || '',
      hwid: url.searchParams.get('hwid') || '',
      clientId: url.searchParams.get('clientId') || undefined,
      hwidSource: url.searchParams.get('hwidSource') || undefined,
      username: url.searchParams.get('username') || undefined,
      userId: Number.isFinite(parsedUid) && parsedUid > 0 ? parsedUid : null,
      heartbeat: hb === '1' || hb === 'true',
      offline: off === '1' || off === 'true',
    });
  } catch (err) {
    return jsonResponse(
      { valid: false, message: err instanceof Error ? err.message : 'Server error.' },
      500
    );
  }
}

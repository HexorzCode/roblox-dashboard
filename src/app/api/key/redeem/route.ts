import { jsonResponse, optionsResponse } from '@/lib/http';
import {
  checkMemoryRateLimit,
  getClientIp,
  redeemLicenseKey,
  sha256Hex,
} from '@/lib/key-store';

export const dynamic = 'force-dynamic';

export async function OPTIONS() {
  return optionsResponse();
}

async function handleRedeem(
  req: Request,
  opts: {
    key: string;
    currentKey?: string;
    hwid: string;
    clientId?: string;
    hwidSource?: string;
    username?: string;
    userId?: number | null;
  }
) {
  const ip = getClientIp(req);
  const allowed = checkMemoryRateLimit(`redeem:${sha256Hex(ip).slice(0, 16)}`, 30, 60);
  if (!allowed) {
    return jsonResponse(
      { valid: false, reason: 'rate_limited', message: 'Too many requests. Please wait a moment.' },
      429
    );
  }

  const result = await redeemLicenseKey(opts);
  return jsonResponse(result, result.valid ? 200 : 403);
}

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      key?: string;
      currentKey?: string;
      hwid?: string;
      clientId?: string;
      hwidSource?: string;
      username?: string;
      userId?: number | string;
    };
    const parsedUid = Number(body.userId);
    return await handleRedeem(req, {
      key: String(body.key || ''),
      currentKey: body.currentKey ? String(body.currentKey) : undefined,
      hwid: String(body.hwid || ''),
      clientId: body.clientId ? String(body.clientId) : undefined,
      hwidSource: body.hwidSource ? String(body.hwidSource) : undefined,
      username: body.username ? String(body.username) : undefined,
      userId: Number.isFinite(parsedUid) && parsedUid > 0 ? parsedUid : null,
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
    return await handleRedeem(req, {
      key: url.searchParams.get('key') || '',
      currentKey: url.searchParams.get('currentKey') || undefined,
      hwid: url.searchParams.get('hwid') || '',
      clientId: url.searchParams.get('clientId') || undefined,
      hwidSource: url.searchParams.get('hwidSource') || undefined,
      username: url.searchParams.get('username') || undefined,
      userId: Number.isFinite(parsedUid) && parsedUid > 0 ? parsedUid : null,
    });
  } catch (err) {
    return jsonResponse(
      { valid: false, message: err instanceof Error ? err.message : 'Server error.' },
      500
    );
  }
}

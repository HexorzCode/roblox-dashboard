import { jsonResponse, optionsResponse } from '@/lib/http';
import {
  checkRateLimit,
  getClientIp,
  sha256Hex,
  verifyLicenseKey,
} from '@/lib/key-store';

export const dynamic = 'force-dynamic';

export async function OPTIONS() {
  return optionsResponse();
}

async function handleVerify(req: Request, key: string, hwid: string, username?: string) {
  const ip = getClientIp(req);
  const allowed = await checkRateLimit(`verify:${sha256Hex(ip).slice(0, 16)}`, 60, 60);
  if (!allowed) {
    return jsonResponse(
      { valid: false, reason: 'rate_limited', message: 'Too many requests. Please wait a moment.' },
      429
    );
  }

  const result = await verifyLicenseKey({ key, hwid, username });
  return jsonResponse(result, result.valid ? 200 : 403);
}

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      key?: string;
      hwid?: string;
      username?: string;
    };
    return await handleVerify(
      req,
      String(body.key || ''),
      String(body.hwid || ''),
      body.username ? String(body.username) : undefined
    );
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
    return await handleVerify(
      req,
      url.searchParams.get('key') || '',
      url.searchParams.get('hwid') || '',
      url.searchParams.get('username') || undefined
    );
  } catch (err) {
    return jsonResponse(
      { valid: false, message: err instanceof Error ? err.message : 'Server error.' },
      500
    );
  }
}

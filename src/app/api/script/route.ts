import { jsonResponse, optionsResponse, textResponse } from '@/lib/http';
import { requireAdminResponse } from '@/lib/key-auth';
import { getLuaScript } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function resolvePort(req: Request): number {
  const hostHeader = req.headers.get('host') || '';
  const portMatch = hostHeader.match(/:(\d+)$/);
  if (portMatch) {
    const parsed = Number(portMatch[1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return Number(process.env.PORT) || 3456;
}

export async function OPTIONS() {
  return optionsResponse();
}

export async function GET(req: Request) {
  const denied = requireAdminResponse(req);
  if (denied) return denied;
  try {
    const url = new URL(req.url);
    const target = url.searchParams.get('target');
    const reqHost = req.headers.get('x-forwarded-host') || req.headers.get('host');
    const proto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() || null;
    const port = resolvePort(req);
    const adjusted = await getLuaScript({ target, reqHost, proto, port });
    return textResponse(adjusted, 200, 'text/plain; charset=utf-8');
  } catch {
    return jsonResponse({ ok: false, error: 'Script Lua tidak ditemukan' }, 500);
  }
}

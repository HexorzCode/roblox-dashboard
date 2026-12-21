import { jsonResponse, optionsResponse } from '@/lib/http';
import { requireAdminResponse } from '@/lib/key-auth';
import { getLanAddresses, getStorageMode } from '@/lib/store';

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
  const port = resolvePort(req);
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host') || `127.0.0.1:${port}`;
  const isCloud = Boolean(process.env.VERCEL);
  const protoHeader = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  const proto = protoHeader || (isCloud ? 'https' : 'http');
  const publicUrl = `${proto}://${host}`;
  const lanIps = isCloud ? [] : getLanAddresses();

  return jsonResponse({
    port,
    localUrl: `http://127.0.0.1:${port}`,
    reportLocalUrl: `http://127.0.0.1:${port}/api/report`,
    publicUrl,
    reportPublicUrl: `${publicUrl}/api/report`,
    isCloud,
    storageMode: getStorageMode(),
    lanIps,
    lanUrls: lanIps.map((ip) => `http://${ip}:${port}`),
    reportLanUrls: lanIps.map((ip) => `http://${ip}:${port}/api/report`),
  });
}

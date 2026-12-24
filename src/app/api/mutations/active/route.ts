import { jsonResponse, optionsResponse } from '@/lib/http';
import { checkMemoryRateLimit, getClientIp, sha256Hex } from '@/lib/key-store';
import {
  authorizeMutationRequest,
  listMutationSignals,
  redactMutationSignal,
} from '@/lib/mutation-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function OPTIONS() {
  return optionsResponse();
}

export async function GET(req: Request) {
  const ip = getClientIp(req);
  if (!checkMemoryRateLimit(`mut-get:${sha256Hex(ip).slice(0, 16)}`, 600, 60)) {
    return jsonResponse({ ok: false, error: 'Rate limited.' }, 429);
  }

  const auth = await authorizeMutationRequest(req, 'read');
  if (!auth.authorized) {
    return jsonResponse(
      {
        ok: false,
        reason: auth.reason || 'forbidden',
        error: auth.error || 'Forbidden: Premium / VIP key required.',
      },
      403
    );
  }

  try {
    const url = new URL(req.url);
    const mutation = url.searchParams.get('mutation') || undefined;
    const mutationsMulti = url.searchParams.getAll('mutations').flatMap((v) => v.split(','));
    const minSizeRaw = Number(url.searchParams.get('minSize'));
    const placeIdRaw = Number(url.searchParams.get('placeId'));
    const sinceRaw = Number(url.searchParams.get('since'));
    const limitRaw = Number(url.searchParams.get('limit'));
    const jobId = url.searchParams.get('jobId') || undefined;

    const signals = await listMutationSignals({
      status: 'active',
      mutation,
      mutations: mutationsMulti.filter((m) => m.trim().length > 0),
      minSize: Number.isFinite(minSizeRaw) && minSizeRaw > 0 ? minSizeRaw : undefined,
      placeId: Number.isFinite(placeIdRaw) && placeIdRaw > 0 ? placeIdRaw : undefined,
      since: Number.isFinite(sinceRaw) && sinceRaw > 0 ? sinceRaw : undefined,
      limit: Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : undefined,
      jobId,
    });

    return jsonResponse({
      ok: true,
      serverTime: Math.floor(Date.now() / 1000),
      count: signals.length,
      signals: signals.map(redactMutationSignal),
    });
  } catch (err) {
    return jsonResponse(
      { ok: false, error: err instanceof Error ? err.message : 'Failed to list active mutation signals.' },
      500
    );
  }
}

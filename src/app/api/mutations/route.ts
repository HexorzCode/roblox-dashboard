import { jsonResponse, optionsResponse } from '@/lib/http';
import { requireAdminResponse } from '@/lib/key-auth';
import { checkMemoryRateLimit, getClientIp, sha256Hex } from '@/lib/key-store';
import {
  authorizeMutationRequest,
  clearMutationSignals,
  listMutationSignals,
  redactMutationSignal,
  upsertMutationSignals,
} from '@/lib/mutation-store';
import { MAX_BODY_BYTES } from '@/lib/store';
import type { MutationSignalStatus } from '@/types/dashboard';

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
      { ok: false, reason: auth.reason, error: auth.error },
      auth.status || 401
    );
  }

  try {
    const url = new URL(req.url);
    const statusRaw = (url.searchParams.get('status') || 'active').trim().toLowerCase();
    const status: MutationSignalStatus | 'all' =
      statusRaw === 'all' || statusRaw === 'claimed' || statusRaw === 'expired'
        ? statusRaw
        : 'active';

    const mutation = url.searchParams.get('mutation') || undefined;
    const mutationsMulti = url.searchParams.getAll('mutations').flatMap((v) => v.split(','));
    const minSizeRaw = Number(url.searchParams.get('minSize'));
    const placeIdRaw = Number(url.searchParams.get('placeId'));
    const sinceRaw = Number(url.searchParams.get('since'));
    const limitRaw = Number(url.searchParams.get('limit'));
    const jobId = url.searchParams.get('jobId') || undefined;

    const signals = await listMutationSignals({
      status,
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
      { ok: false, error: err instanceof Error ? err.message : 'Failed to list mutation signals.' },
      500
    );
  }
}

export async function POST(req: Request) {
  const ip = getClientIp(req);
  if (!checkMemoryRateLimit(`mut-post:${sha256Hex(ip).slice(0, 16)}`, 600, 60)) {
    return jsonResponse({ ok: false, error: 'Rate limited.' }, 429);
  }

  const auth = await authorizeMutationRequest(req, 'write');
  if (!auth.authorized) {
    console.warn('[mutations][POST] rejected', auth.status, auth.reason);
    return jsonResponse(
      { ok: false, reason: auth.reason, error: auth.error },
      auth.status || 401
    );
  }

  try {
    const raw = await req.text();
    if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) {
      return jsonResponse({ ok: false, error: 'Payload too large.' }, 400);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw || '{}');
    } catch {
      return jsonResponse({ ok: false, error: 'Invalid JSON payload.' }, 400);
    }

    let items: unknown[] = [];
    if (Array.isArray(parsed)) {
      items = parsed;
    } else if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      if (Array.isArray(obj.signals)) {
        items = obj.signals;
      } else {
        items = [obj];
      }
    }

    const { accepted, rejected } = await upsertMutationSignals(items);
    if (accepted.length === 0) {
      return jsonResponse(
        { ok: false, accepted: 0, rejected, error: 'No valid mutation signal found (jobId required).' },
        400
      );
    }

    return jsonResponse({
      ok: true,
      serverTime: Math.floor(Date.now() / 1000),
      accepted: accepted.length,
      rejected,
      signals: accepted,
    });
  } catch (err) {
    return jsonResponse(
      { ok: false, error: err instanceof Error ? err.message : 'Failed to store mutation signals.' },
      500
    );
  }
}

export async function DELETE(req: Request) {
  const denied = requireAdminResponse(req);
  if (denied) return denied;
  try {
    const url = new URL(req.url);
    const mode = url.searchParams.get('mode') === 'all' ? 'all' : 'expired';
    const cleared = await clearMutationSignals(mode);
    return jsonResponse({ ok: true, mode, cleared });
  } catch (err) {
    return jsonResponse(
      { ok: false, error: err instanceof Error ? err.message : 'Failed to clear mutation signals.' },
      500
    );
  }
}

import { jsonResponse, optionsResponse } from '@/lib/http';
import { checkMemoryRateLimit, getClientIp, sha256Hex } from '@/lib/key-store';
import {
  authorizeMutationRequest,
  redactMutationSignal,
  updateMutationSignalStatus,
} from '@/lib/mutation-store';
import type { MutationSignalStatus } from '@/types/dashboard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function OPTIONS() {
  return optionsResponse();
}

export async function POST(req: Request) {
  const ip = getClientIp(req);
  if (!checkMemoryRateLimit(`mut-ack:${sha256Hex(ip).slice(0, 16)}`, 180, 60)) {
    return jsonResponse({ ok: false, error: 'Rate limited.' }, 429);
  }

  const auth = await authorizeMutationRequest(req, 'claim');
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
    const body = (await req.json().catch(() => ({}))) as {
      id?: string;
      signalId?: string;
      status?: string;
    };
    const id = String(body.id || body.signalId || '').trim();
    if (!id) {
      return jsonResponse({ ok: false, error: 'Missing signal id.' }, 400);
    }

    const rawStatus = String(body.status || 'claimed').trim().toLowerCase();
    if (rawStatus !== 'claimed' && rawStatus !== 'gone' && rawStatus !== 'expired') {
      return jsonResponse(
        { ok: false, error: 'Invalid status. Allowed: claimed, gone, expired.' },
        400
      );
    }

    const mappedStatus: MutationSignalStatus = rawStatus === 'claimed' ? 'claimed' : 'expired';
    const updated = await updateMutationSignalStatus(id, mappedStatus);
    if (!updated) {
      return jsonResponse({
        ok: true,
        id,
        ack: rawStatus,
        status: mappedStatus,
        alreadyGone: true,
      });
    }

    return jsonResponse({
      ok: true,
      id,
      ack: rawStatus,
      status: mappedStatus,
      signal: redactMutationSignal(updated),
    });
  } catch (err) {
    return jsonResponse(
      { ok: false, error: err instanceof Error ? err.message : 'Failed to acknowledge signal.' },
      500
    );
  }
}

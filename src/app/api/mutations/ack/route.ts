import { jsonResponse, optionsResponse } from '@/lib/http';
import { checkMemoryRateLimit, getClientIp, sha256Hex } from '@/lib/key-store';
import {
  authorizeMutationRequest,
  redactMutationSignal,
  updateMutationSignalStatus,
  updateMutationSignalsByJobId,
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
      jobId?: string;
      status?: string;
      scope?: string;
      reason?: string;
    };
    const id = String(body.id || body.signalId || '').trim();
    const jobId = String(body.jobId || '').trim().slice(0, 128);
    const scopeRaw = String(body.scope || '').trim().toLowerCase();
    const reasonRaw = String(body.reason || '').trim().toLowerCase();
    const rawStatus = String(body.status || 'claimed').trim().toLowerCase();

    if (
      rawStatus !== 'claimed' &&
      rawStatus !== 'gone' &&
      rawStatus !== 'expired' &&
      rawStatus !== 'night_reset'
    ) {
      return jsonResponse(
        { ok: false, error: 'Invalid status. Allowed: claimed, gone, expired, night_reset.' },
        400
      );
    }

    const mappedStatus: MutationSignalStatus = rawStatus === 'claimed' ? 'claimed' : 'expired';
    const isServerScope =
      scopeRaw === 'server' ||
      rawStatus === 'night_reset' ||
      reasonRaw === 'night_reset' ||
      reasonRaw === 'server_empty' ||
      (!id && Boolean(jobId));

    if (isServerScope) {
      if (!jobId) {
        return jsonResponse({ ok: false, error: 'Missing jobId for server ACK.' }, 400);
      }
      const updatedList = await updateMutationSignalsByJobId(jobId, mappedStatus, {
        onlyActive: true,
      });
      return jsonResponse({
        ok: true,
        scope: 'server',
        jobId,
        ack: rawStatus,
        reason: reasonRaw || null,
        status: mappedStatus,
        updatedCount: updatedList.length,
        signals: updatedList.map(redactMutationSignal),
      });
    }

    if (!id) {
      return jsonResponse({ ok: false, error: 'Missing signal id or jobId.' }, 400);
    }

    const updated = await updateMutationSignalStatus(id, mappedStatus);
    if (!updated) {
      return jsonResponse({
        ok: true,
        scope: 'signal',
        id,
        ack: rawStatus,
        status: mappedStatus,
        alreadyGone: true,
      });
    }

    return jsonResponse({
      ok: true,
      scope: 'signal',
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

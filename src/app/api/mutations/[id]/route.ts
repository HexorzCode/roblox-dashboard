import { jsonResponse, optionsResponse } from '@/lib/http';
import { requireAdminResponse } from '@/lib/key-auth';
import {
  authorizeMutationRequest,
  deleteMutationSignal,
  redactMutationSignal,
  updateMutationSignalStatus,
} from '@/lib/mutation-store';
import type { MutationSignalStatus } from '@/types/dashboard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function OPTIONS() {
  return optionsResponse();
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await authorizeMutationRequest(req, 'claim');
  if (!auth.authorized) {
    return jsonResponse(
      { ok: false, reason: auth.reason, error: auth.error },
      auth.status || 401
    );
  }

  try {
    const { id } = await context.params;
    const cleanId = decodeURIComponent(id || '').trim();
    if (!cleanId) {
      return jsonResponse({ ok: false, error: 'Missing signal id.' }, 400);
    }

    const body = (await req.json().catch(() => ({}))) as { status?: string };
    const statusRaw = String(body.status || '').trim().toLowerCase();
    if (statusRaw !== 'active' && statusRaw !== 'claimed' && statusRaw !== 'expired') {
      return jsonResponse(
        { ok: false, error: 'Invalid status. Allowed: active, claimed, expired.' },
        400
      );
    }

    if (statusRaw === 'claimed' || statusRaw === 'expired') {
      const deleted = await deleteMutationSignal(cleanId);
      return jsonResponse({
        ok: true,
        deleted,
        signal: { id: cleanId, status: statusRaw },
      });
    }

    const updated = await updateMutationSignalStatus(
      cleanId,
      statusRaw as MutationSignalStatus
    );
    if (!updated) {
      return jsonResponse({ ok: false, error: 'Mutation signal not found.' }, 404);
    }
    return jsonResponse({ ok: true, signal: redactMutationSignal(updated) });
  } catch (err) {
    return jsonResponse(
      { ok: false, error: err instanceof Error ? err.message : 'Failed to update signal.' },
      500
    );
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const denied = requireAdminResponse(req);
  if (denied) return denied;
  try {
    const { id } = await context.params;
    const cleanId = decodeURIComponent(id || '').trim();
    if (!cleanId) {
      return jsonResponse({ ok: false, error: 'Missing signal id.' }, 400);
    }
    const deleted = await deleteMutationSignal(cleanId);
    if (!deleted) {
      return jsonResponse({ ok: false, error: 'Mutation signal not found.' }, 404);
    }
    return jsonResponse({ ok: true, deleted: true });
  } catch (err) {
    return jsonResponse(
      { ok: false, error: err instanceof Error ? err.message : 'Failed to delete signal.' },
      500
    );
  }
}

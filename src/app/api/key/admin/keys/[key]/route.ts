import { jsonResponse } from '@/lib/http';
import { isAdminRequest } from '@/lib/key-auth';
import {
  deleteKeyRecord,
  formatPublicKey,
  getKeyRecord,
  removeKeyHwidIndex,
  saveKeyRecord,
} from '@/lib/key-store';

export const dynamic = 'force-dynamic';

export async function POST(
  req: Request,
  context: { params: Promise<{ key: string }> }
) {
  if (!isAdminRequest(req)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }
  try {
    const { key: rawKey } = await context.params;
    const rec = await getKeyRecord(decodeURIComponent(rawKey));
    if (!rec) {
      return jsonResponse({ error: 'Key tidak ditemukan.' }, 404);
    }

    const body = (await req.json().catch(() => ({}))) as {
      action?: 'revoke' | 'restore' | 'reset-hwid' | 'toggle-hwid' | 'extend';
      hours?: number;
    };

    switch (body.action) {
      case 'revoke':
        await removeKeyHwidIndex(rec);
        rec.revoked = true;
        break;
      case 'restore':
        rec.revoked = false;
        break;
      case 'reset-hwid':
        await removeKeyHwidIndex(rec);
        rec.hwidHash = null;
        rec.hwidHashGlobal = null;
        rec.clientIdHash = null;
        rec.hwidDisplay = null;
        rec.hwidSource = null;
        rec.hwidBoundAt = null;
        rec.hwidMismatchCount = 0;
        rec.lastMismatch = null;
        break;
      case 'toggle-hwid':
        rec.bindHwid = !rec.bindHwid;
        if (!rec.bindHwid) {
          await removeKeyHwidIndex(rec);
          rec.hwidHash = null;
          rec.hwidHashGlobal = null;
          rec.clientIdHash = null;
          rec.hwidDisplay = null;
          rec.hwidSource = null;
          rec.hwidBoundAt = null;
          rec.hwidMismatchCount = 0;
          rec.lastMismatch = null;
        }
        break;
      case 'extend': {
        const hours = Number(body.hours || 12);
        if (!Number.isFinite(hours) || hours <= 0) {
          return jsonResponse({ error: 'Durasi extend tidak valid.' }, 400);
        }
        const base = rec.expiresAt && rec.expiresAt > Date.now() ? rec.expiresAt : Date.now();
        rec.expiresAt = base + Math.round(hours * 3600 * 1000);
        break;
      }
      default:
        return jsonResponse({ error: 'Aksi tidak dikenal.' }, 400);
    }

    await saveKeyRecord(rec);
    return jsonResponse({ ok: true, key: formatPublicKey(rec) });
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Gagal memperbarui key.' },
      500
    );
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ key: string }> }
) {
  if (!isAdminRequest(req)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }
  try {
    const { key: rawKey } = await context.params;
    const ok = await deleteKeyRecord(decodeURIComponent(rawKey));
    if (!ok) {
      return jsonResponse({ error: 'Key tidak ditemukan.' }, 404);
    }
    return jsonResponse({ ok: true });
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Gagal menghapus key.' },
      500
    );
  }
}

import { jsonResponse } from '@/lib/http';
import { isAdminRequest } from '@/lib/key-auth';
import {
  createLicenseKey,
  formatPublicKey,
  getKeyConfigStatus,
  getPostbackDebug,
  listAllKeysAndStats,
} from '@/lib/key-store';
import type { KeyKind } from '@/lib/key-types';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  if (!isAdminRequest(req)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }
  try {
    const [data, lastPostbackDebug] = await Promise.all([
      listAllKeysAndStats(),
      getPostbackDebug(),
    ]);
    const config = {
      ...getKeyConfigStatus(req),
      lastPostbackDebug,
    };
    return jsonResponse({
      ...data,
      config,
    });
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Gagal memuat daftar key.' },
      500
    );
  }
}

export async function POST(req: Request) {
  if (!isAdminRequest(req)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }
  try {
    const body = (await req.json().catch(() => ({}))) as {
      kind?: KeyKind;
      ttlHours?: number | null;
      note?: string;
      bindHwid?: boolean;
      count?: number;
    };

    const rawKind = String(body.kind || 'vip').toLowerCase();
    const kind: KeyKind = rawKind === 'free' ? 'free' : 'vip';
    const rawTtl = body.ttlHours;
    let ttlHours: number | null = null;
    if (rawTtl !== null && rawTtl !== undefined && rawTtl !== 0) {
      const n = Number(rawTtl);
      if (!Number.isFinite(n) || n < 0) {
        return jsonResponse({ error: 'ttlHours tidak valid.' }, 400);
      }
      ttlHours = n === 0 ? null : Math.min(24 * 365 * 5, n);
    }

    const count = Math.min(25, Math.max(1, Math.floor(Number(body.count || 1))));
    const created = [];
    for (let i = 0; i < count; i++) {
      const rec = await createLicenseKey({
        kind,
        ttlHours,
        note: body.note ? String(body.note) : kind === 'vip' ? 'Premium Manual' : 'Manual Key',
        bindHwid: body.bindHwid ?? true,
        source: 'admin',
      });
      created.push(formatPublicKey(rec));
    }

    return jsonResponse({ ok: true, created });
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Gagal membuat key.' },
      500
    );
  }
}

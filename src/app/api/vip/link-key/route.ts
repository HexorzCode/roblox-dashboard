import { NextResponse } from 'next/server';
import {
  findKeysByOwnerDiscordId,
  linkVipKeyToDiscordId,
  maskKeyCode,
} from '@/lib/key-store';
import { isValidVipBotSecret } from '@/lib/vip-store';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  if (!isValidVipBotSecret(req)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }
  const url = new URL(req.url);
  const discordUserId = (url.searchParams.get('discordUserId') || '').trim();
  if (!discordUserId) {
    return NextResponse.json({ ok: false, error: 'discordUserId is required' }, { status: 400 });
  }

  const now = Date.now();
  const records = await findKeysByOwnerDiscordId(discordUserId);
  const keys = records
    .filter((r) => r.kind === 'vip')
    .map((r) => {
      const expired = r.expiresAt !== null && now > r.expiresAt;
      const status = r.revoked ? 'revoked' : expired ? 'expired' : 'active';
      return {
        keyMasked: maskKeyCode(r.key),
        kind: r.kind,
        status,
        expiresAt: r.expiresAt,
        hwidBound: Boolean(r.hwidHash),
        hwidResetCount: Number(r.hwidResetCount || 0),
        createdAt: r.createdAt,
      };
    });

  return NextResponse.json({ ok: true, count: keys.length, keys });
}

export async function POST(req: Request) {
  if (!isValidVipBotSecret(req)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  let body: { key?: string; discordUserId?: string; discordUsername?: string } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON' }, { status: 400 });
  }

  const key = String(body.key || '').trim();
  const discordUserId = String(body.discordUserId || '').trim();
  if (!key || !discordUserId) {
    return NextResponse.json(
      { ok: false, reason: 'missing_fields', error: 'key and discordUserId are required' },
      { status: 400 }
    );
  }

  const res = await linkVipKeyToDiscordId({ key, discordUserId });
  if (!res.ok || !res.record) {
    let status = 400;
    if (res.reason === 'not_found') status = 404;
    else if (
      res.reason === 'not_premium' ||
      res.reason === 'revoked' ||
      res.reason === 'expired' ||
      res.reason === 'key_owned_by_other'
    ) {
      status = 403;
    }
    return NextResponse.json(
      { ok: false, reason: res.reason || 'invalid', error: res.error || 'Failed to link key.' },
      { status }
    );
  }

  const rec = res.record;
  return NextResponse.json({
    ok: true,
    alreadyLinked: Boolean(res.alreadyLinked),
    keyMasked: maskKeyCode(rec.key),
    expiresAt: rec.expiresAt,
    hwidBound: Boolean(rec.hwidHash),
    message: res.alreadyLinked
      ? 'This Premium Key is already linked and synced with your Discord account.'
      : 'Premium Key linked permanently to your Discord account and synced with the website dashboard.',
  });
}

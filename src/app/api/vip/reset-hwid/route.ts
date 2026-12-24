import { NextResponse } from 'next/server';
import {
  getDiscordHwidResetCooldown,
  resetPremiumKeyHwidSelfService,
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
  const cd = await getDiscordHwidResetCooldown(discordUserId);
  return NextResponse.json({ ok: true, ...cd });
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
  const discordUsername = String(body.discordUsername || '').trim();

  if (!key || !discordUserId) {
    return NextResponse.json(
      { ok: false, reason: 'missing_fields', error: 'key and discordUserId are required' },
      { status: 400 }
    );
  }

  const res = await resetPremiumKeyHwidSelfService({ key, discordUserId, discordUsername });
  if (res.ok) {
    return NextResponse.json(res, { status: 200 });
  }

  let status = 400;
  if (res.reason === 'cooldown') status = 429;
  else if (res.reason === 'not_found') status = 404;
  else if (
    res.reason === 'not_premium' ||
    res.reason === 'revoked' ||
    res.reason === 'expired' ||
    res.reason === 'key_owned_by_other'
  ) {
    status = 403;
  }

  return NextResponse.json(res, { status });
}

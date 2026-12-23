import { NextResponse } from 'next/server';
import { isValidVipBotSecret } from '@/lib/vip-store';
import { createLicenseKey, listAllKeysAndStats } from '@/lib/key-store';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!isValidVipBotSecret(req)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  let body: { giveawayId?: string; discordUserId?: string } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON' }, { status: 400 });
  }

  const giveawayId = String(body.giveawayId || '').trim();
  const discordUserId = String(body.discordUserId || '').trim();
  if (!/^\d{17,20}$/.test(giveawayId) || !/^\d{17,20}$/.test(discordUserId)) {
    return NextResponse.json({ ok: false, error: 'Valid giveawayId and discordUserId are required.' }, { status: 400 });
  }

  try {
    const note = `Discord giveaway ${giveawayId} ${discordUserId}`;
    const { keys } = await listAllKeysAndStats();
    const existing = keys.find((key) => key.note === note);
    if (existing) {
      if (existing.kind !== 'vip' || existing.revoked || existing.expired) {
        return NextResponse.json({ ok: false, error: 'The giveaway key already exists but is no longer active.' }, { status: 409 });
      }
      return NextResponse.json({
        ok: true,
        key: existing.key,
        expiresAt: existing.expiresAt,
        reused: true,
      });
    }

    const key = await createLicenseKey({
      kind: 'vip',
      ttlHours: 12,
      note,
      bindHwid: true,
      source: 'admin',
    });
    return NextResponse.json({
      ok: true,
      key: key.key,
      expiresAt: key.expiresAt,
      reused: false,
    });
  } catch (error) {
    console.error('[GiveawayKey] Failed to issue premium key:', error instanceof Error ? error.message : error);
    return NextResponse.json({ ok: false, error: 'Could not issue the giveaway Premium Key.' }, { status: 500 });
  }
}

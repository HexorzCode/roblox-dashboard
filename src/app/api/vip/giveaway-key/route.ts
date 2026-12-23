import { NextResponse } from 'next/server';
import { isValidVipBotSecret } from '@/lib/vip-store';
import { createLicenseKey, listAllKeysAndStats } from '@/lib/key-store';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!isValidVipBotSecret(req)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  let body: { giveawayId?: string; discordUserId?: string; kind?: string; ttlHours?: number } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON' }, { status: 400 });
  }

  const giveawayId = String(body.giveawayId || '').trim();
  const discordUserId = String(body.discordUserId || '').trim();
  const kind = body.kind === 'free' ? 'free' : body.kind === 'vip' ? 'vip' : null;
  const ttlHours = Number(body.ttlHours);
  if (!/^\d{17,20}$/.test(giveawayId) || !/^\d{17,20}$/.test(discordUserId)) {
    return NextResponse.json({ ok: false, error: 'Valid giveawayId and discordUserId are required.' }, { status: 400 });
  }
  if (!kind || !Number.isInteger(ttlHours) || ttlHours < 1 || ttlHours > 720) {
    return NextResponse.json({ ok: false, error: 'Choose a valid key type and duration from 1 to 720 hours.' }, { status: 400 });
  }

  try {
    const note = `Discord giveaway ${giveawayId} ${discordUserId} ${kind} ${ttlHours}h`;
    const { keys } = await listAllKeysAndStats();
    const existing = keys.find((key) => key.note === note);
    if (existing) {
      if (existing.kind !== kind || existing.revoked || existing.expired) {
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
      kind,
      ttlHours,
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
    console.error('[GiveawayKey] Failed to issue giveaway key:', error instanceof Error ? error.message : error);
    return NextResponse.json({ ok: false, error: 'Could not issue the giveaway key.' }, { status: 500 });
  }
}

import { NextResponse } from 'next/server';
import {
  createVipOrder,
  getSociabuzzUrl,
  isValidVipBotSecret,
  isValidVipCurrency,
  VIP_CURRENCIES,
  VIP_PLANS,
  type VipCurrencyCode,
  type VipPlanId,
} from '@/lib/vip-store';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!isValidVipBotSecret(req)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  let body: {
    planId?: string;
    currency?: string;
    discordUserId?: string;
    discordUsername?: string;
  } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON' }, { status: 400 });
  }

  const planId = String(body.planId || '').trim() as VipPlanId;
  if (!(planId in VIP_PLANS)) {
    return NextResponse.json({ ok: false, error: 'Invalid planId. Use 3d, 7d, or 30d.' }, { status: 400 });
  }

  let currency: VipCurrencyCode = 'IDR';
  if (body.currency !== undefined && String(body.currency).trim() !== '') {
    const rawCurrency = String(body.currency).trim().toUpperCase();
    if (!isValidVipCurrency(rawCurrency)) {
      const supported = VIP_CURRENCIES.map((c) => c.code).join(', ');
      return NextResponse.json(
        { ok: false, error: `Invalid currency. Supported: ${supported}.` },
        { status: 400 }
      );
    }
    currency = rawCurrency;
  }

  const discordUserId = String(body.discordUserId || '').trim();
  const discordUsername = String(body.discordUsername || 'unknown').trim();
  if (!discordUserId) {
    return NextResponse.json({ ok: false, error: 'discordUserId is required' }, { status: 400 });
  }

  const order = await createVipOrder({ planId, currency, discordUserId, discordUsername });
  return NextResponse.json({
    ok: true,
    order,
    paymentUrl: getSociabuzzUrl(),
  });
}

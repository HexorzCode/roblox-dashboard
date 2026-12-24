import { NextResponse } from 'next/server';
import {
  createVipOrder,
  findPendingOrderByAmount,
  fulfillVipOrder,
  getVipOrder,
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
    orderCode?: string;
    planId?: string;
    currency?: string;
    discordUserId?: string;
    discordUsername?: string;
    matchMode?: string;
    ttlHours?: number;
  } = {};

  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON' }, { status: 400 });
  }

  const rawOrderCode = String(body.orderCode || '').trim();
  const matchMode = body.matchMode === 'unique_amount' ? 'unique_amount' : 'order_code';
  const rawTtl = Number(body.ttlHours);
  const ttlHours = Number.isFinite(rawTtl) && rawTtl > 0 ? Math.min(24, Math.max(0.1, rawTtl)) : 1;

  let order;
  if (rawOrderCode) {
    order = await getVipOrder(rawOrderCode);
    if (!order) {
      return NextResponse.json({ ok: false, error: `Order ${rawOrderCode} not found` }, { status: 404 });
    }
    if (order.status === 'expired') {
      return NextResponse.json({ ok: false, error: `Order ${order.orderCode} has expired` }, { status: 400 });
    }
  } else {
    const planId = String(body.planId || '3d').trim() as VipPlanId;
    if (!(planId in VIP_PLANS)) {
      return NextResponse.json({ ok: false, error: 'Invalid planId. Use 3d, 7d, or 30d.' }, { status: 400 });
    }

    let currency: VipCurrencyCode = 'IDR';
    if (body.currency !== undefined && String(body.currency).trim() !== '') {
      const upper = String(body.currency).trim().toUpperCase();
      if (!isValidVipCurrency(upper)) {
        const supported = VIP_CURRENCIES.map((c) => c.code).join(', ');
        return NextResponse.json({ ok: false, error: `Invalid currency. Supported: ${supported}.` }, { status: 400 });
      }
      currency = upper;
    }

    const discordUserId = String(body.discordUserId || '').trim();
    const discordUsername = String(body.discordUsername || 'TestUser').trim();
    if (!discordUserId) {
      return NextResponse.json(
        { ok: false, error: 'discordUserId is required when orderCode is omitted' },
        { status: 400 }
      );
    }

    order = await createVipOrder({ planId, currency, discordUserId, discordUsername });
  }

  let matchedBy: 'order_code' | 'unique_amount' = 'order_code';
  if (matchMode === 'unique_amount' && (order.currency || 'IDR') === 'IDR' && (order.uniqueCode || 0) > 0) {
    const found = await findPendingOrderByAmount(order.amountIdr);
    if (!found || found.orderCode !== order.orderCode) {
      return NextResponse.json(
        {
          ok: false,
          error: `Unique amount lookup mismatch for ${order.orderCode} (expected ${order.amountIdr}, found ${found?.orderCode || 'none'})`,
        },
        { status: 400 }
      );
    }
    matchedBy = 'unique_amount';
  }

  const orderCurrency = order.currency || 'IDR';
  const res = await fulfillVipOrder({
    orderCode: order.orderCode,
    amountIdr: order.amountIdr,
    paidCurrency: orderCurrency,
    paidAmount: order.expectedAmount ?? order.amountIdr,
    settledAmountIdr: order.baseAmountIdr || order.amountIdr,
    supporterName: 'Test Buyer',
    paymentRef: `TEST-${Date.now()}`,
    isTest: true,
    ttlHoursOverride: ttlHours,
  });

  if (!res.ok || !res.order) {
    return NextResponse.json({ ok: false, error: res.reason }, { status: 400 });
  }

  return NextResponse.json({
    ok: true,
    matchedBy,
    testTtlHours: ttlHours,
    order: res.order,
  });
}

import { jsonResponse } from '@/lib/http';
import { requireAdminResponse } from '@/lib/key-auth';
import {
  confirmVipOrderManually,
  createVipOrder,
  fulfillVipOrder,
  isValidVipCurrency,
  listRecentVipOrders,
  VIP_PLANS,
  type VipCurrencyCode,
  type VipPlanId,
} from '@/lib/vip-store';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const unauth = requireAdminResponse(req);
  if (unauth) return unauth;
  try {
    const orders = await listRecentVipOrders(60);
    return jsonResponse({ ok: true, orders });
  } catch (err) {
    return jsonResponse(
      { ok: false, error: err instanceof Error ? err.message : 'Failed to load VIP orders.' },
      500
    );
  }
}

export async function POST(req: Request) {
  const unauth = requireAdminResponse(req);
  if (unauth) return unauth;
  try {
    const body = (await req.json().catch(() => ({}))) as {
      action?: 'confirm' | 'test-delivery';
      orderCode?: string;
      planId?: string;
      currency?: string;
      discordUserId?: string;
      discordUsername?: string;
      ttlHours?: number;
    };

    if (body.action === 'confirm') {
      const code = String(body.orderCode || '').trim();
      if (!code) {
        return jsonResponse({ ok: false, error: 'orderCode is required.' }, 400);
      }
      const res = await confirmVipOrderManually({
        orderCode: code,
        confirmedBy: 'Dashboard Admin',
      });
      if (!res.ok) {
        return jsonResponse(
          { ok: false, error: res.reason },
          res.reason === 'order_not_found' ? 404 : 400
        );
      }
      return jsonResponse({ ok: true, alreadyPaid: Boolean(res.alreadyPaid), order: res.order });
    }

    if (body.action === 'test-delivery') {
      const planId = String(body.planId || '3d').trim() as VipPlanId;
      if (!(planId in VIP_PLANS)) {
        return jsonResponse({ ok: false, error: 'Invalid planId.' }, 400);
      }
      const rawCur = String(body.currency || 'IDR').trim().toUpperCase();
      const currency: VipCurrencyCode = isValidVipCurrency(rawCur) ? rawCur : 'IDR';
      const discordUserId = String(body.discordUserId || '').trim();
      const discordUsername = String(body.discordUsername || 'DashboardTest').trim();
      if (!discordUserId) {
        return jsonResponse({ ok: false, error: 'Discord User ID is required.' }, 400);
      }
      const rawTtl = Number(body.ttlHours);
      const ttlHours = Number.isFinite(rawTtl) && rawTtl > 0 ? Math.min(24, Math.max(0.1, rawTtl)) : 1;

      const order = await createVipOrder({ planId, currency, discordUserId, discordUsername });
      const fulfilled = await fulfillVipOrder({
        orderCode: order.orderCode,
        amountIdr: order.amountIdr,
        paidCurrency: currency,
        paidAmount: order.expectedAmount ?? order.amountIdr,
        settledAmountIdr: order.baseAmountIdr || order.amountIdr,
        supporterName: 'Dashboard Test Buyer',
        paymentRef: `TEST-${Date.now()}`,
        isTest: true,
        ttlHoursOverride: ttlHours,
      });
      if (!fulfilled.ok || !fulfilled.order) {
        return jsonResponse({ ok: false, error: fulfilled.reason }, 400);
      }
      return jsonResponse({ ok: true, order: fulfilled.order });
    }

    return jsonResponse({ ok: false, error: 'Unknown action.' }, 400);
  } catch (err) {
    return jsonResponse(
      { ok: false, error: err instanceof Error ? err.message : 'Action failed.' },
      500
    );
  }
}

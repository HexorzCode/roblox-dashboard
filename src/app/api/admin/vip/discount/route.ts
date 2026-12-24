import { jsonResponse } from '@/lib/http';
import { requireAdminResponse } from '@/lib/key-auth';
import { isDiscordConfigured, refreshLiveShopPanel } from '@/lib/discord-rest';
import {
  computeDiscountedPlanPrice,
  getLiveUsdRates,
  getVipDiscount,
  saveVipDiscount,
  VIP_CURRENCIES,
  VIP_PLANS,
  type VipCurrencyCode,
  type VipPlanId,
} from '@/lib/vip-store';

export const dynamic = 'force-dynamic';

function buildPlansPreview(
  rates: Record<VipCurrencyCode, number>,
  discount: Awaited<ReturnType<typeof getVipDiscount>>
) {
  const now = Date.now();
  return Object.fromEntries(
    (Object.keys(VIP_PLANS) as VipPlanId[]).map((id) => {
      const originalPrices = {} as Record<VipCurrencyCode, number>;
      const prices = {} as Record<VipCurrencyCode, number>;
      let discountPercent = 0;
      for (const c of VIP_CURRENCIES) {
        const res = computeDiscountedPlanPrice(id, c.code, rates, discount, now);
        originalPrices[c.code] = res.originalPrice;
        prices[c.code] = res.finalPrice;
        if (res.discounted) discountPercent = res.discountPercent;
      }
      return [id, { ...VIP_PLANS[id], originalPrices, prices, discountPercent }];
    })
  );
}

export async function GET(req: Request) {
  const unauth = requireAdminResponse(req);
  if (unauth) return unauth;
  const [discount, fx] = await Promise.all([getVipDiscount(), getLiveUsdRates()]);
  return jsonResponse({
    ok: true,
    discount,
    rates: fx.rates,
    rateSource: fx.source,
    plans: buildPlansPreview(fx.rates, discount),
    discordConfigured: isDiscordConfigured(),
  });
}

export async function POST(req: Request) {
  const unauth = requireAdminResponse(req);
  if (unauth) return unauth;
  try {
    const body = (await req.json().catch(() => ({}))) as {
      enabled?: boolean;
      label?: string;
      percent?: number;
      plans?: VipPlanId[];
      startsAt?: number | null;
      expiresAt?: number | null;
      refreshDiscordPanel?: boolean;
    };

    const discount = await saveVipDiscount({
      enabled: body.enabled,
      label: body.label,
      percent: body.percent,
      plans: body.plans,
      startsAt: body.startsAt ?? null,
      expiresAt: body.expiresAt ?? null,
    });

    const fx = await getLiveUsdRates();
    let discordRefresh:
      | { ok: true; mode: 'edited' | 'posted'; channelId: string; messageId: string }
      | { ok: false; error: string }
      | null = null;

    if (body.refreshDiscordPanel && isDiscordConfigured()) {
      try {
        const res = await refreshLiveShopPanel(fx.rates, discount);
        discordRefresh = { ok: true, ...res };
      } catch (err) {
        discordRefresh = {
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to update Discord shop panel.',
        };
      }
    }

    return jsonResponse({
      ok: true,
      discount,
      rates: fx.rates,
      rateSource: fx.source,
      plans: buildPlansPreview(fx.rates, discount),
      discordConfigured: isDiscordConfigured(),
      discordRefresh,
    });
  } catch (err) {
    return jsonResponse(
      { ok: false, error: err instanceof Error ? err.message : 'Failed to save discount.' },
      500
    );
  }
}

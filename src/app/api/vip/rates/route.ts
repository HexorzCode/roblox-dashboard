import { NextResponse } from 'next/server';
import {
  computeDiscountedPlanPrice,
  getLiveUsdRates,
  getVipDiscount,
  VIP_CURRENCIES,
  VIP_PLANS,
  type VipCurrencyCode,
  type VipPlanId,
} from '@/lib/vip-store';

export const dynamic = 'force-dynamic';

export async function GET() {
  const [{ rates, updatedAt, source }, discount] = await Promise.all([
    getLiveUsdRates(),
    getVipDiscount(),
  ]);
  const now = Date.now();

  const plans = Object.fromEntries(
    (Object.keys(VIP_PLANS) as VipPlanId[]).map((id) => {
      const originalPrices = {} as Record<VipCurrencyCode, number>;
      const prices = {} as Record<VipCurrencyCode, number>;
      let discountPercent = 0;

      for (const c of VIP_CURRENCIES) {
        const res = computeDiscountedPlanPrice(id, c.code, rates, discount, now);
        originalPrices[c.code] = res.originalPrice;
        prices[c.code] = res.finalPrice;
        if (res.discounted) {
          discountPercent = res.discountPercent;
        }
      }

      return [
        id,
        {
          ...VIP_PLANS[id],
          originalPrices,
          prices,
          discountPercent,
        },
      ];
    })
  );

  return NextResponse.json({
    ok: true,
    base: 'USD',
    source,
    updatedAt,
    rates,
    discount,
    plans,
  });
}

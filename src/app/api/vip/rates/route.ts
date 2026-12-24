import { NextResponse } from 'next/server';
import { computeAllPlanPrices, getLiveUsdRates, VIP_PLANS, type VipPlanId } from '@/lib/vip-store';

export const dynamic = 'force-dynamic';

export async function GET() {
  const { rates, updatedAt, source } = await getLiveUsdRates();
  const allPrices = computeAllPlanPrices(rates);
  const plans = Object.fromEntries(
    (Object.keys(VIP_PLANS) as VipPlanId[]).map((id) => [
      id,
      {
        ...VIP_PLANS[id],
        prices: allPrices[id],
      },
    ])
  );

  return NextResponse.json({
    ok: true,
    base: 'USD',
    source,
    updatedAt,
    rates,
    plans,
  });
}

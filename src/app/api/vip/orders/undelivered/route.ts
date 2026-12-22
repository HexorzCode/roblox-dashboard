import { NextResponse } from 'next/server';
import { isValidVipBotSecret, listUndeliveredPaidOrders } from '@/lib/vip-store';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  if (!isValidVipBotSecret(req)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }
  const orders = await listUndeliveredPaidOrders();
  return NextResponse.json({ ok: true, orders });
}

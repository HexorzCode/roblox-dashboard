import { NextResponse } from 'next/server';
import { getVipOrder, isValidVipBotSecret } from '@/lib/vip-store';

export const dynamic = 'force-dynamic';

export async function GET(
  req: Request,
  context: { params: Promise<{ code: string }> }
) {
  if (!isValidVipBotSecret(req)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  const { code } = await context.params;
  const order = await getVipOrder(code);
  if (!order) {
    return NextResponse.json({ ok: false, error: 'Order not found' }, { status: 404 });
  }

  return NextResponse.json({ ok: true, order });
}

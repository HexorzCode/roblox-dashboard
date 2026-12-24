import { NextResponse } from 'next/server';
import { confirmVipOrderManually, isValidVipBotSecret } from '@/lib/vip-store';

export const dynamic = 'force-dynamic';

export async function POST(
  req: Request,
  context: { params: Promise<{ code: string }> }
) {
  if (!isValidVipBotSecret(req)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  let body: { confirmedBy?: string } = {};
  try {
    const text = await req.text();
    body = text ? (JSON.parse(text) as typeof body) : {};
  } catch {
    body = {};
  }

  const { code } = await context.params;
  const confirmedBy = String(body.confirmedBy || 'Admin').trim() || 'Admin';
  const res = await confirmVipOrderManually({ orderCode: code, confirmedBy });

  if (!res.ok) {
    const status = res.reason === 'order_not_found' ? 404 : 400;
    return NextResponse.json({ ok: false, error: res.reason }, { status });
  }

  return NextResponse.json({
    ok: true,
    alreadyPaid: Boolean(res.alreadyPaid),
    order: res.order,
  });
}

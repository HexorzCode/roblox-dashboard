import { NextResponse } from 'next/server';
import {
  extractOrderCode,
  findPendingOrderByAmount,
  fulfillVipOrder,
  isValidSociabuzzToken,
  recordUnmatchedWebhook,
} from '@/lib/vip-store';

export const dynamic = 'force-dynamic';

function parseAmount(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.round(raw);
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/[^0-9.]/g, '');
    const n = Number(cleaned);
    if (Number.isFinite(n)) return Math.round(n);
  }
  return 0;
}

export async function POST(req: Request) {
  let payload: Record<string, unknown> = {};
  try {
    const text = await req.text();
    payload = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const bodyToken =
    (typeof payload.token === 'string' && payload.token) ||
    (typeof payload.webhook_token === 'string' && payload.webhook_token) ||
    null;

  if (!isValidSociabuzzToken(req, bodyToken)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized webhook token' }, { status: 401 });
  }

  // Support both flat SociaBuzz payloads and nested { data: {...} } payloads.
  const data =
    payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)
      ? (payload.data as Record<string, unknown>)
      : payload;

  const message = String(
    data.message ?? data.comment ?? data.note ?? data.support_message ?? payload.message ?? ''
  ).trim();
  const supporterName = String(
    data.supporter_name ?? data.supporter ?? data.name ?? data.from ?? data.email_supporter ?? 'Supporter'
  ).trim();
  const currency = String(data.currency ?? payload.currency ?? 'IDR').trim().toUpperCase();
  const paymentRefRaw =
    data.id ?? data.transaction_id ?? data.trx_id ?? data.order_id ?? payload.id ?? null;
  const paymentRef = paymentRefRaw != null ? String(paymentRefRaw) : null;

  // Prefer gross amount (`amount_raw` / `amount`) over `amount_settled` so gateway fees don't reject valid orders.
  const amountIdr =
    parseAmount(data.amount_raw) ||
    parseAmount(data.amount) ||
    parseAmount(data.total_amount) ||
    parseAmount(data.amount_settled) ||
    parseAmount(payload.amount_raw) ||
    parseAmount(payload.amount);

  let orderCode = extractOrderCode(message);
  let matchedBy: 'order_code' | 'unique_amount' | null = orderCode ? 'order_code' : null;

  // Fallback: match by exact unique nominal (e.g. Rp30.147) so buyers don't even have to type the order code!
  if (!orderCode && amountIdr > 0) {
    const byAmount = await findPendingOrderByAmount(amountIdr);
    if (byAmount) {
      orderCode = byAmount.orderCode;
      matchedBy = 'unique_amount';
    }
  }

  if (!orderCode) {
    await recordUnmatchedWebhook({
      amountIdr,
      currency,
      supporterName,
      message: message.slice(0, 240),
      paymentRef,
      reason: 'missing_order_code',
    });
    return NextResponse.json({
      ok: true,
      matched: false,
      reason: 'missing_order_code',
      receivedAmount: amountIdr,
    });
  }

  const res = await fulfillVipOrder({
    orderCode,
    amountIdr,
    supporterName,
    paymentRef,
  });

  if (!res.ok) {
    await recordUnmatchedWebhook({
      amountIdr,
      currency,
      supporterName,
      message: message.slice(0, 240),
      paymentRef,
      reason: res.reason,
    });
    return NextResponse.json({
      ok: true,
      matched: false,
      orderCode,
      matchedBy,
      reason: res.reason,
      receivedAmount: amountIdr,
    });
  }

  return NextResponse.json({
    ok: true,
    matched: true,
    matchedBy,
    alreadyPaid: Boolean(res.alreadyPaid),
    orderCode,
    planId: res.order?.planId,
    durationDays: res.order?.durationDays,
    status: res.order?.status,
  });
}

export async function GET() {
  return NextResponse.json({ ok: true, endpoint: 'sociabuzz-webhook' });
}

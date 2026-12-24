import { NextResponse } from 'next/server';
import {
  extractOrderCode,
  findPendingOrderByAmount,
  fulfillVipOrder,
  isValidSociabuzzToken,
  recordUnmatchedWebhook,
} from '@/lib/vip-store';

export const dynamic = 'force-dynamic';

function parseWebhookAmount(raw: unknown, currency: string): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return currency === 'IDR' ? Math.round(raw) : Number(raw.toFixed(2));
  }
  if (typeof raw === 'string') {
    const stripped = raw.replace(/[^0-9.,]/g, '').trim();
    if (!stripped) return 0;

    if (currency === 'IDR') {
      // Handle Indonesian thousands separators (e.g. "10.147") and trailing decimals (e.g. "50000.00" or "50.000,00").
      let normalized = stripped;
      if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(stripped)) {
        normalized = stripped.replace(/\./g, '').replace(',', '.');
      } else if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(stripped)) {
        normalized = stripped.replace(/,/g, '');
      } else if (stripped.includes(',') && !stripped.includes('.')) {
        normalized = /^\d+,\d{1,2}$/.test(stripped)
          ? stripped.replace(',', '.')
          : stripped.replace(/,/g, '');
      }
      const n = Number(normalized);
      return Number.isFinite(n) ? Math.round(n) : 0;
    }

    // Decimal currencies (USD, MYR, SGD, EUR, GBP, PHP):
    let normalized = stripped;
    if (stripped.includes(',') && stripped.includes('.')) {
      normalized =
        stripped.lastIndexOf(',') > stripped.lastIndexOf('.')
          ? stripped.replace(/\./g, '').replace(',', '.')
          : stripped.replace(/,/g, '');
    } else if (stripped.includes(',')) {
      normalized = /,\d{1,2}$/.test(stripped)
        ? stripped.replace(',', '.')
        : stripped.replace(/,/g, '');
    }
    const n = Number(normalized);
    return Number.isFinite(n) ? Number(n.toFixed(2)) : 0;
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
  const paidAmount =
    parseWebhookAmount(data.amount_raw, currency) ||
    parseWebhookAmount(data.amount, currency) ||
    parseWebhookAmount(data.total_amount, currency) ||
    parseWebhookAmount(data.amount_settled, currency) ||
    parseWebhookAmount(payload.amount_raw, currency) ||
    parseWebhookAmount(payload.amount, currency);

  const rawSettledIdr =
    currency !== 'IDR'
      ? parseWebhookAmount(data.amount_settled ?? payload.amount_settled, 'IDR')
      : Math.round(paidAmount);
  const settledAmountIdr = currency !== 'IDR' && rawSettledIdr >= 1000 ? rawSettledIdr : 0;
  const amountIdr = currency === 'IDR' ? Math.round(paidAmount) : settledAmountIdr;

  let orderCode = extractOrderCode(message);
  let matchedBy: 'order_code' | 'unique_amount' | null = orderCode ? 'order_code' : null;

  // Fallback: match by exact unique nominal only for IDR orders (foreign currencies require HEX-XXXXX order code).
  if (!orderCode && currency === 'IDR' && paidAmount > 0) {
    const byAmount = await findPendingOrderByAmount(Math.round(paidAmount));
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
      receivedCurrency: currency,
      receivedAmount: paidAmount,
    });
  }

  const res = await fulfillVipOrder({
    orderCode,
    amountIdr,
    paidCurrency: currency,
    paidAmount,
    settledAmountIdr,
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
      receivedCurrency: currency,
      receivedAmount: paidAmount,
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
    currency: res.order?.paidCurrency || currency,
    status: res.order?.status,
  });
}

export async function GET() {
  return NextResponse.json({ ok: true, endpoint: 'sociabuzz-webhook' });
}

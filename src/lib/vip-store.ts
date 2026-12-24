import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ensurePg, isPostgresConfigured, parseJsonRow } from './postgres';
import { isRedisConfigured, redisCommand, redisPipeline } from './redis';
import { createLicenseKey, safeEqual } from './key-store';

export type VipPlanId = '3d' | '7d' | '30d';
export type VipCurrencyCode = 'IDR' | 'USD' | 'MYR' | 'SGD' | 'PHP' | 'THB' | 'EUR' | 'GBP';

export interface VipCurrencyConfig {
  code: VipCurrencyCode;
  label: string;
  shortLabel: string;
  methods: string;
}

export const VIP_CURRENCIES: VipCurrencyConfig[] = [
  {
    code: 'IDR',
    label: 'Indonesia (IDR)',
    shortLabel: 'Indonesia',
    methods: 'SociaBuzz',
  },
  {
    code: 'USD',
    label: 'International / United States (USD)',
    shortLabel: 'International (USD)',
    methods: 'SociaBuzz',
  },
  {
    code: 'MYR',
    label: 'Malaysia (MYR)',
    shortLabel: 'Malaysia',
    methods: 'SociaBuzz',
  },
  {
    code: 'SGD',
    label: 'Singapore (SGD)',
    shortLabel: 'Singapore',
    methods: 'SociaBuzz',
  },
  {
    code: 'PHP',
    label: 'Philippines (PHP)',
    shortLabel: 'Philippines',
    methods: 'SociaBuzz',
  },
  {
    code: 'THB',
    label: 'Thailand (THB)',
    shortLabel: 'Thailand',
    methods: 'SociaBuzz',
  },
  {
    code: 'EUR',
    label: 'Europe (EUR)',
    shortLabel: 'Europe',
    methods: 'SociaBuzz',
  },
  {
    code: 'GBP',
    label: 'United Kingdom (GBP)',
    shortLabel: 'United Kingdom',
    methods: 'SociaBuzz',
  },
];

const VIP_CURRENCY_MAP: Record<VipCurrencyCode, VipCurrencyConfig> = VIP_CURRENCIES.reduce(
  (acc, item) => {
    acc[item.code] = item;
    return acc;
  },
  {} as Record<VipCurrencyCode, VipCurrencyConfig>
);

export function isValidVipCurrency(code: string): code is VipCurrencyCode {
  return typeof code === 'string' && code.toUpperCase() in VIP_CURRENCY_MAP;
}

export function getVipCurrencyConfig(code: string): VipCurrencyConfig {
  const upper = String(code || 'IDR').trim().toUpperCase();
  return isValidVipCurrency(upper) ? VIP_CURRENCY_MAP[upper] : VIP_CURRENCY_MAP.IDR;
}

export function formatVipAmount(currency: string, amount: number): string {
  const code = String(currency || 'IDR').trim().toUpperCase();
  const n = Number(amount) || 0;
  switch (code) {
    case 'IDR':
      return `Rp${Math.round(n).toLocaleString('id-ID')}`;
    case 'USD':
      return `$${n.toFixed(2)}`;
    case 'MYR':
      return `RM${n.toFixed(2)}`;
    case 'SGD':
      return `S$${n.toFixed(2)}`;
    case 'PHP':
      return `PHP ${Math.round(n).toLocaleString('en-US')}`;
    case 'THB':
      return `THB ${Math.round(n).toLocaleString('en-US')}`;
    case 'EUR':
      return `€${n.toFixed(2)}`;
    case 'GBP':
      return `£${n.toFixed(2)}`;
    default:
      return `${code} ${n.toFixed(2)}`;
  }
}

export const FALLBACK_USD_RATES: Record<VipCurrencyCode, number> = {
  USD: 1,
  IDR: 18433,
  MYR: 4.17,
  SGD: 1.3,
  PHP: 64.24,
  THB: 34.07,
  EUR: 0.94,
  GBP: 0.78,
};

const USD_RATE_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
let cachedUsdRates: {
  rates: Record<VipCurrencyCode, number>;
  updatedAt: number;
  source: 'live' | 'fallback';
} | null = null;

export interface VipPlanConfig {
  id: VipPlanId;
  label: string;
  durationDays: number;
  ttlHours: number;
  amountIdr: number;
  amountUsd: number;
  usdRef: string;
  prices: Record<VipCurrencyCode, number>;
  badge?: string;
}

const PLAN_BASE: Record<
  VipPlanId,
  { id: VipPlanId; label: string; durationDays: number; ttlHours: number; amountIdr: number; amountUsd: number; usdRef: string; badge?: string }
> = {
  '3d': {
    id: '3d',
    label: 'Premium 3 Day',
    durationDays: 3,
    ttlHours: 72,
    amountIdr: 10000,
    amountUsd: 1,
    usdRef: '$1.00',
  },
  '7d': {
    id: '7d',
    label: 'Premium 7 Day',
    durationDays: 7,
    ttlHours: 168,
    amountIdr: 20000,
    amountUsd: 1.5,
    usdRef: '$1.50',
  },
  '30d': {
    id: '30d',
    label: 'Premium 30 Day',
    durationDays: 30,
    ttlHours: 720,
    amountIdr: 50000,
    amountUsd: 3,
    usdRef: '$3.00',
    badge: 'Best Value',
  },
};

export function computePlanPrice(
  planId: VipPlanId,
  currency: VipCurrencyCode,
  usdRates: Partial<Record<VipCurrencyCode, number>> = FALLBACK_USD_RATES
): number {
  const base = PLAN_BASE[planId];
  if (!base) {
    throw new Error('Invalid Premium plan');
  }
  if (currency === 'IDR') return base.amountIdr;
  if (currency === 'USD') return base.amountUsd;
  const rawRate = Number(usdRates[currency]);
  const rate = Number.isFinite(rawRate) && rawRate > 0 ? rawRate : FALLBACK_USD_RATES[currency];
  if (currency === 'PHP' || currency === 'THB') {
    return Math.round(base.amountUsd * rate);
  }
  return Math.round((base.amountUsd * rate + 1e-9) * 100) / 100;
}

export function computeAllPlanPrices(
  usdRates: Partial<Record<VipCurrencyCode, number>> = FALLBACK_USD_RATES
): Record<VipPlanId, Record<VipCurrencyCode, number>> {
  const out = {} as Record<VipPlanId, Record<VipCurrencyCode, number>>;
  for (const planId of Object.keys(PLAN_BASE) as VipPlanId[]) {
    const prices = {} as Record<VipCurrencyCode, number>;
    for (const c of VIP_CURRENCIES) {
      prices[c.code] = computePlanPrice(planId, c.code, usdRates);
    }
    out[planId] = prices;
  }
  return out;
}

export async function getLiveUsdRates(): Promise<{
  rates: Record<VipCurrencyCode, number>;
  updatedAt: number;
  source: 'live' | 'fallback';
}> {
  const now = Date.now();
  if (cachedUsdRates && now - cachedUsdRates.updatedAt < USD_RATE_CACHE_TTL_MS) {
    return cachedUsdRates;
  }

  try {
    const res = await fetch('https://open.er-api.com/v6/latest/USD', {
      signal: AbortSignal.timeout(4000),
      cache: 'no-store',
    });
    if (res.ok) {
      const json = (await res.json()) as { result?: string; rates?: Record<string, unknown> };
      if (json?.result === 'success' && json.rates && typeof json.rates === 'object') {
        const merged: Record<VipCurrencyCode, number> = { ...FALLBACK_USD_RATES, USD: 1 };
        for (const c of VIP_CURRENCIES) {
          if (c.code === 'USD') continue;
          const v = Number(json.rates[c.code]);
          if (Number.isFinite(v) && v > 0) {
            merged[c.code] = v;
          }
        }
        cachedUsdRates = { rates: merged, updatedAt: now, source: 'live' };
        return cachedUsdRates;
      }
    }
  } catch {
    // Fall through to cached/fallback rates
  }

  if (cachedUsdRates) {
    return cachedUsdRates;
  }
  return { rates: { ...FALLBACK_USD_RATES }, updatedAt: now, source: 'fallback' };
}

const DEFAULT_PLAN_PRICES = computeAllPlanPrices(FALLBACK_USD_RATES);

export const VIP_PLANS: Record<VipPlanId, VipPlanConfig> = {
  '3d': { ...PLAN_BASE['3d'], prices: DEFAULT_PLAN_PRICES['3d'] },
  '7d': { ...PLAN_BASE['7d'], prices: DEFAULT_PLAN_PRICES['7d'] },
  '30d': { ...PLAN_BASE['30d'], prices: DEFAULT_PLAN_PRICES['30d'] },
};

export interface VipDiscountConfig {
  enabled: boolean;
  label: string;
  percent: number; // 0..90
  plans: VipPlanId[];
  startsAt: number | null;
  expiresAt: number | null;
  updatedAt: number;
}

export const DEFAULT_VIP_DISCOUNT: VipDiscountConfig = {
  enabled: false,
  label: 'Special Promo',
  percent: 0,
  plans: ['3d', '7d', '30d'],
  startsAt: null,
  expiresAt: null,
  updatedAt: 0,
};

export function normalizeVipDiscount(raw: unknown): VipDiscountConfig {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const enabled = src.enabled === true;
  const label = String(src.label ?? 'Special Promo').trim().slice(0, 60) || 'Special Promo';
  const rawPct = Number(src.percent);
  const percent = Number.isFinite(rawPct) ? Math.min(90, Math.max(0, Math.round(rawPct))) : 0;
  const validPlanIds = new Set<VipPlanId>(['3d', '7d', '30d']);
  const plans: VipPlanId[] = Array.isArray(src.plans)
    ? Array.from(
        new Set(
          src.plans
            .map((p) => String(p || '').trim() as VipPlanId)
            .filter((p) => validPlanIds.has(p))
        )
      )
    : ['3d', '7d', '30d'];
  const parseTs = (v: unknown): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
  };
  return {
    enabled: enabled && percent > 0 && plans.length > 0,
    label,
    percent,
    plans: plans.length > 0 ? plans : ['3d', '7d', '30d'],
    startsAt: parseTs(src.startsAt),
    expiresAt: parseTs(src.expiresAt),
    updatedAt: parseTs(src.updatedAt) || Date.now(),
  };
}

export function isDiscountActiveForPlan(
  discount: VipDiscountConfig | null | undefined,
  planId: VipPlanId,
  now: number = Date.now()
): boolean {
  if (!discount || !discount.enabled || discount.percent <= 0) return false;
  if (!Array.isArray(discount.plans) || !discount.plans.includes(planId)) return false;
  if (discount.startsAt && now < discount.startsAt) return false;
  if (discount.expiresAt && now > discount.expiresAt) return false;
  return true;
}

export function computeDiscountedPlanPrice(
  planId: VipPlanId,
  currency: VipCurrencyCode,
  usdRates: Partial<Record<VipCurrencyCode, number>> = FALLBACK_USD_RATES,
  discount?: VipDiscountConfig | null,
  now: number = Date.now()
): {
  originalPrice: number;
  finalPrice: number;
  discountPercent: number;
  discounted: boolean;
} {
  const originalPrice = computePlanPrice(planId, currency, usdRates);
  if (!isDiscountActiveForPlan(discount, planId, now)) {
    return {
      originalPrice,
      finalPrice: originalPrice,
      discountPercent: 0,
      discounted: false,
    };
  }
  const pct = Math.min(90, Math.max(0, Math.round(discount!.percent)));
  const mult = 1 - pct / 100;
  let finalPrice: number;
  if (currency === 'IDR') {
    finalPrice = Math.max(1000, Math.round((originalPrice * mult) / 500) * 500);
  } else if (currency === 'PHP' || currency === 'THB') {
    finalPrice = Math.max(1, Math.round(originalPrice * mult));
  } else {
    finalPrice = Math.max(0.5, Math.round((originalPrice * mult + 1e-9) * 100) / 100);
  }
  return {
    originalPrice,
    finalPrice,
    discountPercent: pct,
    discounted: finalPrice < originalPrice,
  };
}

export interface VipOrderRecord {
  orderCode: string;
  planId: VipPlanId;
  planLabel: string;
  durationDays: number;
  ttlHours: number;
  currency?: VipCurrencyCode;
  regionLabel?: string;
  originalAmount?: number;
  discountPercent?: number;
  discountLabel?: string | null;
  expectedAmount?: number;
  expectedFormatted?: string;
  exchangeRateFromUsd?: number;
  baseAmountIdr?: number;
  amountIdr: number;
  uniqueCode?: number;
  discordUserId: string;
  discordUsername: string;
  status: 'pending' | 'paid' | 'expired';
  createdAt: number;
  expiresAt: number;
  paidAt: number | null;
  issuedKey: string | null;
  keyExpiresAt: number | null;
  supporterName: string | null;
  paymentRef: string | null;
  paidAmountIdr: number | null;
  paidCurrency?: string | null;
  paidAmountRaw?: number | null;
  deliveredAt?: number | null;
  isTest?: boolean;
}

export interface UnmatchedWebhookRecord {
  id: string;
  receivedAt: number;
  amountIdr: number;
  currency: string;
  supporterName: string;
  message: string;
  paymentRef: string | null;
  reason: string;
}

const REDIS_ORDER_PREFIX = 'hxvip:order:';
const REDIS_AMOUNT_PREFIX = 'hxvip:amount:';
const REDIS_ORDERS_SET = 'hxvip:orders';
const REDIS_UNDELIVERED_SET = 'hxvip:undelivered';
const REDIS_UNMATCHED_KEY = 'hxvip:unmatched';
const REDIS_DISCOUNT_KEY = 'hxvip:discount';
const PG_DISCOUNT_META_KEY = 'vip_discount_config';
const ORDER_TTL_MS = 24 * 60 * 60 * 1000; // 24h to pay
const LOCAL_VIP_FILE = path.join(process.cwd(), 'vip-orders.json');
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

interface LocalVipDb {
  orders: Record<string, VipOrderRecord>;
  unmatched: UnmatchedWebhookRecord[];
  discount?: VipDiscountConfig;
}

export function getSociabuzzUrl(): string {
  return (process.env.SOCIABUZZ_TRIBE_URL || 'https://sociabuzz.com/hexorz/tribe').trim();
}

export function isValidVipBotSecret(req: Request): boolean {
  const configured = (process.env.VIP_BOT_SECRET || process.env.KEY_ADMIN_PASSWORD || '').trim();
  if (!configured) return false;
  const provided = (
    req.headers.get('x-vip-bot-secret') ||
    req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ||
    ''
  ).trim();
  if (!provided) return false;
  return safeEqual(provided, configured);
}

export function isValidSociabuzzToken(req: Request, bodyToken?: string | null): boolean {
  const configured = (process.env.SOCIABUZZ_WEBHOOK_TOKEN || '').trim();
  // If no token is configured yet, allow requests (so initial test webhook works smoothly).
  if (!configured) return true;
  const url = new URL(req.url);
  const candidates = [
    req.headers.get('sb-webhook-token'),
    req.headers.get('x-callback-token'),
    req.headers.get('x-sociabuzz-token'),
    req.headers.get('x-webhook-token'),
    req.headers.get('x-webhook-secret'),
    req.headers.get('authorization')?.replace(/^Bearer\s+/i, ''),
    url.searchParams.get('token'),
    bodyToken || null,
  ]
    .map((v) => String(v || '').trim())
    .filter(Boolean);
  return candidates.some((c) => safeEqual(c, configured));
}

export function normalizeOrderCode(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '');
}

export function extractOrderCode(text: string): string | null {
  if (!text) return null;
  const match = String(text).toUpperCase().match(/\b(HEX-[A-Z0-9]{4,8})\b/);
  return match ? match[1] : null;
}

function generateOrderCode(): string {
  const bytes = crypto.randomBytes(5);
  let suffix = '';
  for (let i = 0; i < 5; i++) {
    suffix += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return `HEX-${suffix}`;
}

async function readLocalVipDb(): Promise<LocalVipDb> {
  try {
    const raw = await fs.readFile(LOCAL_VIP_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LocalVipDb>;
    return {
      orders: parsed.orders && typeof parsed.orders === 'object' ? parsed.orders : {},
      unmatched: Array.isArray(parsed.unmatched) ? parsed.unmatched : [],
      discount: parsed.discount ? normalizeVipDiscount(parsed.discount) : undefined,
    };
  } catch {
    return { orders: {}, unmatched: [] };
  }
}

async function writeLocalVipDb(db: LocalVipDb): Promise<void> {
  await fs.writeFile(LOCAL_VIP_FILE, JSON.stringify(db, null, 2), 'utf8');
}

export async function getVipOrder(orderCode: string): Promise<VipOrderRecord | null> {
  const code = normalizeOrderCode(orderCode);
  if (!code) return null;
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    const rows = (await sql.query(
      'SELECT data FROM hx_vip_orders WHERE order_code = $1 LIMIT 1',
      [code]
    )) as Array<{ data: unknown }>;
    const rec = rows.length > 0 ? parseJsonRow<VipOrderRecord>(rows[0].data) : null;
    if (rec && rec.status === 'pending' && Date.now() > rec.expiresAt) {
      rec.status = 'expired';
    }
    return rec;
  }
  if (isRedisConfigured()) {
    const raw = await redisCommand<string | null>(['GET', `${REDIS_ORDER_PREFIX}${code}`]);
    if (!raw) return null;
    try {
      const rec = JSON.parse(raw) as VipOrderRecord;
      if (rec.status === 'pending' && Date.now() > rec.expiresAt) {
        rec.status = 'expired';
      }
      return rec;
    } catch {
      return null;
    }
  }
  const db = await readLocalVipDb();
  const rec = db.orders[code] || null;
  if (rec && rec.status === 'pending' && Date.now() > rec.expiresAt) {
    rec.status = 'expired';
  }
  return rec;
}

async function saveVipOrder(order: VipOrderRecord): Promise<void> {
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    await sql.query(
      `INSERT INTO hx_vip_orders (
         order_code, status, amount_idr, expires_at, issued_key,
         delivered_at, created_at, paid_at, data
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
       ON CONFLICT (order_code) DO UPDATE SET
         status = EXCLUDED.status,
         amount_idr = EXCLUDED.amount_idr,
         expires_at = EXCLUDED.expires_at,
         issued_key = EXCLUDED.issued_key,
         delivered_at = EXCLUDED.delivered_at,
         paid_at = EXCLUDED.paid_at,
         data = EXCLUDED.data`,
      [
        order.orderCode,
        order.status,
        order.amountIdr,
        order.expiresAt,
        order.issuedKey,
        order.deliveredAt ?? null,
        order.createdAt,
        order.paidAt,
        JSON.stringify(order),
      ]
    );
    return;
  }
  if (isRedisConfigured()) {
    const ttlSec = 60 * 60 * 24 * 30; // keep history 30 days
    await redisPipeline([
      ['SET', `${REDIS_ORDER_PREFIX}${order.orderCode}`, JSON.stringify(order), 'EX', ttlSec],
      ['SADD', REDIS_ORDERS_SET, order.orderCode],
    ]);
    return;
  }
  const db = await readLocalVipDb();
  db.orders[order.orderCode] = order;
  await writeLocalVipDb(db);
}

export async function findPendingOrderByAmount(amountIdr: number): Promise<VipOrderRecord | null> {
  const target = Math.round(Number(amountIdr) || 0);
  if (target <= 0) return null;
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    const rows = (await sql.query(
      `SELECT data FROM hx_vip_orders
       WHERE status = 'pending'
         AND amount_idr = $1
         AND expires_at > $2
         AND COALESCE(data->>'currency', 'IDR') = 'IDR'
         AND COALESCE((data->>'uniqueCode')::int, 0) > 0
       ORDER BY created_at DESC LIMIT 1`,
      [target, Date.now()]
    )) as Array<{ data: unknown }>;
    return rows.length > 0 ? parseJsonRow<VipOrderRecord>(rows[0].data) : null;
  }
  if (isRedisConfigured()) {
    const code = await redisCommand<string | null>(['GET', `${REDIS_AMOUNT_PREFIX}${target}`]);
    if (!code) return null;
    const order = await getVipOrder(code);
    if (
      !order ||
      order.status !== 'pending' ||
      (order.currency || 'IDR') !== 'IDR' ||
      (order.uniqueCode || 0) <= 0 ||
      order.amountIdr !== target
    ) {
      await redisCommand(['DEL', `${REDIS_AMOUNT_PREFIX}${target}`]);
      return null;
    }
    return order;
  }
  const db = await readLocalVipDb();
  const now = Date.now();
  const found = Object.values(db.orders).find(
    (o) =>
      o.status === 'pending' &&
      now <= o.expiresAt &&
      (o.currency || 'IDR') === 'IDR' &&
      (o.uniqueCode || 0) > 0 &&
      o.amountIdr === target
  );
  return found || null;
}

async function reserveUniqueAmount(baseAmountIdr: number): Promise<{ amountIdr: number; uniqueCode: number }> {
  for (let i = 0; i < 20; i++) {
    const uniqueCode = crypto.randomInt(100, 999);
    const candidate = baseAmountIdr + uniqueCode;
    const existing = await findPendingOrderByAmount(candidate);
    if (!existing) {
      return { amountIdr: candidate, uniqueCode };
    }
  }
  // Fallback wider range if busy
  const uniqueCode = crypto.randomInt(1000, 2999);
  return { amountIdr: baseAmountIdr + uniqueCode, uniqueCode };
}

export async function getVipDiscount(): Promise<VipDiscountConfig> {
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    const rows = (await sql.query('SELECT val FROM hx_meta WHERE k = $1 LIMIT 1', [
      PG_DISCOUNT_META_KEY,
    ])) as Array<{ val: string }>;
    if (rows.length > 0 && rows[0].val) {
      try {
        return normalizeVipDiscount(JSON.parse(rows[0].val));
      } catch {
        return { ...DEFAULT_VIP_DISCOUNT };
      }
    }
    return { ...DEFAULT_VIP_DISCOUNT };
  }
  if (isRedisConfigured()) {
    const raw = await redisCommand<string | null>(['GET', REDIS_DISCOUNT_KEY]);
    if (raw) {
      try {
        return normalizeVipDiscount(JSON.parse(raw));
      } catch {
        return { ...DEFAULT_VIP_DISCOUNT };
      }
    }
    return { ...DEFAULT_VIP_DISCOUNT };
  }
  const db = await readLocalVipDb();
  return db.discount ? normalizeVipDiscount(db.discount) : { ...DEFAULT_VIP_DISCOUNT };
}

export async function saveVipDiscount(input: Partial<VipDiscountConfig>): Promise<VipDiscountConfig> {
  const cfg = normalizeVipDiscount({ ...input, updatedAt: Date.now() });
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    await sql.query(
      `INSERT INTO hx_meta (k, val) VALUES ($1, $2)
       ON CONFLICT (k) DO UPDATE SET val = EXCLUDED.val`,
      [PG_DISCOUNT_META_KEY, JSON.stringify(cfg)]
    );
    return cfg;
  }
  if (isRedisConfigured()) {
    await redisCommand(['SET', REDIS_DISCOUNT_KEY, JSON.stringify(cfg)]);
    return cfg;
  }
  const db = await readLocalVipDb();
  db.discount = cfg;
  await writeLocalVipDb(db);
  return cfg;
}

export async function listRecentVipOrders(limit = 50): Promise<VipOrderRecord[]> {
  const safeLimit = Math.min(200, Math.max(1, Math.round(limit)));
  const now = Date.now();
  const markExpired = (rec: VipOrderRecord): VipOrderRecord => {
    if (rec.status === 'pending' && now > rec.expiresAt) {
      return { ...rec, status: 'expired' };
    }
    return rec;
  };

  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    const rows = (await sql.query(
      `SELECT data FROM hx_vip_orders ORDER BY created_at DESC LIMIT $1`,
      [safeLimit]
    )) as Array<{ data: unknown }>;
    const out: VipOrderRecord[] = [];
    for (const row of rows) {
      const parsed = parseJsonRow<VipOrderRecord>(row.data);
      if (parsed) out.push(markExpired(parsed));
    }
    return out;
  }
  if (isRedisConfigured()) {
    const codes = (await redisCommand<string[]>(['SMEMBERS', REDIS_ORDERS_SET])) || [];
    if (codes.length === 0) return [];
    const raws = await redisPipeline<string | null>(
      codes.map((c) => ['GET', `${REDIS_ORDER_PREFIX}${normalizeOrderCode(c)}`])
    );
    const out: VipOrderRecord[] = [];
    for (const raw of raws) {
      if (!raw) continue;
      try {
        out.push(markExpired(JSON.parse(raw) as VipOrderRecord));
      } catch {
        // ignore corrupt entry
      }
    }
    out.sort((a, b) => b.createdAt - a.createdAt);
    return out.slice(0, safeLimit);
  }
  const db = await readLocalVipDb();
  return Object.values(db.orders)
    .map(markExpired)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, safeLimit);
}

export async function createVipOrder(opts: {
  planId: VipPlanId;
  discordUserId: string;
  discordUsername: string;
  currency?: VipCurrencyCode;
}): Promise<VipOrderRecord> {
  const plan = VIP_PLANS[opts.planId];
  if (!plan) {
    throw new Error('Invalid Premium plan');
  }
  const rawCurrency = String(opts.currency || 'IDR').trim().toUpperCase();
  const currency: VipCurrencyCode = isValidVipCurrency(rawCurrency) ? rawCurrency : 'IDR';
  const currencyCfg = getVipCurrencyConfig(currency);

  let code = generateOrderCode();
  for (let i = 0; i < 5; i++) {
    const existing = await getVipOrder(code);
    if (!existing) break;
    code = generateOrderCode();
  }

  const [fx, discount] = await Promise.all([getLiveUsdRates(), getVipDiscount()]);
  const idrPricing = computeDiscountedPlanPrice(plan.id, 'IDR', fx.rates, discount);
  const curPricing = computeDiscountedPlanPrice(plan.id, currency, fx.rates, discount);

  let amountIdr = idrPricing.finalPrice;
  let uniqueCode = 0;
  let expectedAmount = idrPricing.finalPrice;
  let exchangeRateFromUsd: number | undefined;

  if (currency === 'IDR') {
    const reserved = await reserveUniqueAmount(idrPricing.finalPrice);
    amountIdr = reserved.amountIdr;
    uniqueCode = reserved.uniqueCode;
    expectedAmount = amountIdr;
  } else {
    expectedAmount = curPricing.finalPrice;
    exchangeRateFromUsd = fx.rates[currency];
  }

  const now = Date.now();
  const order: VipOrderRecord = {
    orderCode: code,
    planId: plan.id,
    planLabel: plan.label,
    durationDays: plan.durationDays,
    ttlHours: plan.ttlHours,
    currency,
    regionLabel: currencyCfg.label,
    originalAmount: curPricing.discounted ? curPricing.originalPrice : undefined,
    discountPercent: curPricing.discounted ? curPricing.discountPercent : undefined,
    discountLabel: curPricing.discounted ? discount.label : null,
    expectedAmount,
    expectedFormatted: formatVipAmount(currency, expectedAmount),
    exchangeRateFromUsd,
    baseAmountIdr: idrPricing.finalPrice,
    amountIdr,
    uniqueCode,
    discordUserId: String(opts.discordUserId || '').trim().slice(0, 40),
    discordUsername: String(opts.discordUsername || 'unknown').trim().slice(0, 80),
    status: 'pending',
    createdAt: now,
    expiresAt: now + ORDER_TTL_MS,
    paidAt: null,
    issuedKey: null,
    keyExpiresAt: null,
    supporterName: null,
    paymentRef: null,
    paidAmountIdr: null,
    paidCurrency: null,
    paidAmountRaw: null,
    deliveredAt: null,
  };
  await saveVipOrder(order);
  if (isRedisConfigured() && currency === 'IDR' && uniqueCode > 0) {
    await redisCommand(['SET', `${REDIS_AMOUNT_PREFIX}${order.amountIdr}`, order.orderCode, 'EX', Math.floor(ORDER_TTL_MS / 1000)]);
  }
  return order;
}

export async function recordUnmatchedWebhook(entry: Omit<UnmatchedWebhookRecord, 'id' | 'receivedAt'>): Promise<void> {
  const rec: UnmatchedWebhookRecord = {
    id: crypto.randomBytes(6).toString('hex'),
    receivedAt: Date.now(),
    ...entry,
  };
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    await sql.transaction([
      sql.query(
        `INSERT INTO hx_vip_unmatched (id, received_at, data)
         VALUES ($1, $2, $3::jsonb)
         ON CONFLICT (id) DO NOTHING`,
        [rec.id, rec.receivedAt, JSON.stringify(rec)]
      ),
      sql.query(
        `DELETE FROM hx_vip_unmatched
         WHERE id NOT IN (SELECT id FROM hx_vip_unmatched ORDER BY received_at DESC LIMIT 50)`
      ),
    ]);
    return;
  }
  if (isRedisConfigured()) {
    await redisPipeline([
      ['LPUSH', REDIS_UNMATCHED_KEY, JSON.stringify(rec)],
      ['LTRIM', REDIS_UNMATCHED_KEY, 0, 49],
    ]);
    return;
  }
  const db = await readLocalVipDb();
  db.unmatched.unshift(rec);
  db.unmatched = db.unmatched.slice(0, 50);
  await writeLocalVipDb(db);
}

export async function fulfillVipOrder(opts: {
  orderCode: string;
  amountIdr: number;
  supporterName: string;
  paymentRef: string | null;
  paidCurrency?: string;
  paidAmount?: number;
  settledAmountIdr?: number;
  isTest?: boolean;
  ttlHoursOverride?: number;
}): Promise<{ ok: boolean; reason: string; order?: VipOrderRecord; alreadyPaid?: boolean }> {
  const order = await getVipOrder(opts.orderCode);
  if (!order) {
    return { ok: false, reason: 'order_not_found' };
  }
  if (order.status === 'paid' && order.issuedKey) {
    return { ok: true, reason: 'already_paid', order, alreadyPaid: true };
  }

  const plan = VIP_PLANS[order.planId];
  const orderCurrency: VipCurrencyCode =
    order.currency && isValidVipCurrency(order.currency) ? order.currency : 'IDR';
  const txCurrency = String(opts.paidCurrency || 'IDR').trim().toUpperCase();
  const txAmount =
    typeof opts.paidAmount === 'number' && Number.isFinite(opts.paidAmount) && opts.paidAmount > 0
      ? opts.paidAmount
      : opts.amountIdr;
  const baseIdr = order.baseAmountIdr || plan.amountIdr;

  if (orderCurrency === 'IDR' && txCurrency === 'IDR') {
    if (Math.round(txAmount) < order.amountIdr) {
      return { ok: false, reason: `insufficient_amount_${Math.round(txAmount)}_lt_${order.amountIdr}`, order };
    }
  } else if (txCurrency === orderCurrency) {
    const minRequired = Number(((order.expectedAmount ?? plan.prices[orderCurrency]) * 0.95).toFixed(2));
    if (txAmount < minRequired) {
      return { ok: false, reason: `insufficient_amount_${txCurrency}_${txAmount}_lt_${minRequired}`, order };
    }
  } else if (txCurrency === 'IDR') {
    const minIdr = Math.round(baseIdr * 0.85);
    if (Math.round(txAmount) < minIdr) {
      return { ok: false, reason: `insufficient_amount_IDR_${Math.round(txAmount)}_lt_${minIdr}`, order };
    }
  } else if (isValidVipCurrency(txCurrency)) {
    const { rates } = await getLiveUsdRates();
    const expectedTxAmount = computePlanPrice(order.planId, txCurrency, rates);
    const minRequired = Number((expectedTxAmount * 0.95).toFixed(2));
    if (txAmount < minRequired) {
      return { ok: false, reason: `insufficient_amount_${txCurrency}_${txAmount}_lt_${minRequired}`, order };
    }
  } else if (opts.settledAmountIdr && opts.settledAmountIdr > 0) {
    const minIdr = Math.round(baseIdr * 0.85);
    if (Math.round(opts.settledAmountIdr) < minIdr) {
      return {
        ok: false,
        reason: `insufficient_settled_IDR_${Math.round(opts.settledAmountIdr)}_lt_${minIdr}`,
        order,
      };
    }
  } else {
    return { ok: false, reason: `unsupported_currency_${txCurrency}`, order };
  }

  const paidIdr =
    txCurrency === 'IDR'
      ? Math.round(txAmount)
      : opts.settledAmountIdr && opts.settledAmountIdr > 0
        ? Math.round(opts.settledAmountIdr)
        : order.amountIdr;

  const isTest = opts.isTest === true;
  const effectiveTtlHours = isTest
    ? typeof opts.ttlHoursOverride === 'number' && Number.isFinite(opts.ttlHoursOverride) && opts.ttlHoursOverride > 0
      ? opts.ttlHoursOverride
      : 1
    : order.ttlHours;
  const notePrefix = isTest ? '[TEST] ' : '';
  const note = `${notePrefix}SociaBuzz ${order.orderCode} • ${order.planLabel} (${txCurrency} ${txAmount}) • ${order.discordUsername}`.slice(
    0,
    120
  );
  const keyRec = await createLicenseKey({
    kind: 'vip',
    ttlHours: effectiveTtlHours,
    note,
    bindHwid: true,
    source: isTest ? 'dev' : 'sociabuzz',
    ownerDiscordId: order.discordUserId || null,
  });

  order.status = 'paid';
  order.paidAt = Date.now();
  order.issuedKey = keyRec.key;
  order.keyExpiresAt = keyRec.expiresAt;
  order.supporterName = opts.supporterName.slice(0, 80);
  order.paymentRef = opts.paymentRef ? opts.paymentRef.slice(0, 120) : null;
  order.paidAmountIdr = paidIdr;
  order.paidCurrency = txCurrency;
  order.paidAmountRaw = txAmount;
  order.deliveredAt = null;
  if (isTest) {
    order.isTest = true;
  }

  await saveVipOrder(order);
  if (isRedisConfigured()) {
    const cmds: Array<(string | number)[]> = [['SADD', REDIS_UNDELIVERED_SET, order.orderCode]];
    if ((order.uniqueCode || 0) > 0) {
      cmds.push(['DEL', `${REDIS_AMOUNT_PREFIX}${order.amountIdr}`]);
    }
    await redisPipeline(cmds);
  }
  return { ok: true, reason: 'fulfilled', order };
}

export async function confirmVipOrderManually(opts: {
  orderCode: string;
  confirmedBy: string;
}): Promise<{ ok: boolean; reason: string; order?: VipOrderRecord; alreadyPaid?: boolean }> {
  const order = await getVipOrder(opts.orderCode);
  if (!order) {
    return { ok: false, reason: 'order_not_found' };
  }
  if (order.status === 'paid' && order.issuedKey) {
    return { ok: true, reason: 'already_paid', order, alreadyPaid: true };
  }

  const confirmedBy = String(opts.confirmedBy || 'Admin').trim().slice(0, 60) || 'Admin';
  const note = `Manual ${order.orderCode} • ${order.planLabel} • by ${confirmedBy}`.slice(0, 120);
  const keyRec = await createLicenseKey({
    kind: 'vip',
    ttlHours: order.ttlHours,
    note,
    bindHwid: true,
    source: 'sociabuzz',
    ownerDiscordId: order.discordUserId || null,
  });

  const orderCurrency = order.currency || 'IDR';
  order.status = 'paid';
  order.paidAt = Date.now();
  order.issuedKey = keyRec.key;
  order.keyExpiresAt = keyRec.expiresAt;
  order.supporterName = `Manual (${confirmedBy})`.slice(0, 80);
  order.paymentRef = `MANUAL-${Date.now()}`;
  order.paidCurrency = orderCurrency;
  order.paidAmountRaw = order.expectedAmount ?? order.amountIdr;
  order.paidAmountIdr =
    orderCurrency === 'IDR' ? order.amountIdr : (order.baseAmountIdr || order.amountIdr);
  order.deliveredAt = null;

  await saveVipOrder(order);
  if (isRedisConfigured()) {
    const cmds: Array<(string | number)[]> = [['SADD', REDIS_UNDELIVERED_SET, order.orderCode]];
    if ((order.uniqueCode || 0) > 0) {
      cmds.push(['DEL', `${REDIS_AMOUNT_PREFIX}${order.amountIdr}`]);
    }
    await redisPipeline(cmds);
  }
  return { ok: true, reason: 'confirmed_manually', order };
}

export async function listUndeliveredPaidOrders(): Promise<VipOrderRecord[]> {
  if (isPostgresConfigured()) {
    const sql = await ensurePg();
    const rows = (await sql.query(
      `SELECT data FROM hx_vip_orders
       WHERE status = 'paid' AND issued_key IS NOT NULL AND delivered_at IS NULL
       ORDER BY paid_at ASC NULLS LAST LIMIT 25`
    )) as Array<{ data: unknown }>;
    const results: VipOrderRecord[] = [];
    for (const row of rows) {
      const parsed = parseJsonRow<VipOrderRecord>(row.data);
      if (parsed && parsed.status === 'paid' && parsed.issuedKey && !parsed.deliveredAt) {
        results.push(parsed);
      }
    }
    return results;
  }
  if (isRedisConfigured()) {
    const codes = (await redisCommand<string[]>(['SMEMBERS', REDIS_UNDELIVERED_SET])) || [];
    if (codes.length === 0) return [];
    const slice = codes.slice(0, 25);
    const raws = await redisPipeline<string | null>(
      slice.map((c) => ['GET', `${REDIS_ORDER_PREFIX}${normalizeOrderCode(c)}`])
    );
    const results: VipOrderRecord[] = [];
    const staleCodes: string[] = [];
    for (let i = 0; i < slice.length; i++) {
      const raw = raws[i];
      let order: VipOrderRecord | null = null;
      if (raw) {
        try {
          order = JSON.parse(raw) as VipOrderRecord;
        } catch {
          order = null;
        }
      }
      if (!order || order.status !== 'paid' || !order.issuedKey || order.deliveredAt) {
        staleCodes.push(slice[i]);
        continue;
      }
      results.push(order);
    }
    if (staleCodes.length > 0) {
      await redisCommand(['SREM', REDIS_UNDELIVERED_SET, ...staleCodes]);
    }
    return results;
  }
  const db = await readLocalVipDb();
  return Object.values(db.orders)
    .filter((o) => o.status === 'paid' && Boolean(o.issuedKey) && !o.deliveredAt)
    .slice(0, 25);
}

export async function markOrderDelivered(orderCode: string): Promise<VipOrderRecord | null> {
  const order = await getVipOrder(orderCode);
  if (!order) return null;
  order.deliveredAt = Date.now();
  await saveVipOrder(order);
  if (isRedisConfigured()) {
    await redisCommand(['SREM', REDIS_UNDELIVERED_SET, order.orderCode]);
  }
  return order;
}

import { jsonResponse } from './http';
import { hmacHex, safeEqual } from './key-store';

export const ADMIN_COOKIE_NAME = 'hxkey_admin';
const SESSION_TTL_SEC = 12 * 3600;

export function isAdminPasswordConfigured(): boolean {
  return Boolean((process.env.KEY_ADMIN_PASSWORD || '').trim());
}

export function verifyAdminPassword(candidate: string): boolean {
  const configured = (process.env.KEY_ADMIN_PASSWORD || '').trim();
  if (!configured) return false;
  return safeEqual(candidate.trim(), configured);
}

export function createAdminSessionCookieValue(): string {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SEC;
  const sig = hmacHex(`admin:${exp}`);
  return `${exp}.${sig}`;
}

export function isValidAdminSessionValue(value: string | undefined | null): boolean {
  if (!value) return false;
  const configured = (process.env.KEY_ADMIN_PASSWORD || '').trim();
  if (!configured) return false;
  const parts = value.split('.');
  if (parts.length !== 2) return false;
  const exp = Number(parts[0]);
  if (!Number.isFinite(exp) || exp <= Math.floor(Date.now() / 1000)) return false;
  const expectedSig = hmacHex(`admin:${exp}`);
  return safeEqual(parts[1], expectedSig);
}

export function readCookieFromHeader(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export function isAdminRequest(req: Request): boolean {
  const cookieVal = readCookieFromHeader(req.headers.get('cookie'), ADMIN_COOKIE_NAME);
  return isValidAdminSessionValue(cookieVal);
}

export function requireAdminResponse(req: Request): Response | null {
  if (!isAdminRequest(req)) {
    return jsonResponse({ ok: false, error: 'Unauthorized: Login admin diperlukan.' }, 401);
  }
  return null;
}

export function isHttpsRequest(req?: Request): boolean {
  if (process.env.VERCEL === '1') return true;
  if (!req) return false;
  const proto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  if (proto === 'https') return true;
  return req.url.toLowerCase().startsWith('https://');
}

export function buildAdminSetCookie(value: string, req?: Request): string {
  const secure = isHttpsRequest(req) ? '; Secure' : '';
  return `${ADMIN_COOKIE_NAME}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_SEC}${secure}`;
}

export function buildAdminClearCookie(req?: Request): string {
  const secure = isHttpsRequest(req) ? '; Secure' : '';
  return `${ADMIN_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

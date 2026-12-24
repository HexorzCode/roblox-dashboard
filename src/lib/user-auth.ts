import crypto from 'node:crypto';
import { isHttpsRequest, readCookieFromHeader } from './key-auth';
import { hmacHex, resolvePublicSiteUrl, safeEqual } from './key-store';

export const USER_COOKIE_NAME = 'hxuser_session';
export const USER_LINKED_KEY_COOKIE = 'hxuser_linked_key';
export const USER_OAUTH_STATE_COOKIE = 'hxuser_oauth_state';
const USER_SESSION_TTL_SEC = 7 * 24 * 3600; // 7 days
const OAUTH_STATE_TTL_SEC = 10 * 60; // 10 min

export interface UserSessionPayload {
  discordId: string;
  username: string;
  displayName: string;
  avatarInitials: string;
  avatarUrl?: string | null;
  roleIds?: string[];
  inGuild?: boolean;
  persona: string;
  isDummy: boolean;
  exp: number;
}

export function isDiscordOAuthConfigured(): boolean {
  const clientId = (process.env.DISCORD_CLIENT_ID || '').trim();
  const clientSecret = (process.env.DISCORD_CLIENT_SECRET || '').trim();
  return Boolean(clientId && clientSecret);
}

export function getDiscordOAuthConfig(req?: Request): {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
} {
  const clientId = (process.env.DISCORD_CLIENT_ID || '').trim();
  const clientSecret = (process.env.DISCORD_CLIENT_SECRET || '').trim();
  const configuredRedirect = (process.env.DISCORD_REDIRECT_URI || '').trim();
  const redirectUri =
    configuredRedirect ||
    (req
      ? buildExternalUrl(req, '/api/auth/discord/callback').toString()
      : `${resolvePublicSiteUrl()}/api/auth/discord/callback`);
  return { clientId, clientSecret, redirectUri };
}

export function buildExternalUrl(req: Request, pathWithQuery: string): URL {
  const fwdHost = req.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const hostHeader = req.headers.get('host')?.trim();
  const rawHost = fwdHost || hostHeader;
  if (rawHost && !rawHost.startsWith('0.0.0.0')) {
    const proto =
      req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() ||
      (req.url.toLowerCase().startsWith('https://') ? 'https' : 'http');
    return new URL(pathWithQuery, `${proto}://${rawHost}`);
  }
  const fallbackOrigin = resolvePublicSiteUrl(req).replace('0.0.0.0', 'localhost');
  return new URL(pathWithQuery, fallbackOrigin);
}

function encodeBase64Url(input: string): string {
  return Buffer.from(input, 'utf8').toString('base64url');
}

function decodeBase64Url(input: string): string | null {
  try {
    return Buffer.from(input, 'base64url').toString('utf8');
  } catch {
    return null;
  }
}

export function createOAuthStateCookieValue(): { state: string; cookieValue: string } {
  const state = crypto.randomBytes(16).toString('hex');
  const exp = Math.floor(Date.now() / 1000) + OAUTH_STATE_TTL_SEC;
  const sig = hmacHex(`oauth:${state}:${exp}`);
  return {
    state,
    cookieValue: `${state}.${exp}.${sig}`,
  };
}

export function verifyOAuthStateCookie(
  cookieVal: string | undefined | null,
  returnedState: string | null
): boolean {
  if (!cookieVal || !returnedState) return false;
  const parts = cookieVal.split('.');
  if (parts.length !== 3) return false;
  const [state, expStr, sig] = parts;
  const exp = Number(expStr);
  if (!state || !Number.isFinite(exp) || exp <= Math.floor(Date.now() / 1000)) {
    return false;
  }
  if (!safeEqual(state, returnedState.trim())) return false;
  return safeEqual(sig, hmacHex(`oauth:${state}:${exp}`));
}

export function buildOAuthStateSetCookie(value: string, req?: Request): string {
  const secure = isHttpsRequest(req) ? '; Secure' : '';
  return `${USER_OAUTH_STATE_COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${OAUTH_STATE_TTL_SEC}${secure}`;
}

export function buildOAuthStateClearCookie(req?: Request): string {
  const secure = isHttpsRequest(req) ? '; Secure' : '';
  return `${USER_OAUTH_STATE_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

export function createUserSessionCookieValue(
  user: Omit<UserSessionPayload, 'exp'>
): string {
  const payload: UserSessionPayload = {
    ...user,
    exp: Math.floor(Date.now() / 1000) + USER_SESSION_TTL_SEC,
  };
  const body = encodeBase64Url(JSON.stringify(payload));
  const sig = hmacHex(`user:${body}`);
  return `${body}.${sig}`;
}

export function parseUserSessionValue(
  value: string | undefined | null
): UserSessionPayload | null {
  if (!value) return null;
  const parts = value.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;
  const expectedSig = hmacHex(`user:${body}`);
  if (!safeEqual(sig, expectedSig)) return null;

  const json = decodeBase64Url(body);
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as Partial<UserSessionPayload>;
    if (
      !parsed ||
      typeof parsed.discordId !== 'string' ||
      !parsed.discordId ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return {
      discordId: parsed.discordId,
      username: String(parsed.username || 'user'),
      displayName: String(parsed.displayName || parsed.username || 'User'),
      avatarInitials: String(parsed.avatarInitials || 'HX').slice(0, 2).toUpperCase(),
      avatarUrl: typeof parsed.avatarUrl === 'string' ? parsed.avatarUrl : null,
      roleIds: Array.isArray(parsed.roleIds)
        ? parsed.roleIds
            .map((id) => String(id || '').trim())
            .filter((id) => /^\d{15,22}$/.test(id))
            .slice(0, 32)
        : [],
      inGuild: typeof parsed.inGuild === 'boolean' ? parsed.inGuild : undefined,
      persona: String(parsed.persona || (parsed.isDummy ? 'vip_active' : 'discord')),
      isDummy: Boolean(parsed.isDummy),
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function getUserSessionFromRequest(req: Request): UserSessionPayload | null {
  const raw = readCookieFromHeader(req.headers.get('cookie'), USER_COOKIE_NAME);
  return parseUserSessionValue(raw);
}

export function buildUserSetCookie(value: string, req?: Request): string {
  const secure = isHttpsRequest(req) ? '; Secure' : '';
  return `${USER_COOKIE_NAME}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${USER_SESSION_TTL_SEC}${secure}`;
}

export function buildUserClearCookie(req?: Request): string {
  const secure = isHttpsRequest(req) ? '; Secure' : '';
  return `${USER_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

export function createLinkedKeyCookieValue(discordId: string, keyCode: string): string {
  const body = encodeBase64Url(
    JSON.stringify({
      discordId,
      keyCode,
      exp: Math.floor(Date.now() / 1000) + USER_SESSION_TTL_SEC,
    })
  );
  const sig = hmacHex(`link:${body}`);
  return `${body}.${sig}`;
}

export function parseLinkedKeyCookieValue(
  value: string | undefined | null,
  discordId: string
): string | null {
  if (!value || !discordId) return null;
  const parts = value.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;
  if (!safeEqual(sig, hmacHex(`link:${body}`))) return null;
  const json = decodeBase64Url(body);
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as { discordId?: string; keyCode?: string; exp?: number };
    if (
      parsed.discordId !== discordId ||
      !parsed.keyCode ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return String(parsed.keyCode).trim().toUpperCase();
  } catch {
    return null;
  }
}

export function getLinkedKeyFromRequest(req: Request, discordId: string): string | null {
  const raw = readCookieFromHeader(req.headers.get('cookie'), USER_LINKED_KEY_COOKIE);
  return parseLinkedKeyCookieValue(raw, discordId);
}

export function buildLinkedKeySetCookie(value: string, req?: Request): string {
  const secure = isHttpsRequest(req) ? '; Secure' : '';
  return `${USER_LINKED_KEY_COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${USER_SESSION_TTL_SEC}${secure}`;
}

export function buildLinkedKeyClearCookie(req?: Request): string {
  const secure = isHttpsRequest(req) ? '; Secure' : '';
  return `${USER_LINKED_KEY_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

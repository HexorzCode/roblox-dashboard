import https from 'node:https';
import { NextResponse } from 'next/server';
import { getDiscordGuildId } from '@/lib/discord-rest';
import { readCookieFromHeader } from '@/lib/key-auth';
import {
  buildExternalUrl,
  buildLinkedKeyClearCookie,
  buildOAuthStateClearCookie,
  buildUserSetCookie,
  createUserSessionCookieValue,
  getDiscordOAuthConfig,
  isDiscordOAuthConfigured,
  USER_OAUTH_STATE_COOKIE,
  verifyOAuthStateCookie,
} from '@/lib/user-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface DiscordTokenResponse {
  access_token?: string;
  token_type?: string;
  error?: string;
  error_description?: string;
}

interface DiscordUserMe {
  id?: string;
  username?: string;
  global_name?: string | null;
  avatar?: string | null;
}

interface DiscordGuildMemberMe {
  roles?: string[];
}

function httpsJsonRequest<T>(
  urlStr: string,
  opts: {
    method: 'GET' | 'POST';
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
  }
): Promise<{ status: number; data: T | null; raw: string }> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlStr);
    const bodyBuf = opts.body ? Buffer.from(opts.body, 'utf8') : null;
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': 'HexaHub-Dashboard/2.0',
      ...(opts.headers || {}),
    };
    if (bodyBuf) {
      headers['Content-Length'] = String(bodyBuf.length);
    }

    const req = https.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || 443,
        path: `${parsed.pathname}${parsed.search}`,
        method: opts.method,
        headers,
        family: 4,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let data: T | null = null;
          try {
            data = raw ? (JSON.parse(raw) as T) : null;
          } catch {
            data = null;
          }
          resolve({ status: res.statusCode || 500, data, raw });
        });
      }
    );

    req.setTimeout(opts.timeoutMs ?? 20_000, () => {
      req.destroy(new Error(`Request timeout after ${opts.timeoutMs ?? 20_000}ms`));
    });
    req.on('error', reject);
    if (bodyBuf) {
      req.write(bodyBuf);
    }
    req.end();
  });
}

function redirectError(req: Request, code: string) {
  const res = NextResponse.redirect(
    buildExternalUrl(req, `/?auth_error=${encodeURIComponent(code)}`)
  );
  res.headers.append('Set-Cookie', buildOAuthStateClearCookie(req));
  return res;
}

export async function GET(req: Request) {
  if (!isDiscordOAuthConfigured()) {
    return redirectError(req, 'oauth_not_configured');
  }

  const url = new URL(req.url);
  if (url.searchParams.get('error')) {
    return redirectError(req, 'discord_denied');
  }

  const code = (url.searchParams.get('code') || '').trim();
  const state = (url.searchParams.get('state') || '').trim();
  const stateCookie = readCookieFromHeader(
    req.headers.get('cookie'),
    USER_OAUTH_STATE_COOKIE
  );

  if (!code || !verifyOAuthStateCookie(stateCookie, state)) {
    return redirectError(req, 'invalid_state');
  }

  const { clientId, clientSecret, redirectUri } = getDiscordOAuthConfig(req);

  try {
    const formBody = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
    }).toString();

    const tokenRes = await httpsJsonRequest<DiscordTokenResponse>(
      'https://discord.com/api/v10/oauth2/token',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: formBody,
        timeoutMs: 20_000,
      }
    );

    if (tokenRes.status < 200 || tokenRes.status >= 300) {
      console.error(
        '[discord-oauth] token exchange failed:',
        tokenRes.status,
        tokenRes.raw.slice(0, 300)
      );
      return redirectError(req, 'token_exchange_failed');
    }

    const tokenData = tokenRes.data;
    if (!tokenData?.access_token) {
      return redirectError(req, 'missing_access_token');
    }

    const meRes = await httpsJsonRequest<DiscordUserMe>(
      'https://discord.com/api/v10/users/@me',
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
        },
        timeoutMs: 20_000,
      }
    );

    if (meRes.status < 200 || meRes.status >= 300 || !meRes.data) {
      console.error(
        '[discord-oauth] profile fetch failed:',
        meRes.status,
        meRes.raw.slice(0, 300)
      );
      return redirectError(req, 'profile_fetch_failed');
    }

    const me = meRes.data;
    const discordId = String(me.id || '').trim();
    if (!discordId) {
      return redirectError(req, 'invalid_profile');
    }

    const username = String(me.username || 'discord_user').trim();
    const displayName = String(me.global_name || username).trim();
    const avatarInitials =
      displayName
        .replace(/[^A-Za-z0-9 ]+/g, ' ')
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((w) => w[0] || '')
        .join('')
        .toUpperCase() || 'DC';
    const avatarUrl = me.avatar
      ? `https://cdn.discordapp.com/avatars/${encodeURIComponent(discordId)}/${encodeURIComponent(me.avatar)}.png?size=128`
      : null;

    // Fetch live Hexablox Community server roles via OAuth2 guilds.members.read (no bot token needed)
    let roleIds: string[] = [];
    let inGuild = false;
    try {
      const guildId = getDiscordGuildId();
      const memberRes = await httpsJsonRequest<DiscordGuildMemberMe>(
        `https://discord.com/api/v10/users/@me/guilds/${encodeURIComponent(guildId)}/member`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${tokenData.access_token}`,
          },
          timeoutMs: 10_000,
        }
      );
      if (memberRes.status >= 200 && memberRes.status < 300 && memberRes.data) {
        inGuild = true;
        if (Array.isArray(memberRes.data.roles)) {
          roleIds = memberRes.data.roles
            .map((id) => String(id || '').trim())
            .filter((id) => /^\d{15,22}$/.test(id))
            .slice(0, 32);
        }
      }
    } catch (err) {
      console.warn('[discord-oauth] guild member role fetch skipped:', err);
    }

    const sessionVal = createUserSessionCookieValue({
      discordId,
      username,
      displayName,
      avatarInitials,
      avatarUrl,
      roleIds,
      inGuild,
      persona: 'discord',
      isDummy: false,
    });

    const res = NextResponse.redirect(buildExternalUrl(req, '/'));
    res.headers.append('Set-Cookie', buildOAuthStateClearCookie(req));
    res.headers.append('Set-Cookie', buildLinkedKeyClearCookie(req));
    res.headers.append('Set-Cookie', buildUserSetCookie(sessionVal, req));
    return res;
  } catch (err) {
    console.error('[discord-oauth] network error:', err);
    return redirectError(req, 'oauth_network_error');
  }
}

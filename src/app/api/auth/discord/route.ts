import { NextResponse } from 'next/server';
import {
  buildExternalUrl,
  buildOAuthStateSetCookie,
  createOAuthStateCookieValue,
  getDiscordOAuthConfig,
  isDiscordOAuthConfigured,
} from '@/lib/user-auth';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  if (!isDiscordOAuthConfigured()) {
    const fallbackUrl = buildExternalUrl(req, '/?auth_error=oauth_not_configured');
    return NextResponse.redirect(fallbackUrl);
  }

  const { clientId, redirectUri } = getDiscordOAuthConfig(req);
  const { state, cookieValue } = createOAuthStateCookieValue();

  const authorizeUrl = new URL('https://discord.com/oauth2/authorize');
  authorizeUrl.searchParams.set('client_id', clientId);
  authorizeUrl.searchParams.set('response_type', 'code');
  authorizeUrl.searchParams.set('redirect_uri', redirectUri);
  authorizeUrl.searchParams.set('scope', 'identify guilds.members.read');
  authorizeUrl.searchParams.set('state', state);
  authorizeUrl.searchParams.set('prompt', 'consent');

  const res = NextResponse.redirect(authorizeUrl);
  res.headers.set('Set-Cookie', buildOAuthStateSetCookie(cookieValue, req));
  return res;
}

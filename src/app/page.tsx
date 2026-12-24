import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import UserDashboardClient from '@/components/UserDashboardClient';
import {
  isDiscordOAuthConfigured,
  parseLinkedKeyCookieValue,
  parseUserSessionValue,
  USER_COOKIE_NAME,
  USER_LINKED_KEY_COOKIE,
} from '@/lib/user-auth';
import {
  buildDummyUserDashboardData,
  DUMMY_DISCORD_PERSONAS,
} from '@/lib/user-dummy';
import { buildRealUserDashboardData } from '@/lib/user-real';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'HexaHub V2 — User Premium Dashboard',
  description: 'Authorize with Discord to monitor your online Roblox accounts and backpack items',
};

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ auth_error?: string }>;
}) {
  const [cookieStore, sp] = await Promise.all([cookies(), searchParams]);
  const session = parseUserSessionValue(cookieStore.get(USER_COOKIE_NAME)?.value);
  const oauthConfigured = isDiscordOAuthConfigured();
  const allowDummyFallback = process.env.NODE_ENV !== 'production' || !oauthConfigured;

  let initialDashboard = null;
  if (session) {
    if (session.isDummy) {
      const linkedKey = parseLinkedKeyCookieValue(
        cookieStore.get(USER_LINKED_KEY_COOKIE)?.value,
        session.discordId
      );
      initialDashboard = buildDummyUserDashboardData(session, linkedKey, 0);
    } else {
      initialDashboard = await buildRealUserDashboardData(session);
    }
  }

  return (
    <UserDashboardClient
      initialDashboard={initialDashboard}
      initialAvatarUrl={session?.avatarUrl || null}
      oauthConfigured={oauthConfigured}
      allowDummyFallback={allowDummyFallback}
      authErrorCode={sp?.auth_error || null}
      personas={DUMMY_DISCORD_PERSONAS}
    />
  );
}

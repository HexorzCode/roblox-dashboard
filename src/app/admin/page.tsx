import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import DashboardClient from '@/components/DashboardClient';
import DashboardLogin from '@/components/DashboardLogin';
import {
  ADMIN_COOKIE_NAME,
  isAdminPasswordConfigured,
  isValidAdminSessionValue,
} from '@/lib/key-auth';
import { listMutationSignals, redactMutationSignal } from '@/lib/mutation-store';
import { getSnapshot } from '@/lib/store';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Roblox AFK Monitor — Admin',
  description: 'Private Admin AFK Account Monitor',
};

export default async function AdminMonitorPage() {
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get(ADMIN_COOKIE_NAME)?.value;
  const authenticated = isValidAdminSessionValue(sessionCookie);

  if (!authenticated) {
    return <DashboardLogin configured={isAdminPasswordConfigured()} />;
  }

  const [snapshot, initialMutations] = await Promise.all([
    getSnapshot(),
    listMutationSignals({ status: 'all' })
      .then((rows) => rows.map(redactMutationSignal))
      .catch(() => []),
  ]);
  return <DashboardClient initialSnapshot={snapshot} initialMutations={initialMutations} />;
}

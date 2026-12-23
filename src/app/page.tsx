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

export default async function HomePage() {
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get(ADMIN_COOKIE_NAME)?.value;
  const authenticated = isValidAdminSessionValue(sessionCookie);

  if (!authenticated) {
    return <DashboardLogin configured={isAdminPasswordConfigured()} />;
  }

  const [snapshot, initialMutations] = await Promise.all([
    getSnapshot(),
    listMutationSignals({ status: 'all', limit: 100 })
      .then((rows) => rows.map(redactMutationSignal))
      .catch(() => []),
  ]);
  return <DashboardClient initialSnapshot={snapshot} initialMutations={initialMutations} />;
}

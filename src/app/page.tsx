import DashboardClient from '@/components/DashboardClient';
import { getSnapshot } from '@/lib/store';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const snapshot = await getSnapshot();
  return <DashboardClient initialSnapshot={snapshot} />;
}

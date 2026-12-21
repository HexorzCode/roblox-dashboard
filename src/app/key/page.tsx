import type { Metadata } from 'next';
import KeyGetClient from '@/components/KeyGetClient';
import { getDefaultTtlHours } from '@/lib/key-store';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'HexaHub V2 — Get Key',
  description: 'Get a free 12-hour license key for HexaHub V2',
};

export default function KeyGetPage() {
  const ttlHours = getDefaultTtlHours();
  const lootlabsConfigured = Boolean((process.env.LOOTLABS_BASE_LINK || '').trim());
  return <KeyGetClient ttlHours={ttlHours} lootlabsConfigured={lootlabsConfigured} />;
}

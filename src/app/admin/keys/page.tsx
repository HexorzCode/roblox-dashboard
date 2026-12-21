import type { Metadata } from 'next';
import KeyAdminClient from '@/components/KeyAdminClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'HexaHub V2 — Key Admin',
  description: 'Admin panel for managing HexaHub V2 license keys',
};

export default function KeyAdminPage() {
  return <KeyAdminClient />;
}

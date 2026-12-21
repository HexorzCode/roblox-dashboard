import type { Metadata } from 'next';
import KeyClaimClient from '@/components/KeyClaimClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'HexaHub V2 — Claim Key',
  description: 'Claim your HexaHub V2 license key',
};

export default async function KeyClaimPage({
  searchParams,
}: {
  searchParams: Promise<{ sid?: string; t?: string }>;
}) {
  const sp = await searchParams;
  return <KeyClaimClient sid={sp.sid || ''} token={sp.t || ''} />;
}

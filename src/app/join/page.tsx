import JoinGameClient from '@/components/JoinGameClient';

export const dynamic = 'force-dynamic';

const DEFAULT_PLACE_ID = '86473586185495';

function sanitizePlaceId(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  const digits = s.replace(/\D+/g, '').slice(0, 24);
  return digits.length > 0 ? digits : DEFAULT_PLACE_ID;
}

function sanitizeJobId(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  const cleaned = s.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 128);
  return cleaned;
}

export default async function JoinGamePage({
  searchParams,
}: {
  searchParams: Promise<{ placeId?: string; jobId?: string }>;
}) {
  const params = await searchParams;
  const placeId = sanitizePlaceId(params?.placeId);
  const jobId = sanitizeJobId(params?.jobId);

  return <JoinGameClient placeId={placeId} jobId={jobId} />;
}

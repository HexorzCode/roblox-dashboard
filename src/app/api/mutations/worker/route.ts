import fs from 'fs';
import path from 'path';
import { CORS_HEADERS, optionsResponse } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const WORKER_FILE = path.join(process.cwd(), 'hexahub-mutation-worker.luau');

export async function OPTIONS() {
  return optionsResponse();
}

export async function GET() {
  try {
    const content = await fs.promises.readFile(WORKER_FILE, 'utf8');
    return new Response(content, {
      status: 200,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  } catch {
    return new Response('-- Worker script not found\n', {
      status: 404,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  }
}

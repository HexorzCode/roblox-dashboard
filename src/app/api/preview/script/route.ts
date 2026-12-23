import fs from 'fs';
import path from 'path';
import { CORS_HEADERS, optionsResponse } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PREVIEW_FILE = path.join(process.cwd(), 'hexahub-preview.luau');

export async function OPTIONS() {
  return optionsResponse();
}

export async function GET() {
  try {
    const content = await fs.promises.readFile(PREVIEW_FILE, 'utf8');
    return new Response(content, {
      status: 200,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  } catch {
    return new Response('-- Preview script not found\n', {
      status: 404,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  }
}

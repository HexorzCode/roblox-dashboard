import { CORS_HEADERS, optionsResponse } from '@/lib/http';
import { requireAdminResponse } from '@/lib/key-auth';
import { getSnapshot, subscribeSse } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function OPTIONS() {
  return optionsResponse();
}

export async function GET(req: Request) {
  const denied = requireAdminResponse(req);
  if (denied) return denied;
  const initial = await getSnapshot();
  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const sendChunk = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          if (unsubscribe) {
            unsubscribe();
            unsubscribe = null;
          }
        }
      };

      sendChunk(`event: update\ndata: ${JSON.stringify(initial)}\n\n`);
      unsubscribe = subscribeSse(sendChunk);

      req.signal.addEventListener('abort', () => {
        if (unsubscribe) {
          unsubscribe();
          unsubscribe = null;
        }
        try {
          controller.close();
        } catch {
          // ignore already closed stream
        }
      });
    },
    cancel() {
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}

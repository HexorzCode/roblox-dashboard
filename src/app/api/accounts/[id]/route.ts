import { jsonResponse, optionsResponse } from '@/lib/http';
import { deleteAccount } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function OPTIONS() {
  return optionsResponse();
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id: rawId } = await context.params;
  const id = decodeURIComponent(rawId);
  if (await deleteAccount(id)) {
    return jsonResponse({ ok: true });
  }
  return jsonResponse({ ok: false, error: 'Akun tidak ditemukan' }, 404);
}

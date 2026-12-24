import {
  HEXABLOX_DISCORD_DEFAULTS,
  isDiscordConfigured,
  postDiscordMessage,
} from '@/lib/discord-rest';
import { jsonResponse, optionsResponse } from '@/lib/http';
import { checkMemoryRateLimit, getClientIp, sha256Hex } from '@/lib/key-store';
import { authorizeMutationRequest } from '@/lib/mutation-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const WEBHOOK_CHANNEL_CACHE_TTL_MS = 10 * 60 * 1000;
const webhookChannelCache = new Map<string, { channelId: string; exp: number }>();

const WEBHOOK_URL_RE =
  /^https:\/\/(?:(?:canary|ptb)\.)?(?:discord|discordapp)\.com\/api(?:\/v\d+)?\/webhooks\/(\d+)\/([A-Za-z0-9_.-]+)(?:[?#].*)?$/i;

function isAllowedWebhookUrl(raw: string): boolean {
  return WEBHOOK_URL_RE.test(raw);
}

function appendWithComponents(rawUrl: string): string {
  if (/with_components=/i.test(rawUrl)) return rawUrl;
  return `${rawUrl}${rawUrl.includes('?') ? '&' : '?'}with_components=true`;
}

async function resolveChannelIdFromWebhook(webhookUrl: string): Promise<string | null> {
  const m = WEBHOOK_URL_RE.exec(webhookUrl);
  if (!m) return null;
  const hookId = m[1];
  const hookToken = m[2];
  const now = Date.now();
  const cached = webhookChannelCache.get(hookId);
  if (cached && cached.exp > now) {
    return cached.channelId;
  }

  try {
    const res = await fetch(
      `https://discord.com/api/v10/webhooks/${encodeURIComponent(hookId)}/${encodeURIComponent(hookToken)}`,
      {
        method: 'GET',
        signal: AbortSignal.timeout(8000),
        cache: 'no-store',
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { channel_id?: string };
    const chId = typeof data?.channel_id === 'string' ? data.channel_id.trim() : '';
    if (!chId) return null;
    if (webhookChannelCache.size > 200) {
      const oldest = webhookChannelCache.keys().next().value;
      if (oldest) webhookChannelCache.delete(oldest);
    }
    webhookChannelCache.set(hookId, {
      channelId: chId,
      exp: now + WEBHOOK_CHANNEL_CACHE_TTL_MS,
    });
    return chId;
  } catch {
    return null;
  }
}

export async function OPTIONS() {
  return optionsResponse();
}

export async function POST(req: Request) {
  const ip = getClientIp(req);
  if (!checkMemoryRateLimit(`mut-discord:${sha256Hex(ip).slice(0, 16)}`, 300, 60)) {
    return jsonResponse({ ok: false, error: 'Rate limited.' }, 429);
  }

  const auth = await authorizeMutationRequest(req, 'write');
  if (!auth.authorized) {
    return jsonResponse(
      { ok: false, reason: auth.reason, error: auth.error },
      auth.status || 401
    );
  }

  let body: {
    webhookUrl?: string;
    channelId?: string;
    title?: string;
    description?: string;
    worker?: string;
    placeId?: number | string;
    jobId?: string;
    color?: number;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON payload.' }, 400);
  }

  const webhookUrl = String(body.webhookUrl || '').trim();
  const explicitChannelId = String(body.channelId || '').trim();
  const title = String(body.title || 'Mutation Found').trim().slice(0, 256);
  const description = String(body.description || '').trim().slice(0, 4000);
  const worker = String(body.worker || 'worker').trim().slice(0, 64) || 'worker';
  const placeIdDigits = String(body.placeId || '86473586185495').replace(/\D+/g, '') || '86473586185495';
  const jobId = String(body.jobId || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 128);
  const colorRaw = Number(body.color);
  const color = Number.isFinite(colorRaw) && colorRaw >= 0 && colorRaw <= 0xffffff ? Math.floor(colorRaw) : 5763719;

  const joinUrl = jobId
    ? `https://hexablox-dashboard.vercel.app/join?placeId=${placeIdDigits}&jobId=${encodeURIComponent(jobId)}`
    : `https://hexablox-dashboard.vercel.app/join?placeId=${placeIdDigits}`;

  const components = [
    {
      type: 1,
      components: [
        {
          type: 2,
          style: 5,
          label: 'Join Game',
          url: joinUrl,
        },
      ],
    },
  ];

  // 1) Preferred: Bot token post (always renders a native Discord Join Game button)
  if (isDiscordConfigured()) {
    let targetChannelId = /^\d{15,22}$/.test(explicitChannelId) ? explicitChannelId : '';
    if (!targetChannelId && webhookUrl && isAllowedWebhookUrl(webhookUrl)) {
      const resolved = await resolveChannelIdFromWebhook(webhookUrl);
      if (resolved) targetChannelId = resolved;
    }
    if (!targetChannelId) {
      targetChannelId = HEXABLOX_DISCORD_DEFAULTS.channels.mutationHunter;
    }

    try {
      const sent = await postDiscordMessage(targetChannelId, {
        embeds: [
          {
            title,
            description,
            color,
            fields: [
              { name: 'Worker', value: worker, inline: true },
              { name: 'PlaceId', value: placeIdDigits, inline: true },
              {
                name: 'JobId',
                value: jobId ? `\`${jobId}\`` : '-',
                inline: false,
              },
            ],
            timestamp: new Date().toISOString(),
          },
        ],
        components,
      });
      return jsonResponse({
        ok: true,
        mode: 'bot',
        channelId: sent.channel_id || targetChannelId,
        messageId: sent.id,
      });
    } catch (err) {
      console.warn('[mutations/discord] bot post failed, falling back to webhook:', err);
    }
  }

  // 2) Fallback: Direct Discord webhook POST (with_components=true + clickable embed link)
  if (webhookUrl && isAllowedWebhookUrl(webhookUrl)) {
    const jobFieldValue = jobId
      ? `\`${jobId}\`\n[Join Game Server](${joinUrl})`
      : `[Join Game](${joinUrl})`;
    const webhookPayload: Record<string, unknown> = {
      username: 'HexaHub Mutation Worker',
      embeds: [
        {
          title,
          description,
          color,
          fields: [
            { name: 'Worker', value: worker, inline: true },
            { name: 'PlaceId', value: placeIdDigits, inline: true },
            { name: 'JobId', value: jobFieldValue, inline: false },
          ],
          timestamp: new Date().toISOString(),
        },
      ],
      components,
    };

    try {
      const postWithComp = await fetch(appendWithComponents(webhookUrl), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(webhookPayload),
        signal: AbortSignal.timeout(8000),
        cache: 'no-store',
      });
      if (postWithComp.ok) {
        return jsonResponse({ ok: true, mode: 'webhook' });
      }
      if (postWithComp.status === 400) {
        delete webhookPayload.components;
        const retryRes = await fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(webhookPayload),
          signal: AbortSignal.timeout(8000),
          cache: 'no-store',
        });
        if (retryRes.ok) {
          return jsonResponse({ ok: true, mode: 'webhook_no_components' });
        }
        return jsonResponse(
          { ok: false, error: `Webhook fallback returned HTTP ${retryRes.status}` },
          502
        );
      }
      return jsonResponse(
        { ok: false, error: `Webhook fallback returned HTTP ${postWithComp.status}` },
        502
      );
    } catch (err) {
      return jsonResponse(
        { ok: false, error: err instanceof Error ? err.message : 'Webhook fallback failed.' },
        502
      );
    }
  }

  return jsonResponse(
    { ok: false, error: 'Neither DISCORD_BOT_TOKEN nor a valid Discord webhookUrl is available.' },
    503
  );
}

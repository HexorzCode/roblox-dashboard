import { jsonResponse } from '@/lib/http';
import { requireAdminResponse } from '@/lib/key-auth';
import {
  buildChangelogDiscordPayload,
  buildPremiumPanelDiscordPayload,
  buildRedeemKeyPanelDiscordPayload,
  buildVipShopDiscordPayload,
  getDiscordOverview,
  HEXABLOX_DISCORD_DEFAULTS,
  isDiscordConfigured,
  modifyDiscordMemberRole,
  postDiscordMessage,
  refreshLiveShopPanel,
  resolveDiscordPing,
} from '@/lib/discord-rest';
import { getLiveUsdRates, getVipDiscount } from '@/lib/vip-store';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const unauth = requireAdminResponse(req);
  if (unauth) return unauth;
  const overview = await getDiscordOverview();
  return jsonResponse({ ok: true, ...overview });
}

export async function POST(req: Request) {
  const unauth = requireAdminResponse(req);
  if (unauth) return unauth;

  if (!isDiscordConfigured()) {
    return jsonResponse(
      {
        ok: false,
        error: 'DISCORD_BOT_TOKEN is not set in Vercel environment variables yet.',
      },
      400
    );
  }

  try {
    const body = (await req.json().catch(() => ({}))) as {
      action?: 'announce' | 'changelog' | 'refresh-shop' | 'send-panel' | 'role' | 'message';
      channelId?: string;
      title?: string;
      message?: string;
      color?: string;
      ping?: string;
      summary?: string;
      added?: string;
      improved?: string;
      fixed?: string;
      panelType?: 'vip-shop' | 'premium-panel' | 'redeem-key';
      discordUserId?: string;
      roleId?: string;
      roleAction?: 'add' | 'remove';
      useEmbed?: boolean;
    };

    if (body.action === 'announce') {
      const channelId = String(
        body.channelId || HEXABLOX_DISCORD_DEFAULTS.channels.announcements
      ).trim();
      const title = String(body.title || '').trim();
      const message = String(body.message || '').trim();
      if (!title || !message) {
        return jsonResponse({ ok: false, error: 'Title and message are required.' }, 400);
      }
      const hex = String(body.color || '#8b5cf6').replace('#', '');
      const colorNum = Number.parseInt(hex, 16);
      const pingObj = resolveDiscordPing(body.ping || 'none');
      const sent = await postDiscordMessage(channelId, {
        content: pingObj.content,
        allowed_mentions: pingObj.allowed_mentions,
        embeds: [
          {
            color: Number.isFinite(colorNum) ? colorNum : 0x8b5cf6,
            title: title.slice(0, 256),
            description: message.slice(0, 4000),
            footer: { text: 'Posted by HexaHub Team • Hexablox Community' },
            timestamp: new Date().toISOString(),
          },
        ],
      });
      return jsonResponse({ ok: true, messageId: sent.id, channelId: sent.channel_id });
    }

    if (body.action === 'changelog') {
      const channelId = String(
        body.channelId || HEXABLOX_DISCORD_DEFAULTS.channels.changelogs
      ).trim();
      if (!body.summary && !body.added && !body.improved && !body.fixed) {
        return jsonResponse(
          { ok: false, error: 'Fill at least one of summary, added, improved, or fixed.' },
          400
        );
      }
      const payload = buildChangelogDiscordPayload({
        title: body.title,
        summary: body.summary,
        added: body.added,
        improved: body.improved,
        fixed: body.fixed,
        ping: body.ping || 'updatePing',
      });
      const sent = await postDiscordMessage(channelId, payload);
      return jsonResponse({ ok: true, messageId: sent.id, channelId: sent.channel_id });
    }

    if (body.action === 'refresh-shop') {
      const [fx, discount] = await Promise.all([getLiveUsdRates(), getVipDiscount()]);
      const res = await refreshLiveShopPanel(fx.rates, discount);
      return jsonResponse({ ok: true, ...res });
    }

    if (body.action === 'send-panel') {
      const panelType = body.panelType || 'vip-shop';
      const defaultCh =
        panelType === 'premium-panel'
          ? HEXABLOX_DISCORD_DEFAULTS.channels.premiumPanel
          : HEXABLOX_DISCORD_DEFAULTS.channels.buyPremium;
      const channelId = String(body.channelId || defaultCh).trim();

      let payload: Record<string, unknown>;
      if (panelType === 'premium-panel') {
        payload = buildPremiumPanelDiscordPayload();
      } else if (panelType === 'redeem-key') {
        payload = buildRedeemKeyPanelDiscordPayload();
      } else {
        const [fx, discount] = await Promise.all([getLiveUsdRates(), getVipDiscount()]);
        payload = buildVipShopDiscordPayload(fx.rates, discount);
      }
      const sent = await postDiscordMessage(channelId, payload);
      return jsonResponse({ ok: true, messageId: sent.id, channelId: sent.channel_id });
    }

    if (body.action === 'role') {
      const userId = String(body.discordUserId || '').trim();
      const roleId = String(body.roleId || HEXABLOX_DISCORD_DEFAULTS.roles.premiumUser).trim();
      const roleAction = body.roleAction === 'remove' ? 'remove' : 'add';
      if (!/^\d{15,22}$/.test(userId)) {
        return jsonResponse({ ok: false, error: 'Enter a valid Discord User ID (15-22 digits).' }, 400);
      }
      const res = await modifyDiscordMemberRole(userId, roleId, roleAction);
      return jsonResponse(res);
    }

    if (body.action === 'message') {
      const channelId = String(body.channelId || '').trim();
      const message = String(body.message || '').trim();
      if (!channelId || !message) {
        return jsonResponse({ ok: false, error: 'Channel and message are required.' }, 400);
      }
      const payload: Record<string, unknown> = body.useEmbed
        ? {
            embeds: [
              {
                color: 0x8b5cf6,
                title: body.title ? String(body.title).trim().slice(0, 256) : undefined,
                description: message.slice(0, 4000),
                timestamp: new Date().toISOString(),
              },
            ],
          }
        : { content: message.slice(0, 2000) };
      const sent = await postDiscordMessage(channelId, payload);
      return jsonResponse({ ok: true, messageId: sent.id, channelId: sent.channel_id });
    }

    return jsonResponse({ ok: false, error: 'Unknown Discord action.' }, 400);
  } catch (err) {
    return jsonResponse(
      { ok: false, error: err instanceof Error ? err.message : 'Discord action failed.' },
      500
    );
  }
}

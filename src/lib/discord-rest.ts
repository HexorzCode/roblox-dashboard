import {
  computeDiscountedPlanPrice,
  formatVipAmount,
  isDiscountActiveForPlan,
  VIP_CURRENCIES,
  VIP_PLANS,
  type VipCurrencyCode,
  type VipDiscountConfig,
  type VipPlanId,
} from './vip-store';

const DISCORD_API_BASE = 'https://discord.com/api/v10';

export const HEXABLOX_DISCORD_DEFAULTS = {
  guildId: '1584419567378108551',
  channels: {
    announcements: '1584420516117348518',
    changelogs: '1584558713895788584',
    scriptStatus: '1584558712042029116',
    buyPremium: '1585570922553802857',
    buyPremiumMsg: '1585570959346368575',
    premiumPanel: '1585694114484060251',
    mutationHunter: '1585694116875079832',
    premiumChat: '1585694119286808749',
    publicChat: '1584558715921502350',
  },
  roles: {
    owner: (process.env.DISCORD_OWNER_ROLE_ID || '').trim(),
    admin: '1584420559658426491',
    moderator: '1584420562480930846',
    member: '1584420639589269689',
    announcePing: '1584558683998789723',
    updatePing: '1584558685869441044',
    giveawayPing: '1584558688033710171',
    premiumUser: '1585694110394753257',
  },
};

export interface DiscordRoleMeta {
  id: string;
  name: string;
  color: string;
  priority: number;
  kind: 'owner' | 'staff' | 'premium' | 'member' | 'ping' | 'other';
}

export const HEXABLOX_ROLE_CATALOG: DiscordRoleMeta[] = [
  {
    id: HEXABLOX_DISCORD_DEFAULTS.roles.admin,
    name: 'Admin',
    color: '#ef4444',
    priority: 90,
    kind: 'staff',
  },
  {
    id: HEXABLOX_DISCORD_DEFAULTS.roles.moderator,
    name: 'Moderator',
    color: '#f59e0b',
    priority: 80,
    kind: 'staff',
  },
  {
    id: HEXABLOX_DISCORD_DEFAULTS.roles.premiumUser,
    name: 'Premium User',
    color: '#a855f7',
    priority: 70,
    kind: 'premium',
  },
  {
    id: HEXABLOX_DISCORD_DEFAULTS.roles.member,
    name: 'Member',
    color: '#94a3b8',
    priority: 30,
    kind: 'member',
  },
  {
    id: HEXABLOX_DISCORD_DEFAULTS.roles.announcePing,
    name: 'Announcement Ping',
    color: '#38bdf8',
    priority: 20,
    kind: 'ping',
  },
  {
    id: HEXABLOX_DISCORD_DEFAULTS.roles.updatePing,
    name: 'Script Update Ping',
    color: '#34d399',
    priority: 15,
    kind: 'ping',
  },
  {
    id: HEXABLOX_DISCORD_DEFAULTS.roles.giveawayPing,
    name: 'Giveaway Ping',
    color: '#f472b6',
    priority: 10,
    kind: 'ping',
  },
];

function intColorToHex(color: number | undefined): string {
  if (!color || color <= 0) return '#94a3b8';
  return `#${color.toString(16).padStart(6, '0')}`;
}

function classifyRoleKind(id: string, name: string): DiscordRoleMeta['kind'] {
  const lower = name.trim().toLowerCase();
  if ((HEXABLOX_DISCORD_DEFAULTS.roles.owner && id === HEXABLOX_DISCORD_DEFAULTS.roles.owner) || lower === 'owner') {
    return 'owner';
  }
  if (
    id === HEXABLOX_DISCORD_DEFAULTS.roles.admin ||
    id === HEXABLOX_DISCORD_DEFAULTS.roles.moderator ||
    lower === 'admin' ||
    lower === 'moderator'
  ) {
    return 'staff';
  }
  if (id === HEXABLOX_DISCORD_DEFAULTS.roles.premiumUser || lower === 'premium user' || lower === 'vip member') {
    return 'premium';
  }
  if (id === HEXABLOX_DISCORD_DEFAULTS.roles.member || lower === 'member') {
    return 'member';
  }
  if (
    id === HEXABLOX_DISCORD_DEFAULTS.roles.announcePing ||
    id === HEXABLOX_DISCORD_DEFAULTS.roles.updatePing ||
    id === HEXABLOX_DISCORD_DEFAULTS.roles.giveawayPing ||
    lower.endsWith('ping')
  ) {
    return 'ping';
  }
  return 'other';
}

function isDecorativeRoleName(name: string): boolean {
  const trimmed = name.trim();
  return trimmed.startsWith('--') && trimmed.endsWith('--');
}

export async function resolveDiscordMemberRoles(
  roleIds: string[]
): Promise<{
  roles: DiscordRoleMeta[];
  hasPremiumRole: boolean;
  isStaff: boolean;
}> {
  const cleanIds = Array.from(
    new Set(roleIds.map((id) => String(id || '').trim()).filter(Boolean))
  );
  if (cleanIds.length === 0) {
    return { roles: [], hasPremiumRole: false, isStaff: false };
  }

  const metaById = new Map<string, DiscordRoleMeta>();
  for (const r of HEXABLOX_ROLE_CATALOG) {
    metaById.set(r.id, r);
  }
  if (HEXABLOX_DISCORD_DEFAULTS.roles.owner) {
    metaById.set(HEXABLOX_DISCORD_DEFAULTS.roles.owner, {
      id: HEXABLOX_DISCORD_DEFAULTS.roles.owner,
      name: 'Owner',
      color: '#22c55e',
      priority: 100,
      kind: 'owner',
    });
  }

  // Enrich with live role names/colors when DISCORD_BOT_TOKEN is configured
  if (isDiscordConfigured()) {
    try {
      const guildId = getDiscordGuildId();
      const rawRoles = await discordFetch<
        Array<{ id: string; name: string; position: number; color: number; managed?: boolean }>
      >(`/guilds/${encodeURIComponent(guildId)}/roles`);
      for (const r of rawRoles) {
        if (r.id === guildId || r.managed || isDecorativeRoleName(r.name)) continue;
        const kind = classifyRoleKind(r.id, r.name);
        const existing = metaById.get(r.id);
        metaById.set(r.id, {
          id: r.id,
          name: r.name,
          color: r.color > 0 ? intColorToHex(r.color) : existing?.color || '#94a3b8',
          priority: existing?.priority ?? (kind === 'owner' ? 100 : r.position),
          kind,
        });
      }
    } catch {
      // Fall back to static catalog
    }
  }

  const resolved: DiscordRoleMeta[] = [];
  for (const id of cleanIds) {
    const meta = metaById.get(id);
    if (!meta || isDecorativeRoleName(meta.name)) continue;
    resolved.push(meta);
  }

  resolved.sort((a, b) => b.priority - a.priority || a.name.localeCompare(b.name));
  const hasPremiumRole = resolved.some((r) => r.kind === 'premium');
  const isStaff = resolved.some((r) => r.kind === 'owner' || r.kind === 'staff');

  return { roles: resolved, hasPremiumRole, isStaff };
}

export function getDiscordBotToken(): string {
  return (process.env.DISCORD_BOT_TOKEN || process.env.DISCORD_TOKEN || '').trim();
}

export function getDiscordGuildId(): string {
  return (process.env.DISCORD_GUILD_ID || HEXABLOX_DISCORD_DEFAULTS.guildId).trim();
}

export function isDiscordConfigured(): boolean {
  return Boolean(getDiscordBotToken());
}

async function discordFetch<T = unknown>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getDiscordBotToken();
  if (!token) {
    throw new Error('DISCORD_BOT_TOKEN is not configured in Vercel environment variables.');
  }
  const res = await fetch(`${DISCORD_API_BASE}${endpoint}`, {
    ...options,
    headers: {
      Authorization: `Bot ${token}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    signal: AbortSignal.timeout(10000),
    cache: 'no-store',
  });
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const errObj = data as { message?: string } | null;
    throw new Error(`Discord API ${res.status}: ${errObj?.message || text.slice(0, 200)}`);
  }
  return data as T;
}

export interface DiscordChannelItem {
  id: string;
  name: string;
  type: number;
  position: number;
  parentId: string | null;
}

export interface DiscordRoleItem {
  id: string;
  name: string;
  position: number;
  color: number;
}

export async function getDiscordOverview(): Promise<{
  configured: boolean;
  guildId: string;
  botUser?: { id: string; username: string; discriminator?: string };
  channels: DiscordChannelItem[];
  roles: DiscordRoleItem[];
  defaults: typeof HEXABLOX_DISCORD_DEFAULTS;
  error?: string;
}> {
  const guildId = getDiscordGuildId();
  if (!isDiscordConfigured()) {
    return {
      configured: false,
      guildId,
      channels: [],
      roles: [],
      defaults: HEXABLOX_DISCORD_DEFAULTS,
    };
  }
  try {
    const [me, rawChannels, rawRoles] = await Promise.all([
      discordFetch<{ id: string; username: string; discriminator?: string }>('/users/@me'),
      discordFetch<
        Array<{ id: string; name: string; type: number; position: number; parent_id?: string | null }>
      >(`/guilds/${encodeURIComponent(guildId)}/channels`),
      discordFetch<Array<{ id: string; name: string; position: number; color: number; managed?: boolean }>>(
        `/guilds/${encodeURIComponent(guildId)}/roles`
      ),
    ]);

    const channels = rawChannels
      .filter((c) => c.type === 0 || c.type === 5)
      .sort((a, b) => a.position - b.position)
      .map((c) => ({
        id: c.id,
        name: c.name,
        type: c.type,
        position: c.position,
        parentId: c.parent_id || null,
      }));

    const roles = rawRoles
      .filter((r) => r.id !== guildId && !r.managed)
      .sort((a, b) => b.position - a.position)
      .map((r) => ({
        id: r.id,
        name: r.name,
        position: r.position,
        color: r.color,
      }));

    return {
      configured: true,
      guildId,
      botUser: me,
      channels,
      roles,
      defaults: HEXABLOX_DISCORD_DEFAULTS,
    };
  } catch (err) {
    return {
      configured: true,
      guildId,
      channels: [],
      roles: [],
      defaults: HEXABLOX_DISCORD_DEFAULTS,
      error: err instanceof Error ? err.message : 'Failed to reach Discord API.',
    };
  }
}

export async function postDiscordMessage(channelId: string, body: Record<string, unknown>) {
  return discordFetch<{ id: string; channel_id: string }>(
    `/channels/${encodeURIComponent(channelId)}/messages`,
    {
      method: 'POST',
      body: JSON.stringify(body),
    }
  );
}

export async function editDiscordMessage(
  channelId: string,
  messageId: string,
  body: Record<string, unknown>
) {
  return discordFetch<{ id: string; channel_id: string }>(
    `/channels/${encodeURIComponent(channelId)}/messages/${encodeURIComponent(messageId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(body),
    }
  );
}

export async function modifyDiscordMemberRole(
  userId: string,
  roleId: string,
  action: 'add' | 'remove'
) {
  const guildId = getDiscordGuildId();
  await discordFetch<void>(
    `/guilds/${encodeURIComponent(guildId)}/members/${encodeURIComponent(userId)}/roles/${encodeURIComponent(roleId)}`,
    { method: action === 'add' ? 'PUT' : 'DELETE' }
  );
  return { ok: true, userId, roleId, action };
}

export function resolveDiscordPing(ping: string): {
  content?: string;
  allowed_mentions: { parse: string[]; roles?: string[] };
} {
  if (ping === 'everyone') {
    return { content: '@everyone', allowed_mentions: { parse: ['everyone'] } };
  }
  if (ping === 'announcePing') {
    return {
      content: `<@&${HEXABLOX_DISCORD_DEFAULTS.roles.announcePing}>`,
      allowed_mentions: { parse: [], roles: [HEXABLOX_DISCORD_DEFAULTS.roles.announcePing] },
    };
  }
  if (ping === 'updatePing') {
    return {
      content: `<@&${HEXABLOX_DISCORD_DEFAULTS.roles.updatePing}>`,
      allowed_mentions: { parse: [], roles: [HEXABLOX_DISCORD_DEFAULTS.roles.updatePing] },
    };
  }
  if (ping === 'giveawayPing') {
    return {
      content: `<@&${HEXABLOX_DISCORD_DEFAULTS.roles.giveawayPing}>`,
      allowed_mentions: { parse: [], roles: [HEXABLOX_DISCORD_DEFAULTS.roles.giveawayPing] },
    };
  }
  return { allowed_mentions: { parse: [] } };
}

export function buildVipShopDiscordPayload(
  rates: Partial<Record<VipCurrencyCode, number>>,
  discount?: VipDiscountConfig | null
): Record<string, unknown> {
  const now = Date.now();
  const anyActive = (['3d', '7d', '30d'] as VipPlanId[]).some((id) =>
    isDiscountActiveForPlan(discount, id, now)
  );
  const priceLine = (id: VipPlanId, code: VipCurrencyCode) => {
    const p = computeDiscountedPlanPrice(id, code, rates, discount, now);
    if (p.discounted) {
      return `~~${formatVipAmount(code, p.originalPrice)}~~ **${formatVipAmount(code, p.finalPrice)}**`;
    }
    return `**${formatVipAmount(code, p.finalPrice)}**`;
  };
  const optionPrice = (id: VipPlanId, code: VipCurrencyCode) => {
    const p = computeDiscountedPlanPrice(id, code, rates, discount, now);
    return formatVipAmount(code, p.finalPrice);
  };

  const descLines = [
    'Upgrade to a **Premium Key** for instant access with no LootLabs or link gates.',
    'All payments are processed securely through **SociaBuzz Tribe** with automatic key delivery.',
  ];
  if (anyActive && discount) {
    const expText = discount.expiresAt
      ? ` (ends <t:${Math.floor(discount.expiresAt / 1000)}:R>)`
      : '';
    descLines.push(
      '',
      `**Active Discount — ${discount.label} (${discount.percent}% OFF)**${expText}`
    );
  }
  descLines.push(
    '',
    '**Premium Benefits:**',
    '- Instant access with no link or key-system steps',
    '- Full duration locked to 1 device (HWID)',
    '- Automatic **Premium User** role in this server',
    '- Self-service HWID reset and priority support via ticket',
    '',
    '**How to Buy:**',
    'Select your region and currency from the menu below to view local pricing, pick a plan, and receive your checkout instructions privately.'
  );

  const planField = (id: VipPlanId, titleSuffix: string, hoursLabel: string) => {
    const pIdr = computeDiscountedPlanPrice(id, 'IDR', rates, discount, now);
    const badge = pIdr.discounted ? ` (-${pIdr.discountPercent}%)` : '';
    const extra =
      id === '3d'
        ? `${formatVipAmount('IDR', Math.round(pIdr.finalPrice / 3))}/day`
        : id === '7d'
          ? 'Save 14%/day (IDR) or 36%/day (USD)'
          : 'Save 50%/day (IDR) or 70%/day (USD)';
    return {
      name: `${VIP_PLANS[id].label}${titleSuffix}${badge}`,
      value: `${priceLine(id, 'IDR')} / ${priceLine(id, 'USD')}\n${hoursLabel}\n${extra}`,
      inline: true,
    };
  };

  return {
    embeds: [
      {
        color: anyActive ? 0x22c55e : 0x8b5cf6,
        title: 'HexaHub — Premium Key Store',
        description: descLines.join('\n'),
        fields: [
          planField('3d', '', '72 hours (3 days)'),
          planField('7d', '', '168 hours (7 days)'),
          planField('30d', ' — Best Value', '720 hours (30 days)'),
          {
            name: 'Payment Method & Supported Currencies',
            value: [
              '- **Payment Method:** SociaBuzz only (for now)',
              '- **Supported Currencies:** IDR, USD, MYR, SGD, PHP, THB, EUR, GBP (non-IDR follows live USD rates)',
            ].join('\n'),
            inline: false,
          },
        ],
        footer: { text: 'HexaHub • Multi-Currency SociaBuzz Checkout' },
        timestamp: new Date().toISOString(),
      },
    ],
    components: [
      {
        type: 1,
        components: [
          {
            type: 3,
            custom_id: 'vip_region_select',
            placeholder: 'Select your region and currency...',
            options: VIP_CURRENCIES.map((c) => ({
              label: c.label,
              value: c.code,
              description: `3d ${optionPrice('3d', c.code)} | 7d ${optionPrice('7d', c.code)} | 30d ${optionPrice('30d', c.code)}`.slice(
                0,
                100
              ),
            })),
          },
        ],
      },
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 3,
            custom_id: 'vip_buy_now',
            label: 'Buy Now',
          },
        ],
      },
    ],
  };
}

export function buildPremiumPanelDiscordPayload(): Record<string, unknown> {
  return {
    embeds: [
      {
        color: 0x8b5cf6,
        title: 'HexaHub — Premium User Panel',
        description: [
          'Welcome to the **Premium User** self-service panel.',
          'Use the controls below to manage and sync your **Premium Key** (`PREM-...`) directly in Discord.',
          '',
          '**Available Actions:**',
          '- **Redeem / Sync Key:** Link your Premium Key to your Discord account so the website dashboard syncs automatically',
          '- **Reset HWID:** Unbind your device once every **24 hours (1 day)** per Discord account and per key (unbound keys do not use cooldown)',
          '- **Check Reset Cooldown:** See when your next HWID reset is available',
        ].join('\n'),
        footer: { text: 'HexaHub • Premium User Panel' },
        timestamp: new Date().toISOString(),
      },
    ],
    components: [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 3,
            custom_id: 'premium_link_key_open',
            label: 'Redeem / Sync Key',
          },
          {
            type: 2,
            style: 1,
            custom_id: 'premium_reset_hwid_open',
            label: 'Reset HWID',
          },
          {
            type: 2,
            style: 2,
            custom_id: 'premium_reset_hwid_status',
            label: 'Check Reset Cooldown',
          },
        ],
      },
    ],
  };
}

export function buildRedeemKeyPanelDiscordPayload(): Record<string, unknown> {
  return {
    embeds: [
      {
        color: 0x22c55e,
        title: 'HexaHub — Redeem & Sync Premium Key',
        description: [
          'Already have a **Premium Key** (`PREM-...`)? Click **Redeem / Sync Key** below to link it permanently to your Discord account.',
          '',
          '**What Happens When You Redeem:**',
          '- Links your Premium Key to your Discord ID so it **automatically syncs on the Website Dashboard** when you sign in with Discord',
          '- Automatically grants the **Premium User** role in this server',
          '- Unlocks private **PREMIUM** channels (`#premium-panel`, `#mutation-hunter`, `#premium-chat`)',
        ].join('\n'),
        footer: { text: 'HexaHub • Key Sync & Redemption' },
        timestamp: new Date().toISOString(),
      },
    ],
    components: [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 3,
            custom_id: 'premium_link_key_open',
            label: 'Redeem / Sync Key',
          },
          {
            type: 2,
            style: 2,
            custom_id: 'premium_linked_keys_status',
            label: 'My Linked Keys',
          },
        ],
      },
    ],
  };
}

function formatBulletLines(raw: string): string {
  const lines = String(raw || '')
    .replace(/\\n/g, '\n')
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^[-*•]+\s*/, '').trim())
    .filter(Boolean)
    .map((l) => `- ${l}`);
  if (lines.length === 0) return '';
  const out: string[] = [];
  let len = 0;
  for (const line of lines) {
    const next = len + (out.length > 0 ? 1 : 0) + line.length;
    if (next > 1000) {
      out.push('- ...and more');
      break;
    }
    out.push(line);
    len = next;
  }
  return out.join('\n');
}

export function buildChangelogDiscordPayload(input: {
  title?: string;
  summary?: string;
  added?: string;
  improved?: string;
  fixed?: string;
  ping?: string;
}): Record<string, unknown> {
  const title =
    String(input.title || '').trim() || 'HexaHub V2 Update — Chop a Tree and Grow an Egg';
  const summary = String(input.summary || '').trim();
  const fields = [
    { name: 'Added', value: formatBulletLines(input.added || '') },
    { name: 'Improved', value: formatBulletLines(input.improved || '') },
    { name: 'Fixed', value: formatBulletLines(input.fixed || '') },
  ]
    .filter((f) => Boolean(f.value))
    .map((f) => ({ ...f, inline: false }));

  const pingObj = resolveDiscordPing(input.ping || 'updatePing');
  return {
    content: pingObj.content,
    allowed_mentions: pingObj.allowed_mentions,
    embeds: [
      {
        color: 0x8b5cf6,
        title: title.slice(0, 256),
        description: summary ? summary.slice(0, 4000) : undefined,
        fields,
        footer: { text: 'Posted by HexaHub Team • Hexablox Community' },
        timestamp: new Date().toISOString(),
      },
    ],
  };
}

export async function refreshLiveShopPanel(
  rates: Partial<Record<VipCurrencyCode, number>>,
  discount?: VipDiscountConfig | null
): Promise<{ mode: 'edited' | 'posted'; channelId: string; messageId: string }> {
  const channelId = HEXABLOX_DISCORD_DEFAULTS.channels.buyPremium;
  const knownMsgId = HEXABLOX_DISCORD_DEFAULTS.channels.buyPremiumMsg;
  const payload = buildVipShopDiscordPayload(rates, discount);

  // Try editing the known message first
  try {
    const edited = await editDiscordMessage(channelId, knownMsgId, payload);
    return { mode: 'edited', channelId, messageId: edited.id };
  } catch {
    // Fall back to searching the latest shop panel message in #buy-premium
  }

  try {
    const msgs = await discordFetch<
      Array<{ id: string; author?: { bot?: boolean }; embeds?: Array<{ title?: string }> }>
    >(`/channels/${encodeURIComponent(channelId)}/messages?limit=15`);
    const found = msgs.find(
      (m) => m.author?.bot && m.embeds?.some((e) => (e.title || '').includes('Premium Key Store'))
    );
    if (found) {
      const edited = await editDiscordMessage(channelId, found.id, payload);
      return { mode: 'edited', channelId, messageId: edited.id };
    }
  } catch {
    // Fall back to posting a new panel
  }

  const posted = await postDiscordMessage(channelId, payload);
  return { mode: 'posted', channelId, messageId: posted.id };
}

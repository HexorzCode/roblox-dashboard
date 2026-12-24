'use client';

import { useCallback, useEffect, useState } from 'react';

interface DiscordChannelItem {
  id: string;
  name: string;
  type: number;
}

interface DiscordRoleItem {
  id: string;
  name: string;
}

interface DiscordOverviewResp {
  ok?: boolean;
  configured?: boolean;
  guildId?: string;
  botUser?: { id: string; username: string };
  channels?: DiscordChannelItem[];
  roles?: DiscordRoleItem[];
  defaults?: {
    channels: Record<string, string>;
    roles: Record<string, string>;
  };
  error?: string;
}

export default function AdminDiscordTab({
  onNotice,
}: {
  onNotice: (msg: string, kind: 'ok' | 'err') => void;
}) {
  const [overview, setOverview] = useState<DiscordOverviewResp | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  // Announcement form
  const [annChannel, setAnnChannel] = useState('1584420516117348518');
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annPing, setAnnPing] = useState('announcePing');
  const [annColor, setAnnColor] = useState('#8b5cf6');

  // Changelog form
  const [clChannel, setClChannel] = useState('1584558713895788584');
  const [clTitle, setClTitle] = useState('HexaHub V2 Update — Chop a Tree and Grow an Egg');
  const [clSummary, setClSummary] = useState('');
  const [clAdded, setClAdded] = useState('');
  const [clImproved, setClImproved] = useState('');
  const [clFixed, setClFixed] = useState('');
  const [clPing, setClPing] = useState('updatePing');

  // Role manager
  const [roleUserId, setRoleUserId] = useState('');
  const [roleId, setRoleId] = useState('1585694110394753257');

  // Quick message
  const [msgChannel, setMsgChannel] = useState('1584558715921502350');
  const [msgTitle, setMsgTitle] = useState('');
  const [msgBody, setMsgBody] = useState('');
  const [msgEmbed, setMsgEmbed] = useState(true);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/discord', { cache: 'no-store' });
      const data = (await res.json()) as DiscordOverviewResp;
      setOverview(data);
      if (data.defaults?.channels) {
        setAnnChannel(data.defaults.channels.announcements || annChannel);
        setClChannel(data.defaults.channels.changelogs || clChannel);
        setMsgChannel(data.defaults.channels.publicChat || msgChannel);
      }
      if (data.defaults?.roles?.premiumUser) {
        setRoleId(data.defaults.roles.premiumUser);
      }
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Failed to load Discord info.', 'err');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onNotice]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  async function callDiscord(label: string, payload: Record<string, unknown>, onOk?: () => void) {
    setBusy(label);
    try {
      const res = await fetch('/api/admin/discord', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        messageId?: string;
        mode?: string;
      };
      if (!res.ok || !data.ok) {
        onNotice(data.error || `${label} failed.`, 'err');
        return;
      }
      onNotice(
        data.mode
          ? `${label} succeeded (${data.mode} message ${data.messageId}).`
          : data.messageId
            ? `${label} succeeded (message ${data.messageId}).`
            : `${label} succeeded.`,
        'ok'
      );
      if (onOk) onOk();
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Network error.', 'err');
    } finally {
      setBusy(null);
    }
  }

  if (loading) {
    return <div className="kx-card">Connecting to Discord API...</div>;
  }

  const configured = Boolean(overview?.configured);
  const channels = overview?.channels || [];
  const roles = overview?.roles || [];

  return (
    <section className="kx-stack">
      <div className="kx-card">
        <div className="kx-panel-head">
          <div>
            <h2 className="kx-section-title" style={{ marginBottom: 4 }}>
              Discord Bot Control (REST v10)
            </h2>
            <p className="kx-subtitle">
              {configured && overview?.botUser
                ? `Connected as ${overview.botUser.username} • ${channels.length} channels • ${roles.length} roles`
                : 'Add DISCORD_BOT_TOKEN in Vercel Environment Variables to control HEXABOT from this dashboard.'}
            </p>
          </div>
          <div className="kx-row-actions">
            <span className={configured && !overview?.error ? 'kx-pill-ok' : 'kx-pill-warn'}>
              {configured && !overview?.error ? 'Connected' : 'Setup Needed'}
            </span>
            <button
              type="button"
              className="kx-btn kx-btn-secondary"
              onClick={() => void loadOverview()}
            >
              Refresh
            </button>
          </div>
        </div>
        {overview?.error && (
          <div className="kx-alert kx-alert-error" style={{ marginTop: 12 }}>
            {overview.error}
          </div>
        )}
      </div>

      {/* Panel Sync & Role Manager */}
      <div className="kx-grid-2">
        <div className="kx-card">
          <h2 className="kx-section-title">Panel Controls</h2>
          <p className="kx-subtitle" style={{ marginBottom: 14 }}>
            Sync live USD exchange rates and active Premium discounts directly to Discord panels.
          </p>
          <div className="kx-stack" style={{ gap: 10 }}>
            <button
              type="button"
              className="kx-btn kx-btn-primary"
              disabled={!configured || busy !== null}
              onClick={() =>
                void callDiscord('Refresh #buy-premium Panel', { action: 'refresh-shop' })
              }
            >
              {busy === 'Refresh #buy-premium Panel'
                ? 'Updating...'
                : 'Update #buy-premium Panel (Rates + Discount)'}
            </button>
            <button
              type="button"
              className="kx-btn kx-btn-secondary"
              disabled={!configured || busy !== null}
              onClick={() =>
                void callDiscord('Post Premium Shop Panel', {
                  action: 'send-panel',
                  panelType: 'vip-shop',
                  channelId: overview?.defaults?.channels?.buyPremium,
                })
              }
            >
              Post New #buy-premium Panel
            </button>
            <button
              type="button"
              className="kx-btn kx-btn-secondary"
              disabled={!configured || busy !== null}
              onClick={() =>
                void callDiscord('Post Premium HWID Panel', {
                  action: 'send-panel',
                  panelType: 'premium-panel',
                  channelId: overview?.defaults?.channels?.premiumPanel,
                })
              }
            >
              Post New #premium-panel (Redeem + HWID)
            </button>
            <button
              type="button"
              className="kx-btn kx-btn-secondary"
              disabled={!configured || busy !== null}
              onClick={() =>
                void callDiscord('Post Redeem Key Panel', {
                  action: 'send-panel',
                  panelType: 'redeem-key',
                  channelId: '1584558709764530220',
                })
              }
            >
              Post Redeem / Sync Key Panel (#get-script)
            </button>
          </div>
        </div>

        <div className="kx-card">
          <h2 className="kx-section-title">Role Manager</h2>
          <div className="kx-form-grid" style={{ gridTemplateColumns: '1fr' }}>
            <label className="kx-field">
              <span>Discord User ID</span>
              <input
                type="text"
                className="kx-input mono"
                placeholder="e.g. 911950875130486784"
                value={roleUserId}
                onChange={(e) => setRoleUserId(e.target.value)}
              />
            </label>
            <label className="kx-field">
              <span>Role</span>
              <select
                className="kx-input"
                value={roleId}
                onChange={(e) => setRoleId(e.target.value)}
              >
                {roles.length > 0 ? (
                  roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))
                ) : (
                  <>
                    <option value="1584420559658426491">Admin</option>
                    <option value="1584420562480930846">Moderator</option>
                    <option value="1585694110394753257">Premium User</option>
                    <option value="1584420639589269689">Member</option>
                    <option value="1584558683998789723">Announcement Ping</option>
                    <option value="1584558685869441044">Script Update Ping</option>
                    <option value="1584558688033710171">Giveaway Ping</option>
                  </>
                )}
              </select>
            </label>
          </div>
          <div className="kx-row-actions" style={{ marginTop: 14 }}>
            <button
              type="button"
              className="kx-btn kx-btn-primary"
              disabled={!configured || busy !== null}
              onClick={() =>
                void callDiscord('Grant Role', {
                  action: 'role',
                  discordUserId: roleUserId,
                  roleId,
                  roleAction: 'add',
                })
              }
            >
              Grant Role
            </button>
            <button
              type="button"
              className="kx-btn kx-btn-danger"
              disabled={!configured || busy !== null}
              onClick={() =>
                void callDiscord('Remove Role', {
                  action: 'role',
                  discordUserId: roleUserId,
                  roleId,
                  roleAction: 'remove',
                })
              }
            >
              Remove Role
            </button>
          </div>
        </div>
      </div>

      {/* Announcement & Changelog Publishers */}
      <div className="kx-grid-2">
        <div className="kx-card">
          <h2 className="kx-section-title">Publish Announcement</h2>
          <div className="kx-form-grid">
            <label className="kx-field">
              <span>Channel</span>
              <select
                className="kx-input"
                value={annChannel}
                onChange={(e) => setAnnChannel(e.target.value)}
              >
                {channels.length > 0 ? (
                  channels.map((c) => (
                    <option key={c.id} value={c.id}>
                      #{c.name}
                    </option>
                  ))
                ) : (
                  <option value="1584420516117348518">#announcements</option>
                )}
              </select>
            </label>
            <label className="kx-field">
              <span>Ping</span>
              <select
                className="kx-input"
                value={annPing}
                onChange={(e) => setAnnPing(e.target.value)}
              >
                <option value="announcePing">Announcement Ping</option>
                <option value="updatePing">Script Update Ping</option>
                <option value="everyone">@everyone</option>
                <option value="none">No Ping</option>
              </select>
            </label>
          </div>
          <div className="kx-form-grid" style={{ marginTop: 10 }}>
            <label className="kx-field">
              <span>Title</span>
              <input
                type="text"
                className="kx-input"
                value={annTitle}
                onChange={(e) => setAnnTitle(e.target.value)}
                placeholder="e.g. Weekend Premium Discount"
              />
            </label>
            <label className="kx-field">
              <span>Embed Color</span>
              <input
                type="color"
                className="kx-input"
                style={{ padding: 4, height: 38 }}
                value={annColor}
                onChange={(e) => setAnnColor(e.target.value)}
              />
            </label>
          </div>
          <label className="kx-field" style={{ marginTop: 10 }}>
            <span>Message Body</span>
            <textarea
              className="kx-input"
              rows={5}
              value={annBody}
              onChange={(e) => setAnnBody(e.target.value)}
              placeholder="Write your announcement in English (no emojis recommended)..."
            />
          </label>
          <button
            type="button"
            className="kx-btn kx-btn-primary"
            style={{ marginTop: 12 }}
            disabled={!configured || busy !== null}
            onClick={() =>
              void callDiscord(
                'Publish Announcement',
                {
                  action: 'announce',
                  channelId: annChannel,
                  title: annTitle,
                  message: annBody,
                  color: annColor,
                  ping: annPing,
                },
                () => {
                  setAnnTitle('');
                  setAnnBody('');
                }
              )
            }
          >
            {busy === 'Publish Announcement' ? 'Posting...' : 'Post Announcement'}
          </button>
        </div>

        <div className="kx-card">
          <h2 className="kx-section-title">Publish Changelog</h2>
          <div className="kx-form-grid">
            <label className="kx-field">
              <span>Channel</span>
              <select
                className="kx-input"
                value={clChannel}
                onChange={(e) => setClChannel(e.target.value)}
              >
                {channels.length > 0 ? (
                  channels.map((c) => (
                    <option key={c.id} value={c.id}>
                      #{c.name}
                    </option>
                  ))
                ) : (
                  <option value="1584558713895788584">#changelogs</option>
                )}
              </select>
            </label>
            <label className="kx-field">
              <span>Ping</span>
              <select
                className="kx-input"
                value={clPing}
                onChange={(e) => setClPing(e.target.value)}
              >
                <option value="updatePing">Script Update Ping</option>
                <option value="announcePing">Announcement Ping</option>
                <option value="everyone">@everyone</option>
                <option value="none">No Ping</option>
              </select>
            </label>
          </div>
          <label className="kx-field" style={{ marginTop: 10 }}>
            <span>Title</span>
            <input
              type="text"
              className="kx-input"
              value={clTitle}
              onChange={(e) => setClTitle(e.target.value)}
            />
          </label>
          <label className="kx-field" style={{ marginTop: 10 }}>
            <span>Summary</span>
            <input
              type="text"
              className="kx-input"
              value={clSummary}
              onChange={(e) => setClSummary(e.target.value)}
              placeholder="Short one-line overview of the update"
            />
          </label>
          <div className="kx-form-grid" style={{ marginTop: 10 }}>
            <label className="kx-field">
              <span>Added (1 per line)</span>
              <textarea
                className="kx-input"
                rows={3}
                value={clAdded}
                onChange={(e) => setClAdded(e.target.value)}
              />
            </label>
            <label className="kx-field">
              <span>Improved (1 per line)</span>
              <textarea
                className="kx-input"
                rows={3}
                value={clImproved}
                onChange={(e) => setClImproved(e.target.value)}
              />
            </label>
          </div>
          <label className="kx-field" style={{ marginTop: 10 }}>
            <span>Fixed (1 per line)</span>
            <textarea
              className="kx-input"
              rows={2}
              value={clFixed}
              onChange={(e) => setClFixed(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="kx-btn kx-btn-primary"
            style={{ marginTop: 12 }}
            disabled={!configured || busy !== null}
            onClick={() =>
              void callDiscord(
                'Publish Changelog',
                {
                  action: 'changelog',
                  channelId: clChannel,
                  title: clTitle,
                  summary: clSummary,
                  added: clAdded,
                  improved: clImproved,
                  fixed: clFixed,
                  ping: clPing,
                },
                () => {
                  setClSummary('');
                  setClAdded('');
                  setClImproved('');
                  setClFixed('');
                }
              )
            }
          >
            {busy === 'Publish Changelog' ? 'Posting...' : 'Post Changelog'}
          </button>
        </div>
      </div>

      {/* Quick Message */}
      <div className="kx-card">
        <h2 className="kx-section-title">Quick Channel Message</h2>
        <div className="kx-form-grid">
          <label className="kx-field">
            <span>Target Channel</span>
            <select
              className="kx-input"
              value={msgChannel}
              onChange={(e) => setMsgChannel(e.target.value)}
            >
              {channels.length > 0 ? (
                channels.map((c) => (
                  <option key={c.id} value={c.id}>
                    #{c.name}
                  </option>
                ))
              ) : (
                <option value="1584558715921502350">#public-chat</option>
              )}
            </select>
          </label>
          <label className="kx-field">
            <span>Embed Title (optional)</span>
            <input
              type="text"
              className="kx-input"
              value={msgTitle}
              onChange={(e) => setMsgTitle(e.target.value)}
              placeholder="Optional title"
            />
          </label>
        </div>
        <label className="kx-field" style={{ marginTop: 10 }}>
          <span>Message</span>
          <textarea
            className="kx-input"
            rows={3}
            value={msgBody}
            onChange={(e) => setMsgBody(e.target.value)}
            placeholder="Write message to send as HEXABOT..."
          />
        </label>
        <div className="kx-row-actions" style={{ marginTop: 10 }}>
          <label className="kx-check" style={{ margin: 0 }}>
            <input
              type="checkbox"
              checked={msgEmbed}
              onChange={(e) => setMsgEmbed(e.target.checked)}
            />
            <span>Send as Embed</span>
          </label>
          <button
            type="button"
            className="kx-btn kx-btn-primary"
            disabled={!configured || busy !== null}
            onClick={() =>
              void callDiscord(
                'Send Message',
                {
                  action: 'message',
                  channelId: msgChannel,
                  title: msgTitle,
                  message: msgBody,
                  useEmbed: msgEmbed,
                },
                () => {
                  setMsgTitle('');
                  setMsgBody('');
                }
              )
            }
          >
            Send Message
          </button>
        </div>
      </div>
    </section>
  );
}

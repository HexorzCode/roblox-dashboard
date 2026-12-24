'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { KeyConfigStatus, KeyStats, PublicKeyView } from '@/lib/key-types';
import AdminDiscountTab from './AdminDiscountTab';
import AdminOrdersTab from './AdminOrdersTab';
import AdminDiscordTab from './AdminDiscordTab';

type FilterTab = 'all' | 'vip' | 'free' | 'expired' | 'revoked';
type AdminSection = 'keys' | 'discounts' | 'orders' | 'discord';

function fmtDate(ms: number | null): string {
  if (!ms) return '—';
  return new Date(ms).toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function fmtPlayed(ms: number): string {
  const totalMin = Math.max(0, Math.floor((ms || 0) / 60000));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `played ${h}h ${m}m`;
}

function fmtShortHwid(hwid: string | null | undefined, prefix?: string | null): string {
  if (hwid) {
    return hwid.length > 18 ? `${hwid.slice(0, 8)}...${hwid.slice(-6)}` : hwid;
  }
  if (prefix) return `#${prefix}`;
  return '—';
}

export default function KeyAdminClient() {
  const [authChecked, setAuthChecked] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [configured, setConfigured] = useState(true);
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  const [keys, setKeys] = useState<PublicKeyView[]>([]);
  const [stats, setStats] = useState<KeyStats | null>(null);
  const [config, setConfig] = useState<KeyConfigStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<{ msg: string; kind: 'ok' | 'err' } | null>(null);

  const [section, setSection] = useState<AdminSection>('keys');
  const [filter, setFilter] = useState<FilterTab>('all');
  const [search, setSearch] = useState('');

  const handleNotice = useCallback((msg: string, kind: 'ok' | 'err') => {
    setNotice({ msg, kind });
  }, []);

  // Generator form
  const [genKind, setGenKind] = useState<'vip' | 'free'>('vip');
  const [genDuration, setGenDuration] = useState<'0' | '12' | '24' | '168' | '720'>('0');
  const [genNote, setGenNote] = useState('');
  const [genCount, setGenCount] = useState('1');
  const [genBindHwid, setGenBindHwid] = useState(true);
  const [creating, setCreating] = useState(false);
  const [lastCreated, setLastCreated] = useState<string[]>([]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/key/admin/keys', { cache: 'no-store' });
      if (res.status === 401) {
        setAuthenticated(false);
        return;
      }
      const data = (await res.json()) as {
        keys?: PublicKeyView[];
        stats?: KeyStats;
        config?: KeyConfigStatus;
        error?: string;
      };
      if (!res.ok) {
        setNotice({ msg: data.error || 'Gagal memuat data key.', kind: 'err' });
        return;
      }
      setKeys(data.keys || []);
      setStats(data.stats || null);
      setConfig(data.config || null);
    } catch (err) {
      setNotice({
        msg: err instanceof Error ? err.message : 'Network error.',
        kind: 'err',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch('/api/key/admin/login', { cache: 'no-store' });
        const data = (await res.json()) as {
          authenticated?: boolean;
          configured?: boolean;
        };
        setConfigured(data.configured !== false);
        const authed = Boolean(data.authenticated);
        setAuthenticated(authed);
        if (authed) {
          await loadData();
        }
      } finally {
        setAuthChecked(true);
      }
    })();
  }, [loadData]);

  useEffect(() => {
    if (!authenticated) return;
    const id = window.setInterval(() => {
      if (!document.hidden) {
        void loadData();
      }
    }, 20000);
    return () => window.clearInterval(id);
  }, [authenticated, loadData]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoggingIn(true);
    setAuthError(null);
    try {
      const res = await fetch('/api/key/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setAuthError(data.error || 'Login gagal.');
        return;
      }
      setPassword('');
      setAuthenticated(true);
      await loadData();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Network error.');
    } finally {
      setLoggingIn(false);
    }
  }

  async function handleLogout() {
    await fetch('/api/key/admin/login', { method: 'DELETE' });
    setAuthenticated(false);
    setKeys([]);
    setStats(null);
  }

  async function handleCreateKeys(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    setNotice(null);
    try {
      const ttlNum = Number(genDuration);
      const countNum = Math.min(25, Math.max(1, Number(genCount) || 1));
      const res = await fetch('/api/key/admin/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: genKind,
          ttlHours: ttlNum === 0 ? null : ttlNum,
          note: genNote,
          bindHwid: genBindHwid,
          count: countNum,
        }),
      });
      const data = (await res.json()) as {
        created?: PublicKeyView[];
        error?: string;
      };
      if (!res.ok) {
        setNotice({ msg: data.error || 'Gagal membuat key.', kind: 'err' });
        return;
      }
      const createdList = (data.created || []).map((k) => k.key);
      setLastCreated(createdList);
      setGenNote('');
      setNotice({ msg: `Berhasil membuat ${createdList.length} key.`, kind: 'ok' });
      await loadData();
    } catch (err) {
      setNotice({
        msg: err instanceof Error ? err.message : 'Network error.',
        kind: 'err',
      });
    } finally {
      setCreating(false);
    }
  }

  async function handleAction(
    key: string,
    action: 'revoke' | 'restore' | 'reset-hwid' | 'toggle-hwid' | 'extend'
  ) {
    setNotice(null);
    try {
      const res = await fetch(`/api/key/admin/keys/${encodeURIComponent(key)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, hours: action === 'extend' ? 12 : undefined }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setNotice({ msg: data.error || 'Aksi gagal.', kind: 'err' });
        return;
      }
      setNotice({ msg: `Key ${key}: ${action} berhasil.`, kind: 'ok' });
      await loadData();
    } catch (err) {
      setNotice({
        msg: err instanceof Error ? err.message : 'Network error.',
        kind: 'err',
      });
    }
  }

  async function handleDelete(key: string) {
    setNotice(null);
    try {
      const res = await fetch(`/api/key/admin/keys/${encodeURIComponent(key)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setNotice({ msg: data.error || 'Gagal menghapus key.', kind: 'err' });
        return;
      }
      setNotice({ msg: `Key ${key} dihapus.`, kind: 'ok' });
      await loadData();
    } catch (err) {
      setNotice({
        msg: err instanceof Error ? err.message : 'Network error.',
        kind: 'err',
      });
    }
  }

  async function copyText(text: string, label = 'Disalin!') {
    try {
      await navigator.clipboard.writeText(text);
      setNotice({ msg: label, kind: 'ok' });
    } catch {
      setNotice({ msg: 'Gagal menyalin ke clipboard.', kind: 'err' });
    }
  }

  const filteredKeys = useMemo(() => {
    const q = search.trim().toLowerCase();
    return keys.filter((k) => {
      if (filter === 'vip' && (k.kind !== 'vip' || k.revoked || k.expired)) return false;
      if (filter === 'free' && (k.kind !== 'free' || k.revoked || k.expired)) return false;
      if (filter === 'expired' && !k.expired) return false;
      if (filter === 'revoked' && !k.revoked) return false;
      if (!q) return true;
      return (
        k.key.toLowerCase().includes(q) ||
        k.note.toLowerCase().includes(q) ||
        (k.lastUsername || '').toLowerCase().includes(q) ||
        (k.deviceCode || '').toLowerCase().includes(q) ||
        (k.hwidDisplay || '').toLowerCase().includes(q) ||
        (k.hwidHashPrefix || '').toLowerCase().includes(q) ||
        (k.lastMismatch?.username || '').toLowerCase().includes(q) ||
        (k.lastMismatch?.hwidDisplay || '').toLowerCase().includes(q) ||
        (k.users || []).some(
          (u) =>
            u.username.toLowerCase().includes(q) ||
            (u.hwidDisplay || '').toLowerCase().includes(q)
        )
      );
    });
  }, [keys, filter, search]);

  if (!authChecked) {
    return (
      <main className="kx-shell">
        <div className="kx-card kx-center-card">Checking session...</div>
      </main>
    );
  }

  if (!authenticated) {
    return (
      <main className="kx-shell">
        <form className="kx-card kx-center-card" onSubmit={handleLogin}>
          <div className="kx-badge-row">
            <div className="kx-logo">H2</div>
            <div>
              <h1 className="kx-title">Key System Admin</h1>
              <p className="kx-subtitle">HexaHub V2 License Management</p>
            </div>
          </div>

          {!configured && (
            <div className="kx-alert kx-alert-error">
              Set <code>KEY_ADMIN_PASSWORD</code> di environment variables Vercel terlebih dahulu.
            </div>
          )}

          {authError && <div className="kx-alert kx-alert-error">{authError}</div>}

          <label className="kx-field">
            <span>Admin Password</span>
            <input
              type="password"
              className="kx-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Masukkan KEY_ADMIN_PASSWORD"
              required
              autoFocus
            />
          </label>

          <button
            type="submit"
            className="kx-btn kx-btn-primary kx-btn-block"
            disabled={loggingIn || !configured}
          >
            {loggingIn ? 'Signing in...' : 'Sign In'}
          </button>
        </form>
      </main>
    );
  }

  const postbackTemplate = config
    ? `${config.publicSiteUrl}/api/key/postback?secret=<LOOTLABS_POSTBACK_SECRET>`
    : '';
  const getKeyUrl = config ? `${config.publicSiteUrl}/key` : '';
  const verifyUrl = config ? `${config.publicSiteUrl}/api/key/verify` : '';

  return (
    <main className="kx-admin-shell">
      <header className="kx-admin-header">
        <div className="kx-badge-row">
          <div className="kx-logo">H2</div>
          <div>
            <h1 className="kx-title">HexaHub V2 Key Admin</h1>
            <p className="kx-subtitle">
              Storage:{' '}
              <strong>
                {config?.storageMode === 'postgres'
                  ? 'Neon Postgres'
                  : config?.storageMode === 'redis'
                    ? 'Upstash Redis'
                    : 'Local JSON'}
              </strong>
              {' • '}Default TTL: <strong>{config?.defaultTtlHours ?? 12}h</strong>
            </p>
          </div>
        </div>
        <div className="kx-row-actions">
          <a className="kx-btn kx-btn-secondary" href="/admin">
            AFK Monitor
          </a>
          <button type="button" className="kx-btn kx-btn-secondary" onClick={loadData} disabled={loading}>
            {loading ? 'Loading...' : 'Refresh'}
          </button>
          <a className="kx-btn kx-btn-secondary" href="/key" target="_blank" rel="noreferrer">
            Open /key
          </a>
          <button type="button" className="kx-btn kx-btn-danger" onClick={handleLogout}>
            Logout
          </button>
        </div>
      </header>

      {notice && (
        <div className={`kx-alert ${notice.kind === 'ok' ? 'kx-alert-success' : 'kx-alert-error'}`}>
          {notice.msg}
        </div>
      )}

      <nav className="kx-nav-tabs" aria-label="Admin sections">
        {(
          [
            { id: 'keys', label: 'Keys & Generator' },
            { id: 'discounts', label: 'Premium Discounts' },
            { id: 'orders', label: 'VIP Orders' },
            { id: 'discord', label: 'Discord Bot' },
          ] as Array<{ id: AdminSection; label: string }>
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={`kx-nav-tab ${section === tab.id ? 'active' : ''}`}
            onClick={() => setSection(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {section === 'discounts' && <AdminDiscountTab onNotice={handleNotice} />}
      {section === 'orders' && <AdminOrdersTab onNotice={handleNotice} />}
      {section === 'discord' && <AdminDiscordTab onNotice={handleNotice} />}

      {section === 'keys' && (
        <>
      {/* Stats */}
      <section className="kx-stats-grid">
        <div className="kx-stat-card">
          <span>Active Free</span>
          <strong className="mono">{stats?.activeFreeKeys ?? 0}</strong>
        </div>
        <div className="kx-stat-card">
          <span>Active Premium</span>
          <strong className="mono kx-purple">{stats?.activeVipKeys ?? 0}</strong>
        </div>
        <div className="kx-stat-card">
          <span>Expired / Revoked</span>
          <strong className="mono">
            {stats?.expiredKeys ?? 0} / {stats?.revokedKeys ?? 0}
          </strong>
        </div>
        <div className="kx-stat-card">
          <span>Claims</span>
          <strong className="mono kx-green">{stats?.totalClaims ?? 0}</strong>
        </div>
        <div className="kx-stat-card">
          <span>Postbacks</span>
          <strong className="mono kx-amber">{stats?.totalPostbacks ?? 0}</strong>
        </div>
        <div className="kx-stat-card">
          <span>Verifications</span>
          <strong className="mono">{stats?.totalVerifications ?? 0}</strong>
        </div>
        <div className="kx-stat-card">
          <span>Active Users Now</span>
          <strong className="mono kx-green">{stats?.activeUsersNow ?? 0}</strong>
        </div>
      </section>

      {/* Two-column: Generator + Integration Info */}
      <section className="kx-grid-2">
        <form className="kx-card" onSubmit={handleCreateKeys}>
          <h2 className="kx-section-title">Generate Premium / Manual Key</h2>
          <div className="kx-form-grid">
            <label className="kx-field">
              <span>Type</span>
              <select
                className="kx-input"
                value={genKind}
                onChange={(e) => setGenKind(e.target.value as 'vip' | 'free')}
              >
                <option value="vip">Premium (PREM-XXXX-...)</option>
                <option value="free">Free (HX2-XXXX-...)</option>
              </select>
            </label>
            <label className="kx-field">
              <span>Duration</span>
              <select
                className="kx-input"
                value={genDuration}
                onChange={(e) => setGenDuration(e.target.value as '0' | '12' | '24' | '168' | '720')}
              >
                <option value="0">Permanent</option>
                <option value="12">12 Hours</option>
                <option value="24">1 Day (24h)</option>
                <option value="168">7 Days</option>
                <option value="720">30 Days</option>
              </select>
            </label>
            <label className="kx-field">
              <span>Count (1–25)</span>
              <input
                type="number"
                min={1}
                max={25}
                className="kx-input"
                value={genCount}
                onChange={(e) => setGenCount(e.target.value)}
              />
            </label>
            <label className="kx-field">
              <span>Note (buyer / label)</span>
              <input
                type="text"
                className="kx-input"
                value={genNote}
                onChange={(e) => setGenNote(e.target.value)}
                placeholder="e.g. Buyer @username"
              />
            </label>
          </div>
          <label className="kx-check">
            <input
              type="checkbox"
              checked={genBindHwid}
              onChange={(e) => setGenBindHwid(e.target.checked)}
            />
            <span>Bind to 1 device (HWID lock on first use)</span>
          </label>
          <button type="submit" className="kx-btn kx-btn-primary" disabled={creating}>
            {creating ? 'Generating...' : 'Generate Key(s)'}
          </button>

          {lastCreated.length > 0 && (
            <div className="kx-created-box">
              <div className="kx-created-head">
                <span>Generated ({lastCreated.length})</span>
                <button
                  type="button"
                  className="kx-btn-xs"
                  onClick={() => copyText(lastCreated.join('\n'), 'Semua key baru disalin!')}
                >
                  Copy All
                </button>
              </div>
              <pre className="mono">{lastCreated.join('\n')}</pre>
            </div>
          )}
        </form>

        <div className="kx-card">
          <h2 className="kx-section-title">LootLabs & Environment Status</h2>
          <div className="kx-env-list">
            <div className="kx-env-item">
              <span>Cloud Database</span>
              <span
                className={
                  config?.storageMode === 'postgres' || config?.storageMode === 'redis'
                    ? 'kx-pill-ok'
                    : 'kx-pill-warn'
                }
              >
                {config?.storageMode === 'postgres'
                  ? 'Neon Postgres'
                  : config?.storageMode === 'redis'
                    ? 'Upstash Redis'
                    : 'Local Fallback'}
              </span>
            </div>
            <div className="kx-env-item">
              <span>KEY_SESSION_SECRET</span>
              <span className={config?.sessionSecretSet ? 'kx-pill-ok' : 'kx-pill-warn'}>
                {config?.sessionSecretSet ? 'Set' : 'Using Fallback'}
              </span>
            </div>
            <div className="kx-env-item">
              <span>LOOTLABS_BASE_LINK</span>
              <span className={config?.lootlabsBaseLinkSet ? 'kx-pill-ok' : 'kx-pill-warn'}>
                {config?.lootlabsBaseLinkSet ? 'Set' : 'Missing'}
              </span>
            </div>
            <div className="kx-env-item">
              <span>LOOTLABS_API_TOKEN</span>
              <span className={config?.lootlabsApiTokenSet ? 'kx-pill-ok' : 'kx-pill-warn'}>
                {config?.lootlabsApiTokenSet ? 'Set (Anti-Bypass ON)' : 'Optional'}
              </span>
            </div>
            <div className="kx-env-item">
              <span>LOOTLABS_POSTBACK_SECRET</span>
              <span className={config?.lootlabsPostbackSecretSet ? 'kx-pill-ok' : 'kx-pill-warn'}>
                {config?.lootlabsPostbackSecretSet ? 'Set' : 'Not Set'}
              </span>
            </div>
            <div className="kx-env-item">
              <span>Require Postback</span>
              <span className={config?.lootlabsRequirePostback ? 'kx-pill-ok' : 'kx-pill-muted'}>
                {config?.lootlabsRequirePostback ? 'ON (Strict)' : 'OFF (url_encryptor + 10s)'}
              </span>
            </div>
            <div className="kx-env-item">
              <span>Last Postback Hit</span>
              <span className="mono" style={{ fontSize: 11, color: '#cbd5e1' }}>
                {config?.lastPostbackDebug || 'None received yet'}
              </span>
            </div>
          </div>

          <div className="kx-url-box">
            <label>Get Key URL</label>
            <div className="kx-url-row">
              <code className="mono">{getKeyUrl}</code>
              <button type="button" className="kx-btn-xs" onClick={() => copyText(getKeyUrl, 'URL /key disalin!')}>
                Copy
              </button>
            </div>
            <label>Verify API URL (Roblox Loader)</label>
            <div className="kx-url-row">
              <code className="mono">{verifyUrl}</code>
              <button type="button" className="kx-btn-xs" onClick={() => copyText(verifyUrl, 'Verify URL disalin!')}>
                Copy
              </button>
            </div>
            <label>LootLabs Postback URL</label>
            <div className="kx-url-row">
              <code className="mono">{postbackTemplate}</code>
              <button type="button" className="kx-btn-xs" onClick={() => copyText(postbackTemplate, 'Postback URL disalin!')}>
                Copy
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Keys Table */}
      <section className="kx-card">
        <div className="kx-table-toolbar">
          <div className="kx-filter-pills">
            {(['all', 'vip', 'free', 'expired', 'revoked'] as FilterTab[]).map((tab) => (
              <button
                key={tab}
                type="button"
                className={`kx-pill-tab ${filter === tab ? 'active' : ''}`}
                onClick={() => setFilter(tab)}
              >
                {tab === 'vip' ? 'PREMIUM' : tab.toUpperCase()}
              </button>
            ))}
          </div>
          <input
            type="search"
            className="kx-input kx-search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search key, username, note, or HWID..."
          />
        </div>

        <div className="kx-table-wrap">
          <table className="kx-table">
            <thead>
              <tr>
                <th>Key</th>
                <th>Type</th>
                <th>Status</th>
                <th>Expires</th>
                <th>HWID</th>
                <th>Played / Users</th>
                <th>Note</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredKeys.length === 0 ? (
                <tr>
                  <td colSpan={8} className="kx-empty">
                    No keys found.
                  </td>
                </tr>
              ) : (
                filteredKeys.map((item) => (
                  <tr key={item.key}>
                    <td className="mono">
                      <strong>{item.key}</strong>
                    </td>
                    <td>
                      <span className={item.kind === 'vip' ? 'kx-pill-vip' : 'kx-pill-free'}>
                        {item.kind === 'vip' ? 'PREMIUM' : item.kind.toUpperCase()}
                      </span>
                    </td>
                    <td>
                      {item.revoked ? (
                        <span className="kx-pill-err">Revoked</span>
                      ) : item.expired ? (
                        <span className="kx-pill-warn">Expired</span>
                      ) : (
                        <span className="kx-pill-ok">Active</span>
                      )}
                    </td>
                    <td>{item.expiresAt ? fmtDate(item.expiresAt) : 'Permanent'}</td>
                    <td>
                      <div className="kx-hwid-cell">
                        <div className="kx-hwid-top">
                          {!item.bindHwid ? (
                            <span className="kx-pill-muted">Unlocked</span>
                          ) : item.hwidBound ? (
                            <span className="kx-pill-ok">Bound</span>
                          ) : (
                            <span className="kx-pill-warn">Unbound</span>
                          )}
                          {item.hwidSource && (
                            <span className="kx-hwid-source mono">{item.hwidSource}</span>
                          )}
                          {item.hwidMismatchCount > 0 && (
                            <span
                              className="kx-pill-err"
                              title={
                                item.lastMismatch
                                  ? `Last mismatch: ${item.lastMismatch.username || 'unknown'} (${item.lastMismatch.hwidDisplay}) at ${fmtDate(item.lastMismatch.at)}`
                                  : `${item.hwidMismatchCount} HWID mismatch attempt(s)`
                              }
                            >
                              {item.hwidMismatchCount} mismatch
                            </span>
                          )}
                        </div>
                        {(item.hwidDisplay || item.deviceCode || item.hwidHashPrefix) && (
                          <div className="kx-hwid-val">
                            <code
                              className="mono"
                              title={
                                item.hwidDisplay
                                  ? `Device: ${item.deviceCode || '—'} • HWID: ${item.hwidDisplay}${item.hwidBoundAt ? ` • Bound: ${fmtDate(item.hwidBoundAt)}` : ''}`
                                  : `Legacy hash: #${item.hwidHashPrefix} (waiting for next client verify to backfill Device ID)`
                              }
                            >
                              {item.hwidDisplay
                                ? fmtShortHwid(item.hwidDisplay, item.hwidHashPrefix)
                                : item.deviceCode || `Legacy (${item.hwidHashPrefix?.slice(0, 6)})`}
                            </code>
                            {(item.hwidDisplay || item.deviceCode) && (
                              <button
                                type="button"
                                className="kx-btn-xs"
                                onClick={() =>
                                  copyText(item.hwidDisplay || item.deviceCode!, 'HWID disalin!')
                                }
                              >
                                Copy
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </td>
                    <td>
                      <div className="kx-users-cell">
                        <div className="kx-users-summary">
                          <span className="mono">{fmtPlayed(item.totalPlayedMs)}</span>
                          {item.activeUsersCount > 0 && (
                            <span className="kx-pill-ok">{item.activeUsersCount} online</span>
                          )}
                        </div>
                        {item.users && item.users.length > 0 && (
                          <div className="kx-users-list">
                            {item.users.map((u) => (
                              <span
                                key={u.username}
                                className={u.active ? 'kx-user-chip active' : 'kx-user-chip'}
                                title={`${u.username} • ${fmtPlayed(u.playedMs)} • ${u.useCount}x • HWID: ${u.hwidDisplay || u.hwidHashPrefix || '—'} • Last seen: ${fmtDate(u.lastSeenAt)}`}
                              >
                                <span className="kx-user-dot" />
                                {u.username}
                                <small>{fmtPlayed(u.playedMs)}</small>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </td>
                    <td>{item.note || '—'}</td>
                    <td>
                      <div className="kx-actions-cell">
                        <button
                          type="button"
                          className="kx-btn-xs"
                          onClick={() => copyText(item.key, `${item.key} disalin!`)}
                        >
                          Copy
                        </button>
                        {item.bindHwid && item.hwidBound && (
                          <button
                            type="button"
                            className="kx-btn-xs"
                            onClick={() => handleAction(item.key, 'reset-hwid')}
                          >
                            Reset HWID
                          </button>
                        )}
                        {item.expiresAt !== null && (
                          <button
                            type="button"
                            className="kx-btn-xs"
                            onClick={() => handleAction(item.key, 'extend')}
                          >
                            +12h
                          </button>
                        )}
                        <button
                          type="button"
                          className="kx-btn-xs"
                          onClick={() =>
                            handleAction(item.key, item.revoked ? 'restore' : 'revoke')
                          }
                        >
                          {item.revoked ? 'Restore' : 'Revoke'}
                        </button>
                        <button
                          type="button"
                          className="kx-btn-xs kx-btn-xs-danger"
                          onClick={() => handleDelete(item.key)}
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
        </>
      )}
    </main>
  );
}

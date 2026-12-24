'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { formatDuration, formatNumber } from '@/lib/format';
import {
  DUMMY_DEMO_VIP_KEY,
  type DummyDiscordPersona,
  type DummyPersonaId,
  type UserDashboardPayload,
} from '@/lib/user-dummy';

interface UserDashboardClientProps {
  initialDashboard: UserDashboardPayload | null;
  initialAvatarUrl?: string | null;
  oauthConfigured: boolean;
  allowDummyFallback: boolean;
  authErrorCode?: string | null;
  personas: DummyDiscordPersona[];
}

type BackpackTab = 'pets' | 'eggs' | 'fruits' | 'equipment';

const OAUTH_ERROR_LABELS: Record<string, string> = {
  oauth_not_configured: 'Discord OAuth2 belum dikonfigurasi di server (.env).',
  discord_denied: 'Otorisasi Discord dibatalkan oleh pengguna.',
  invalid_state: 'Sesi OAuth state tidak valid atau kedaluwarsa. Silakan coba login lagi.',
  token_exchange_failed: 'Gagal menukar token OAuth dengan Discord.',
  missing_access_token: 'Access token Discord tidak ditemukan.',
  profile_fetch_failed: 'Gagal mengambil profil akun Discord.',
  invalid_profile: 'Data profil Discord tidak valid.',
  oauth_network_error: 'Koneksi ke server Discord gagal. Coba beberapa saat lagi.',
};

function DiscordMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
    </svg>
  );
}

function formatRelativeSec(sec: number): string {
  if (sec < 60) return `${sec}d lalu`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m lalu`;
  return `${Math.floor(min / 60)}j ${min % 60}m lalu`;
}

export default function UserDashboardClient({
  initialDashboard,
  initialAvatarUrl = null,
  oauthConfigured,
  allowDummyFallback,
  authErrorCode = null,
  personas,
}: UserDashboardClientProps) {
  const [dashboard, setDashboard] = useState<UserDashboardPayload | null>(initialDashboard);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(initialAvatarUrl);
  const [selectedPersona, setSelectedPersona] = useState<DummyPersonaId>(
    personas[0]?.id || 'vip_active'
  );
  const [showDummyPicker, setShowDummyPicker] = useState(!oauthConfigured);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(
    authErrorCode ? OAUTH_ERROR_LABELS[authErrorCode] || 'Login Discord gagal.' : null
  );

  const [linkKeyInput, setLinkKeyInput] = useState('');
  const [linkLoading, setLinkLoading] = useState(false);
  const [linkNotice, setLinkNotice] = useState<{ msg: string; kind: 'ok' | 'err' } | null>(null);

  const [tick, setTick] = useState(initialDashboard?.tick || 0);
  const [refreshing, setRefreshing] = useState(false);
  const [showFullKey, setShowFullKey] = useState(false);

  const [onlyOnline, setOnlyOnline] = useState(true);
  const [selectedAccountId, setSelectedAccountId] = useState<string>('all');
  const [backpackTab, setBackpackTab] = useState<BackpackTab>('pets');
  const [backpackSearch, setBackpackSearch] = useState('');

  const fetchUserDashboard = useCallback(async (nextTick: number) => {
    setRefreshing(true);
    try {
      const res = await fetch(`/api/user/dashboard?tick=${encodeURIComponent(nextTick)}`, {
        cache: 'no-store',
      });
      if (res.status === 401) {
        setDashboard(null);
        return;
      }
      const data = (await res.json()) as UserDashboardPayload & { ok?: boolean };
      if (res.ok) {
        setDashboard(data);
        setTick(data.tick || nextTick);
      }
    } finally {
      setRefreshing(false);
    }
  }, []);

  // Auto-poll every 10 seconds when logged in with real Discord OAuth
  useEffect(() => {
    if (!dashboard || dashboard.isDummy || !dashboard.keyInfo.isPremium) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) {
        void fetchUserDashboard(0);
      }
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [dashboard, fetchUserDashboard]);

  async function handleAuthorizeMock(personaId: DummyPersonaId) {
    setAuthLoading(true);
    setAuthError(null);
    setLinkNotice(null);
    try {
      const res = await fetch('/api/user/auth/mock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ persona: personaId }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setAuthError(data.error || 'Gagal login dummy Discord.');
        return;
      }
      setAvatarUrl(null);
      setSelectedAccountId('all');
      setTick(0);
      await fetchUserDashboard(0);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Network error.');
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleLogout() {
    setAuthLoading(true);
    try {
      await fetch('/api/user/auth/mock', { method: 'DELETE' });
      setDashboard(null);
      setAvatarUrl(null);
      setLinkKeyInput('');
      setLinkNotice(null);
      setSelectedAccountId('all');
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleLinkVipKey(e: React.FormEvent) {
    e.preventDefault();
    setLinkLoading(true);
    setLinkNotice(null);
    try {
      const res = await fetch('/api/user/auth/link-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: linkKeyInput }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string; message?: string };
      if (!res.ok) {
        setLinkNotice({ msg: data.error || 'Gagal menautkan key.', kind: 'err' });
        return;
      }
      setLinkNotice({ msg: data.message || 'Key ditautkan!', kind: 'ok' });
      setLinkKeyInput('');
      await fetchUserDashboard(tick);
    } catch (err) {
      setLinkNotice({
        msg: err instanceof Error ? err.message : 'Gagal menghubungi server.',
        kind: 'err',
      });
    } finally {
      setLinkLoading(false);
    }
  }

  const visibleAccounts = useMemo(() => {
    if (!dashboard) return [];
    return dashboard.accounts.filter((acc) => (onlyOnline ? acc.online : true));
  }, [dashboard, onlyOnline]);

  const scopedAccounts = useMemo(() => {
    if (!dashboard) return [];
    if (selectedAccountId === 'all') return dashboard.accounts;
    return dashboard.accounts.filter((acc) => acc.id === selectedAccountId);
  }, [dashboard, selectedAccountId]);

  const backpackCounts = useMemo(() => {
    const sum = (cat: BackpackTab) =>
      scopedAccounts.reduce(
        (total, acc) => total + acc.backpack[cat].reduce((s, item) => s + item.count, 0),
        0
      );
    return {
      pets: sum('pets'),
      eggs: sum('eggs'),
      fruits: sum('fruits'),
      equipment: sum('equipment'),
    };
  }, [scopedAccounts]);

  const filteredLoot = useMemo(() => {
    if (!dashboard) return [];
    if (selectedAccountId === 'all') return dashboard.recentLoot;
    return dashboard.recentLoot.filter((item) => item.accountId === selectedAccountId);
  }, [dashboard, selectedAccountId]);

  // ---------------------------------------------------------------------------
  // 1) Belum Authorize Discord -> Layar Login Discord (Real OAuth2 / Dummy)
  // ---------------------------------------------------------------------------
  if (!dashboard) {
    return (
      <main className="kx-shell">
        <div className="ux-login-card">
          {!oauthConfigured && (
            <div className="ux-dummy-banner">
              <span className="ux-pill ux-pill-amber">MODE DUMMY AKTIF</span>
              <span>
                Isi <code>DISCORD_CLIENT_ID</code> &amp; <code>DISCORD_CLIENT_SECRET</code> di <code>.env</code> untuk mengaktifkan Discord OAuth2 asli.
              </span>
            </div>
          )}

          <div className="kx-badge-row" style={{ marginBottom: 14 }}>
            <div className="kx-logo">HX</div>
            <div>
              <h1 className="kx-title">HexaHub V2 — User Dashboard</h1>
              <p className="kx-subtitle">
                Masuk dengan Discord untuk membaca Premium Key secara otomatis dan memantau akun online + backpack kamu.
              </p>
            </div>
          </div>

          {authError && <div className="kx-alert kx-alert-error">{authError}</div>}

          {oauthConfigured && (
            <a href="/api/auth/discord" className="ux-discord-btn" style={{ textDecoration: 'none', marginBottom: allowDummyFallback ? 12 : 0 }}>
              <DiscordMark />
              <span>Authorize with Discord</span>
            </a>
          )}

          {allowDummyFallback && (
            <>
              {oauthConfigured && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ width: '100%', marginBottom: showDummyPicker ? 12 : 0 }}
                  onClick={() => setShowDummyPicker((v) => !v)}
                >
                  {showDummyPicker ? 'Sembunyikan Simulasi Dummy' : 'Atau Gunakan Simulasi Dummy (Dev)'}
                </button>
              )}

              {showDummyPicker && (
                <>
                  <div className="ux-persona-list" role="radiogroup" aria-label="Pilih akun dummy Discord">
                    {personas.map((p) => {
                      const active = selectedPersona === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setSelectedPersona(p.id)}
                          className={`ux-persona-item${active ? ' active' : ''}`}
                        >
                          <div className="ux-persona-top">
                            <div className="ux-avatar">{p.avatarInitials}</div>
                            <div className="ux-persona-meta">
                              <strong>{p.displayName}</strong>
                              <span className="mono">@{p.username} • ID {p.discordId}</span>
                            </div>
                            <span className="ux-pill ux-pill-purple">{p.badge}</span>
                          </div>
                          <p className="ux-persona-desc">{p.description}</p>
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    className="ux-discord-btn"
                    disabled={authLoading}
                    onClick={() => void handleAuthorizeMock(selectedPersona)}
                  >
                    <DiscordMark />
                    <span>{authLoading ? 'Menghubungkan...' : 'Authorize with Discord (Dummy)'}</span>
                  </button>
                </>
              )}
            </>
          )}

          <div className="ux-login-footer">
            <span>Butuh Free Key 12 jam?</span>
            <a href="/key">Buka Halaman Get Key →</a>
          </div>
        </div>
      </main>
    );
  }

  // ---------------------------------------------------------------------------
  // 2) Sudah Authorize Discord, tapi belum punya VIP/Premium Key
  // ---------------------------------------------------------------------------
  if (!dashboard.keyInfo.isPremium) {
    return (
      <main className="kx-shell">
        <div className="ux-gate-card">
          {dashboard.isDummy && (
            <div className="ux-dummy-banner">
              <span className="ux-pill ux-pill-amber">MODE DUMMY</span>
              <span>Simulasi pengecekan key otomatis setelah Authorize Discord</span>
            </div>
          )}

          <div className="ux-gate-header">
            <div className="ux-user-chip">
              {avatarUrl ? (
                <img src={avatarUrl} alt={dashboard.user.displayName} className="ux-avatar-img" />
              ) : (
                <div className="ux-avatar">{dashboard.user.avatarInitials}</div>
              )}
              <div>
                <strong>{dashboard.user.displayName}</strong>
                <div className="mono ux-muted-sm">
                  @{dashboard.user.username} • {dashboard.user.discordId}
                </div>
                {dashboard.user.roles && dashboard.user.roles.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                    {dashboard.user.roles.map((r) => (
                      <span
                        key={r.id}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                          fontSize: 11,
                          padding: '2px 8px',
                          borderRadius: 999,
                          background: 'rgba(255,255,255,0.06)',
                          border: '1px solid rgba(255,255,255,0.12)',
                          color: '#e2e8f0',
                        }}
                      >
                        <span
                          style={{
                            width: 7,
                            height: 7,
                            borderRadius: '50%',
                            background: r.color,
                            display: 'inline-block',
                          }}
                        />
                        {r.name}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
            <button type="button" className="btn btn-ghost" onClick={handleLogout} disabled={authLoading}>
              Ganti Akun / Logout
            </button>
          </div>

          <div className="ux-gate-status">
            <h2>Akses Dashboard Khusus Akun Premium</h2>
            <p>
              Sistem telah membaca status key untuk akun Discord kamu secara otomatis:
            </p>
            <div className="ux-key-check-box">
              <div>
                <span className="ux-muted-sm">Status Key Terdeteksi</span>
                <div className="ux-key-status-val">
                  {dashboard.keyInfo.hasKey ? (
                    <>
                      <span className="ux-pill ux-pill-amber">FREE KEY</span>
                      <code className="mono">{dashboard.keyInfo.keyMasked}</code>
                      <span className="ux-muted-sm">({dashboard.keyInfo.remainingLabel})</span>
                    </>
                  ) : (
                    <span className="ux-pill ux-pill-red">BELUM ADA PREMIUM KEY TERTAUT</span>
                  )}
                </div>
              </div>
            </div>
          </div>

          <form className="ux-link-form" onSubmit={handleLinkVipKey}>
            <label className="kx-field">
              <span>Punya Premium Key manual? Tautkan ke akun Discord ini (1x saja)</span>
              <div className="ux-link-row">
                <input
                  type="text"
                  className="kx-input mono"
                  value={linkKeyInput}
                  onChange={(e) => setLinkKeyInput(e.target.value)}
                  placeholder={dashboard.isDummy ? `Contoh dummy: ${DUMMY_DEMO_VIP_KEY}` : 'Masukkan Premium Key (misal PREM-XXXX-...)'}
                  required
                />
                {dashboard.isDummy && (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => setLinkKeyInput(DUMMY_DEMO_VIP_KEY)}
                  >
                    Isi Demo Key
                  </button>
                )}
                <button type="submit" className="btn btn-primary" disabled={linkLoading}>
                  {linkLoading ? 'Memeriksa...' : 'Link Premium Key'}
                </button>
              </div>
            </label>
            {linkNotice && (
              <div className={`kx-alert ${linkNotice.kind === 'ok' ? 'kx-alert-success' : 'kx-alert-error'}`}>
                {linkNotice.msg}
              </div>
            )}
          </form>

          <div className="ux-gate-actions">
            <a href="/key" className="btn btn-ghost">
              Ambil Free Key (/key)
            </a>
            {dashboard.isDummy && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleAuthorizeMock('vip_active')}
                disabled={authLoading}
              >
                Simulasi Akun Premium Aktif →
              </button>
            )}
          </div>
        </div>
      </main>
    );
  }

  // ---------------------------------------------------------------------------
  // 3) User Premium Dashboard (/)
  // ---------------------------------------------------------------------------
  const q = backpackSearch.trim().toLowerCase();
  const { totals, keyInfo, user } = dashboard;
  const activeAccountObj =
    selectedAccountId === 'all'
      ? null
      : dashboard.accounts.find((a) => a.id === selectedAccountId) || null;

  return (
    <div className="app-shell">
      {dashboard.isDummy && (
        <div className="ux-dummy-topbar-note">
          <span className="ux-pill ux-pill-amber">PREVIEW DUMMY</span>
          <span>
            Sesi ini menggunakan akun simulasi. Login dengan tombol Discord asli untuk melihat akun Roblox live milikmu.
          </span>
        </div>
      )}

      <header className="topbar">
        <div className="brand">
          <div className="brand-icon">HX</div>
          <div>
            <h1>HexaHub Premium Monitor</h1>
            <p className="subtitle">
              Akun online, perolehan P Coin, Chocolate, Cash, Power &amp; isi Backpack
            </p>
          </div>
          <span className="conn-badge live">
            <span className="dot" />
            <span>
              {totals.onlineAccounts} / {totals.totalAccounts} Online
            </span>
          </span>
        </div>

        <div className="header-actions">
          <div className="ux-user-pill">
            {avatarUrl ? (
              <img src={avatarUrl} alt={user.displayName} className="ux-avatar-sm-img" />
            ) : (
              <div className="ux-avatar-sm">{user.avatarInitials}</div>
            )}
            <div className="ux-user-pill-info">
              <strong>{user.displayName}</strong>
              <span className="mono">
                @{user.username} •{' '}
                {keyInfo.keyMasked ? (
                  <button
                    type="button"
                    className="ux-inline-toggle"
                    onClick={() => setShowFullKey((v) => !v)}
                    title="Klik untuk lihat/sembunyikan key"
                  >
                    {showFullKey ? keyInfo.keyFull : keyInfo.keyMasked}
                  </button>
                ) : (
                  <span>Role Sync</span>
                )}
              </span>
              {user.roles && user.roles.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                  {user.roles.map((r) => (
                    <span
                      key={r.id}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        fontSize: 10,
                        padding: '1px 6px',
                        borderRadius: 999,
                        background: 'rgba(255,255,255,0.06)',
                        border: '1px solid rgba(255,255,255,0.12)',
                        color: '#e2e8f0',
                      }}
                    >
                      <span
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: '50%',
                          background: r.color,
                          display: 'inline-block',
                        }}
                      />
                      {r.name}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <span className="ux-pill ux-pill-green">
              PREMIUM • {keyInfo.remainingLabel}
            </span>
          </div>

          <button
            type="button"
            className="btn btn-primary"
            disabled={refreshing}
            onClick={() => void fetchUserDashboard(dashboard.isDummy ? tick + 1 : 0)}
          >
            {refreshing
              ? 'Memperbarui...'
              : dashboard.isDummy
                ? 'Simulasi Update Dummy (+Loot)'
                : 'Refresh Live'}
          </button>

          <button
            type="button"
            className="btn btn-ghost"
            onClick={handleLogout}
            disabled={authLoading}
          >
            Logout
          </button>
        </div>
      </header>

      {/* Auto-Read Key Info Banner */}
      <section className="ux-key-strip" aria-label="Status Key">
        <div className="ux-key-strip-item">
          <span className="ux-muted-sm">Pembacaan Key</span>
          <strong>
            {keyInfo.autoDetected ? 'Otomatis dari Discord ID' : 'Ditautkan Manual ke Discord ID'}
          </strong>
        </div>
        <div className="ux-key-strip-item">
          <span className="ux-muted-sm">Sumber Key</span>
          <strong className="mono">{keyInfo.source.toUpperCase()}</strong>
        </div>
        <div className="ux-key-strip-item">
          <span className="ux-muted-sm">Slot Akun Terpakai</span>
          <strong className="mono">
            {keyInfo.boundSlotsUsed} / {keyInfo.boundSlotsMax} Akun
          </strong>
        </div>
        <div className="ux-key-strip-item">
          <span className="ux-muted-sm">Total Item Backpack</span>
          <strong className="mono">
            {formatNumber(
              totals.totalPets + totals.totalEggs + totals.totalFruits + totals.totalEquipment
            )}{' '}
            item
          </strong>
        </div>
      </section>

      {/* 4 Main Currencies / Stats */}
      <section className="ux-kpi-4" aria-label="Total Resource">
        <article className="kpi-card kpi-purple">
          <span className="kpi-label">Total P Coin</span>
          <div className="kpi-value mono">{formatNumber(totals.pCoin.current)}</div>
          <span className="kpi-sub mono">
            Sesi: +{formatNumber(totals.pCoin.sessionGain)} • Est. {formatNumber(totals.pCoin.ratePerHour)}/jam
          </span>
        </article>

        <article className="kpi-card kpi-amber">
          <span className="kpi-label">Total Chocolate</span>
          <div className="kpi-value mono">{formatNumber(totals.chocolate.current)}</div>
          <span className="kpi-sub mono">
            Sesi: +{formatNumber(totals.chocolate.sessionGain)} • Est. {formatNumber(totals.chocolate.ratePerHour)}/jam
          </span>
        </article>

        <article className="kpi-card ux-kpi-green">
          <span className="kpi-label">Total Cash</span>
          <div className="kpi-value mono">{formatNumber(totals.cash.current)}</div>
          <span className="kpi-sub mono">
            Sesi: +{formatNumber(totals.cash.sessionGain)} • Est. {formatNumber(totals.cash.ratePerHour)}/jam
          </span>
        </article>

        <article className="kpi-card ux-kpi-cyan">
          <span className="kpi-label">Total Power</span>
          <div className="kpi-value mono">{formatNumber(totals.power.current)}</div>
          <span className="kpi-sub mono">
            Sesi: +{formatNumber(totals.power.sessionGain)} • Est. {formatNumber(totals.power.ratePerHour)}/jam
          </span>
        </article>
      </section>

      {/* Online Accounts Section */}
      <section className="ux-section">
        <div className="ux-section-head">
          <div>
            <h2>Akun Roblox Terhubung</h2>
            <p className="ux-muted-sm">
              Klik salah satu kartu akun untuk memfilter Backpack &amp; Item Didapat khusus akun tersebut.
            </p>
          </div>
          <div className="ux-controls">
            <button
              type="button"
              className={`btn btn-ghost${onlyOnline ? ' btn-active' : ''}`}
              onClick={() => setOnlyOnline((v) => !v)}
            >
              {onlyOnline ? 'Filter: Online Saja' : 'Filter: Semua Akun'}
            </button>
            {selectedAccountId !== 'all' && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setSelectedAccountId('all')}
              >
                Reset Pilihan Akun
              </button>
            )}
          </div>
        </div>

        <div className="ux-accounts-grid">
          {visibleAccounts.length === 0 ? (
            <div className="ux-empty-box">
              <strong>Belum ada akun Roblox yang terdeteksi {onlyOnline ? 'online' : ''}.</strong>
              <p className="ux-muted-sm">
                Jalankan script HexaHub dengan Premium Key milikmu di Roblox — akun akan otomatis muncul di sini saat aktif.
              </p>
            </div>
          ) : (
            visibleAccounts.map((acc) => {
            const isSelected = selectedAccountId === acc.id;
            const petCount = acc.backpack.pets.reduce((s, i) => s + i.count, 0);
            const eggCount = acc.backpack.eggs.reduce((s, i) => s + i.count, 0);
            const fruitCount = acc.backpack.fruits.reduce((s, i) => s + i.count, 0);
            const equipCount = acc.backpack.equipment.reduce((s, i) => s + i.count, 0);

            return (
              <article
                key={acc.id}
                onClick={() =>
                  setSelectedAccountId((cur) => (cur === acc.id ? 'all' : acc.id))
                }
                className={`ux-acc-card${acc.online ? '' : ' is-offline'}${isSelected ? ' is-selected' : ''}`}
              >
                <div className="ux-acc-head">
                  <div>
                    <div className="ux-acc-name">
                      <strong>{acc.username}</strong>
                      <span className="mono ux-muted-sm">#{acc.userId}</span>
                    </div>
                    <div className="ux-muted-sm">{acc.zoneLabel}</div>
                  </div>
                  <span className={`ux-pill ${acc.online ? 'ux-pill-green' : 'ux-pill-red'}`}>
                    {acc.online ? `ONLINE • ${formatDuration(acc.uptimeSec)}` : `OFFLINE • ${formatRelativeSec(acc.lastSeenSecAgo)}`}
                  </span>
                </div>

                <div className="ux-acc-stats">
                  <div className="ux-mini-stat">
                    <span>P Coin</span>
                    <strong className="mono">{formatNumber(acc.currencies.pCoin.current)}</strong>
                    <small className="mono ux-gain">+{formatNumber(acc.currencies.pCoin.sessionGain)}</small>
                  </div>
                  <div className="ux-mini-stat">
                    <span>Chocolate</span>
                    <strong className="mono">{formatNumber(acc.currencies.chocolate.current)}</strong>
                    <small className="mono ux-gain">+{formatNumber(acc.currencies.chocolate.sessionGain)}</small>
                  </div>
                  <div className="ux-mini-stat">
                    <span>Cash</span>
                    <strong className="mono">{formatNumber(acc.currencies.cash.current)}</strong>
                    <small className="mono ux-gain">+{formatNumber(acc.currencies.cash.sessionGain)}</small>
                  </div>
                  <div className="ux-mini-stat">
                    <span>Power</span>
                    <strong className="mono">{formatNumber(acc.currencies.power.current)}</strong>
                    <small className="mono ux-gain">+{formatNumber(acc.currencies.power.sessionGain)}</small>
                  </div>
                </div>

                <div className="ux-acc-bp-summary">
                  <span>Pets: <b>{petCount}</b></span>
                  <span>Eggs: <b>{eggCount}</b></span>
                  <span>Fruits: <b>{fruitCount}</b></span>
                  <span>Equipment: <b>{equipCount}</b></span>
                </div>
              </article>
            );
          })
          )}
        </div>
      </section>

      {/* Main Content Split: Backpack + Recent Drops */}
      <div className="ux-split-grid">
        {/* Backpack Section */}
        <section className="ux-panel">
          <div className="ux-section-head">
            <div>
              <h2>
                Backpack Inventory{' '}
                {activeAccountObj ? `— ${activeAccountObj.username}` : '(Semua Akun)'}
              </h2>
              <p className="ux-muted-sm">
                Pets, Eggs, Fruits, dan Equipment yang tersimpan di akun kamu
              </p>
            </div>
            <input
              type="search"
              className="kx-input ux-search"
              placeholder="Cari item..."
              value={backpackSearch}
              onChange={(e) => setBackpackSearch(e.target.value)}
            />
          </div>

          <div className="kx-nav-tabs" role="tablist" aria-label="Kategori Backpack">
            {(
              [
                { id: 'pets', label: `Pets (${backpackCounts.pets})` },
                { id: 'eggs', label: `Eggs (${backpackCounts.eggs})` },
                { id: 'fruits', label: `Fruits (${backpackCounts.fruits})` },
                { id: 'equipment', label: `Equipment (${backpackCounts.equipment})` },
              ] as Array<{ id: BackpackTab; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={backpackTab === tab.id}
                className={`kx-nav-tab${backpackTab === tab.id ? ' active' : ''}`}
                onClick={() => setBackpackTab(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="ux-bp-list">
            {backpackTab === 'pets' &&
              scopedAccounts.flatMap((acc) =>
                acc.backpack.pets
                  .filter(
                    (it) =>
                      !q ||
                      it.name.toLowerCase().includes(q) ||
                      it.mutation.toLowerCase().includes(q) ||
                      it.rarity.toLowerCase().includes(q)
                  )
                  .map((it) => (
                    <div key={`${acc.id}-${it.id}`} className="ux-bp-row">
                      <div>
                        <div className="ux-bp-title">
                          <strong>{it.name}</strong>
                          <span className="ux-pill ux-pill-purple">{it.rarity}</span>
                          {it.mutation !== 'Normal' && (
                            <span className="ux-pill ux-pill-amber">{it.mutation}</span>
                          )}
                        </div>
                        <div className="ux-muted-sm mono">
                          Lv.{it.level} • {acc.username}
                        </div>
                      </div>
                      <span className="ux-qty mono">x{it.count}</span>
                    </div>
                  ))
              )}

            {backpackTab === 'eggs' &&
              scopedAccounts.flatMap((acc) =>
                acc.backpack.eggs
                  .filter(
                    (it) =>
                      !q ||
                      it.name.toLowerCase().includes(q) ||
                      it.rarity.toLowerCase().includes(q)
                  )
                  .map((it) => (
                    <div key={`${acc.id}-${it.id}`} className="ux-bp-row">
                      <div>
                        <div className="ux-bp-title">
                          <strong>{it.name}</strong>
                          <span className="ux-pill ux-pill-cyan">{it.rarity}</span>
                        </div>
                        <div className="ux-muted-sm mono">{acc.username}</div>
                      </div>
                      <span className="ux-qty mono">x{it.count}</span>
                    </div>
                  ))
              )}

            {backpackTab === 'fruits' &&
              scopedAccounts.flatMap((acc) =>
                acc.backpack.fruits
                  .filter(
                    (it) =>
                      !q ||
                      it.name.toLowerCase().includes(q) ||
                      it.mutation.toLowerCase().includes(q)
                  )
                  .map((it) => (
                    <div key={`${acc.id}-${it.id}`} className="ux-bp-row">
                      <div>
                        <div className="ux-bp-title">
                          <strong>{it.name}</strong>
                          <span className="ux-pill ux-pill-purple">{it.mutation}</span>
                          {it.sizePercent >= 100 && (
                            <span className="ux-pill ux-pill-green">Giant {it.sizePercent}%</span>
                          )}
                        </div>
                        <div className="ux-muted-sm mono">
                          Size {it.sizePercent}% • {acc.username}
                        </div>
                      </div>
                      <span className="ux-qty mono">x{it.count}</span>
                    </div>
                  ))
              )}

            {backpackTab === 'equipment' &&
              scopedAccounts.flatMap((acc) =>
                acc.backpack.equipment
                  .filter(
                    (it) =>
                      !q ||
                      it.name.toLowerCase().includes(q) ||
                      it.slot.toLowerCase().includes(q) ||
                      it.bonus.toLowerCase().includes(q)
                  )
                  .map((it) => (
                    <div key={`${acc.id}-${it.id}`} className="ux-bp-row">
                      <div>
                        <div className="ux-bp-title">
                          <strong>{it.name}</strong>
                          <span className="ux-pill ux-pill-cyan">{it.slot}</span>
                          <span className="ux-pill ux-pill-amber">{it.tier}</span>
                        </div>
                        <div className="ux-muted-sm mono">
                          {it.bonus} • {acc.username}
                        </div>
                      </div>
                      <span className="ux-qty mono">x{it.count}</span>
                    </div>
                  ))
              )}
          </div>
        </section>

        {/* Recent Obtained Items */}
        <section className="ux-panel">
          <div className="ux-section-head" style={{ marginBottom: 12 }}>
            <div>
              <h2>Item Terbaru Didapat</h2>
              <p className="ux-muted-sm">Perolehan terbaru selama akun online</p>
            </div>
          </div>

          <div className="ux-bp-list">
            {filteredLoot.length === 0 ? (
              <div className="ux-muted-sm">Belum ada item terbaru pada filter akun ini.</div>
            ) : (
              filteredLoot.map((loot) => {
                const secAgo = Math.max(1, Math.floor((dashboard.serverTime - loot.obtainedAt) / 1000));
                return (
                  <div key={loot.id} className="ux-bp-row">
                    <div>
                      <div className="ux-bp-title">
                        <strong>
                          +{loot.quantity} {loot.itemName}
                        </strong>
                        <span className="ux-pill ux-pill-green">{loot.category.toUpperCase()}</span>
                      </div>
                      <div className="ux-muted-sm mono">
                        {loot.detail} • {loot.accountUsername}
                      </div>
                    </div>
                    <span className="ux-muted-sm mono">{formatRelativeSec(secAgo)}</span>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

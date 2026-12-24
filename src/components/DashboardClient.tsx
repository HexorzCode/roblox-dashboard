'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AccountCard from '@/components/AccountCard';
import FruitInventorySection from '@/components/FruitInventorySection';
import MarketLogSection from '@/components/MarketLogSection';
import MutationFeedSection from '@/components/MutationFeedSection';
import OverallTrendChart from '@/components/OverallTrendChart';
import ScriptModal from '@/components/ScriptModal';
import TradeLogSection from '@/components/TradeLogSection';
import {
  calcRatePerHour,
  formatAgo,
  formatDuration,
  formatNumber,
  formatSigned,
  getAccountStatus,
  getStatNum,
} from '@/lib/format';
import type { StorageMode } from '@/lib/postgres';
import type {
  AccountRecord,
  AccountStatus,
  DashboardSnapshot,
  FilterMode,
  MarketTransactionRecord,
  MutationSignalRecord,
  MutationSignalStatus,
  SortMode,
  TradeRecord,
} from '@/types/dashboard';

const TIMEOUT_STORAGE_KEY = 'afk_offline_timeout_sec';
const HIDE_USERNAMES_STORAGE_KEY = 'afk_hide_usernames';
const CLOUD_POLL_INTERVAL_MS = 8000;

interface DashboardClientProps {
  initialSnapshot: DashboardSnapshot;
  initialMutations?: MutationSignalRecord[];
}

function playOfflineBeep() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(320, ctx.currentTime + 0.25);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.28);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.3);
    setTimeout(() => {
      void ctx.close();
    }, 400);
  } catch {
    // Abaikan jika browser memblokir audio sebelum interaksi
  }
}

export default function DashboardClient({
  initialSnapshot,
  initialMutations = [],
}: DashboardClientProps) {
  const [accounts, setAccounts] = useState<AccountRecord[]>(initialSnapshot.accounts);
  const [trades, setTrades] = useState<TradeRecord[]>(initialSnapshot.trades || []);
  const [marketTransactions, setMarketTransactions] = useState<MarketTransactionRecord[]>(
    initialSnapshot.marketTransactions || []
  );
  const [mutations, setMutations] = useState<MutationSignalRecord[]>(initialMutations);
  const [storageMode, setStorageMode] = useState<StorageMode>(
    initialSnapshot.storageMode === 'postgres'
      ? 'postgres'
      : initialSnapshot.storageMode === 'redis'
        ? 'redis'
        : 'local'
  );
  const [now, setNow] = useState<number>(initialSnapshot.serverTime);
  const [offlineTimeoutSec, setOfflineTimeoutSec] = useState<number>(30);
  const [hideUsernames, setHideUsernames] = useState<boolean>(false);
  const [alertEnabled, setAlertEnabled] = useState<boolean>(false);
  const [activeFilter, setActiveFilter] = useState<FilterMode>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortMode, setSortMode] = useState<SortMode>('online');
  const [connState, setConnState] = useState<'connecting' | 'live' | 'error'>('connecting');
  const [connText, setConnText] = useState<string>('Menghubungkan...');
  const [scriptModalOpen, setScriptModalOpen] = useState<boolean>(false);
  const [toastMsg, setToastMsg] = useState<string>('');
  const [toastVisible, setToastVisible] = useState<boolean>(false);

  const serverOffsetRef = useRef<number>(0);
  const prevStatusMapRef = useRef<Map<string, AccountStatus['state']>>(new Map());
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alertEnabledRef = useRef<boolean>(alertEnabled);

  useEffect(() => {
    alertEnabledRef.current = alertEnabled;
  }, [alertEnabled]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setToastVisible(true);
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = setTimeout(() => {
      setToastVisible(false);
    }, 2600);
  }, []);

  // Load persisted preferences after mount to keep SSR and initial hydration identical
  useEffect(() => {
    const savedTimeout = Number(localStorage.getItem(TIMEOUT_STORAGE_KEY));
    if (Number.isFinite(savedTimeout) && savedTimeout > 0) {
      setOfflineTimeoutSec(savedTimeout);
    }
    setHideUsernames(localStorage.getItem(HIDE_USERNAMES_STORAGE_KEY) === '1');
  }, []);

  const applySnapshot = useCallback((data: DashboardSnapshot) => {
    if (!data || !Array.isArray(data.accounts)) return;
    if (typeof data.serverTime === 'number') {
      serverOffsetRef.current = data.serverTime - Date.now();
    }
    setAccounts(data.accounts);
    if (Array.isArray(data.trades)) {
      setTrades(data.trades);
    }
    if (Array.isArray(data.marketTransactions)) {
      setMarketTransactions(data.marketTransactions);
    }
    if (
      data.storageMode === 'postgres' ||
      data.storageMode === 'redis' ||
      data.storageMode === 'local'
    ) {
      setStorageMode(data.storageMode);
    }
    setNow(Date.now() + serverOffsetRef.current);
  }, []);

  const refreshSnapshot = useCallback(async () => {
    try {
      const [accRes, mutRes] = await Promise.allSettled([
        fetch('/api/accounts', { cache: 'no-store' }),
        fetch('/api/mutations?status=all', { cache: 'no-store' }),
      ]);
      if (accRes.status === 'rejected') throw accRes.reason;
      const res = accRes.value;
      if (res.status === 401) {
        window.location.reload();
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as DashboardSnapshot;
      applySnapshot(data);
      if (mutRes.status === 'fulfilled' && mutRes.value.ok) {
        const mutData = (await mutRes.value.json()) as { signals?: MutationSignalRecord[] };
        if (Array.isArray(mutData.signals)) {
          setMutations(mutData.signals);
        }
      }
      setConnState('live');
      setConnText(data.storageMode === 'local' ? 'Live (Polling)' : 'Live (Cloud)');
    } catch {
      setConnState('error');
      setConnText('Menyambung ulang...');
    }
  }, [applySnapshot]);

  // 1-second tick + hybrid realtime (Cloud polling on Redis / SSE locally)
  useEffect(() => {
    serverOffsetRef.current = initialSnapshot.serverTime - Date.now();
    setNow(Date.now() + serverOffsetRef.current);

    const tick = setInterval(() => {
      setNow(Date.now() + serverOffsetRef.current);
    }, 1000);

    const usePolling =
      initialSnapshot.storageMode === 'postgres' || initialSnapshot.storageMode === 'redis';
    let es: EventSource | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    const startPolling = () => {
      if (pollTimer) return;
      void refreshSnapshot();
      pollTimer = setInterval(() => {
        if (!document.hidden) {
          void refreshSnapshot();
        }
      }, CLOUD_POLL_INTERVAL_MS);
    };

    const onVisibilityChange = () => {
      if (!document.hidden && (usePolling || pollTimer)) {
        void refreshSnapshot();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    if (usePolling) {
      setConnState('connecting');
      setConnText('Sinkronisasi Cloud...');
      startPolling();
    } else {
      setConnState('connecting');
      setConnText('Menghubungkan...');
      es = new EventSource('/api/stream');

      es.onopen = () => {
        setConnState('live');
        setConnText('Live (SSE)');
      };

      es.addEventListener('update', (ev: MessageEvent<string>) => {
        setConnState('live');
        setConnText('Live (SSE)');
        try {
          const data = JSON.parse(ev.data) as DashboardSnapshot;
          applySnapshot(data);
        } catch {
          // ignore malformed SSE chunk
        }
      });

      es.onerror = () => {
        setConnState('error');
        setConnText('Menyambung ulang...');
        if (!pollTimer) {
          startPolling();
        }
      };
    }

    return () => {
      clearInterval(tick);
      if (pollTimer) clearInterval(pollTimer);
      if (es) es.close();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, [initialSnapshot.serverTime, initialSnapshot.storageMode, applySnapshot, refreshSnapshot]);

  // Detect online -> offline transitions
  useEffect(() => {
    let justWentOffline = false;
    for (const acc of accounts) {
      const st = getAccountStatus(acc, now, offlineTimeoutSec).state;
      const prev = prevStatusMapRef.current.get(acc.id);
      if (prev && prev !== 'offline' && st === 'offline') {
        justWentOffline = true;
      }
      prevStatusMapRef.current.set(acc.id, st);
    }
    if (justWentOffline && alertEnabledRef.current) {
      playOfflineBeep();
      showToast('Peringatan: Ada akun yang baru offline!');
    }
  }, [accounts, now, offlineTimeoutSec, showToast]);

  const summary = useMemo(() => {
    let onlineCount = 0;
    let offlineCount = 0;
    let totalTp = 0;
    let totalTpGain = 0;
    let totalTpRate = 0;
    let totalChoc = 0;
    let totalChocGain = 0;
    let totalUptime = 0;
    let newestSeen = 0;

    for (const acc of accounts) {
      const st = getAccountStatus(acc, now, offlineTimeoutSec);
      if (st.state === 'offline') offlineCount++;
      else onlineCount++;

      totalTp += getStatNum(acc, 'TimePoints', 'current');
      totalTpGain += getStatNum(acc, 'TimePoints', 'sessionGain');
      if (st.state !== 'offline') {
        totalTpRate += calcRatePerHour(acc, 'TimePoints');
      }
      totalChoc += getStatNum(acc, 'Chocolate', 'current');
      totalChocGain += getStatNum(acc, 'Chocolate', 'sessionGain');
      totalUptime += Number(acc.uptimeSec) || 0;
      if ((acc.lastSeen || 0) > newestSeen) newestSeen = acc.lastSeen;
    }

    return {
      onlineCount,
      offlineCount,
      totalTp,
      totalTpGain,
      totalTpRate,
      totalChoc,
      totalChocGain,
      totalUptime,
      newestSeen,
    };
  }, [accounts, now, offlineTimeoutSec]);

  const accountNumberMap = useMemo(() => {
    const map = new Map<string, number>();
    accounts
      .slice()
      .sort(
        (a, b) =>
          (a.firstSeen || 0) - (b.firstSeen || 0) ||
          String(a.id).localeCompare(String(b.id))
      )
      .forEach((acc, idx) => map.set(acc.id, idx + 1));
    return map;
  }, [accounts]);

  const filteredAccounts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = accounts.filter((acc) => {
      const st = getAccountStatus(acc, now, offlineTimeoutSec);
      if (activeFilter === 'online' && st.state === 'offline') return false;
      if (activeFilter === 'offline' && st.state !== 'offline') return false;
      if (q) {
        const hay = `${acc.username || ''} ${acc.displayName || ''} ${acc.userId || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      if (sortMode === 'online') {
        const rank: Record<AccountStatus['state'], number> = {
          online: 0,
          stale: 1,
          offline: 2,
        };
        const ra = rank[getAccountStatus(a, now, offlineTimeoutSec).state];
        const rb = rank[getAccountStatus(b, now, offlineTimeoutSec).state];
        if (ra !== rb) return ra - rb;
        return getStatNum(b, 'TimePoints') - getStatNum(a, 'TimePoints');
      }
      if (sortMode === 'tp-desc') {
        return getStatNum(b, 'TimePoints') - getStatNum(a, 'TimePoints');
      }
      if (sortMode === 'choc-desc') {
        return getStatNum(b, 'Chocolate') - getStatNum(a, 'Chocolate');
      }
      if (sortMode === 'uptime-desc') {
        return (b.uptimeSec || 0) - (a.uptimeSec || 0);
      }
      if (sortMode === 'name-asc') {
        return String(a.username || '').localeCompare(String(b.username || ''));
      }
      return 0;
    });

    return filtered;
  }, [accounts, now, offlineTimeoutSec, activeFilter, searchQuery, sortMode]);

  const handleToggleHideUsernames = () => {
    const next = !hideUsernames;
    setHideUsernames(next);
    localStorage.setItem(HIDE_USERNAMES_STORAGE_KEY, next ? '1' : '0');
    showToast(next ? 'Username disembunyikan' : 'Username ditampilkan kembali');
  };

  const handleToggleAlert = () => {
    const next = !alertEnabled;
    setAlertEnabled(next);
    showToast(next ? 'Alert suara offline diaktifkan' : 'Alert suara offline dimatikan');
  };

  const handleTimeoutChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const nextVal = Number(e.target.value);
    if (Number.isFinite(nextVal) && nextVal > 0) {
      setOfflineTimeoutSec(nextVal);
      localStorage.setItem(TIMEOUT_STORAGE_KEY, String(nextVal));
      showToast(`Batas tandai OFF diubah ke ${nextVal} detik`);
    }
  };

  const handleClearOffline = async () => {
    try {
      const res = await fetch(
        `/api/accounts/clear-offline?timeoutSec=${encodeURIComponent(offlineTimeoutSec)}`,
        { method: 'POST' }
      );
      const data = (await res.json()) as { removed?: number };
      showToast(`${data.removed || 0} akun OFF dibersihkan`);
      void refreshSnapshot();
    } catch {
      showToast('Gagal membersihkan akun OFF');
    }
  };

  const handleDeleteAccount = async (id: string) => {
    try {
      await fetch(`/api/accounts/${encodeURIComponent(id)}`, { method: 'DELETE' });
      showToast('Akun dihapus dari dashboard');
      void refreshSnapshot();
    } catch {
      showToast('Gagal menghapus akun');
    }
  };

  const handleClearTrades = async () => {
    try {
      const res = await fetch('/api/trades', { method: 'DELETE' });
      const data = (await res.json()) as { cleared?: number };
      showToast(`${data.cleared || 0} log trade dibersihkan`);
      void refreshSnapshot();
    } catch {
      showToast('Gagal membersihkan log trade');
    }
  };

  const handleClearMarketTransactions = async () => {
    try {
      const res = await fetch('/api/market', { method: 'DELETE' });
      const data = (await res.json()) as { cleared?: number };
      showToast(`${data.cleared || 0} log market dibersihkan`);
      void refreshSnapshot();
    } catch {
      showToast('Gagal membersihkan log market');
    }
  };

  const handleUpdateMutationStatuses = async (
    ids: string[],
    status: MutationSignalStatus
  ) => {
    if (ids.length === 0) return;
    try {
      const results = await Promise.all(
        ids.map((id) =>
          fetch(`/api/mutations/${encodeURIComponent(id)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status }),
          })
        )
      );
      const okCount = results.filter((r) => r.ok).length;
      if (okCount === 0) throw new Error('Update failed');
      showToast(`${okCount} sinyal mutasi ditandai ${status.toUpperCase()}`);
      void refreshSnapshot();
    } catch {
      showToast('Gagal memperbarui status sinyal mutasi');
    }
  };

  const handleClearMutations = async (mode: 'expired' | 'all') => {
    try {
      const res = await fetch(`/api/mutations?mode=${encodeURIComponent(mode)}`, {
        method: 'DELETE',
      });
      const data = (await res.json()) as { cleared?: number };
      showToast(`${data.cleared || 0} sinyal mutasi dibersihkan`);
      void refreshSnapshot();
    } catch {
      showToast('Gagal membersihkan sinyal mutasi');
    }
  };

  const handleLoadDemo = async () => {
    try {
      await fetch('/api/demo', { method: 'POST' });
      showToast('Data demo ditambahkan');
      void refreshSnapshot();
    } catch {
      showToast('Gagal memuat data demo');
    }
  };

  const handleLogout = async () => {
    try {
      await fetch('/api/key/admin/login', { method: 'DELETE' });
    } finally {
      window.location.reload();
    }
  };

  return (
    <>
      <div className="app-shell">
        <header className="topbar">
          <div className="brand">
            <div className="brand-icon">R</div>
            <div>
              <h1>Roblox AFK Monitor</h1>
              <p className="subtitle">
                {storageMode === 'postgres'
                  ? 'Pemantauan akun headless real-time (Cloud / Neon Postgres)'
                  : storageMode === 'redis'
                    ? 'Pemantauan akun headless real-time (Cloud / Upstash Redis)'
                    : 'Pemantauan akun headless real-time di jaringan lokal'}
              </p>
            </div>
            <span id="conn-badge" className={`conn-badge ${connState}`}>
              <span className="dot" />
              <span id="conn-text">{connText}</span>
            </span>
          </div>

          <div className="header-actions">
            <a className="btn btn-ghost" href="/admin/keys">
              Key &amp; VIP Admin
            </a>
            <button
              id="btn-open-script"
              className="btn btn-primary"
              type="button"
              onClick={() => setScriptModalOpen(true)}
            >
              Copy Script Lua
            </button>
            <button
              id="btn-hide-usernames"
              className={`btn btn-ghost${hideUsernames ? ' btn-active' : ''}`}
              type="button"
              aria-pressed={hideUsernames}
              onClick={handleToggleHideUsernames}
            >
              Hide Username: {hideUsernames ? 'ON' : 'OFF'}
            </button>
            <button
              id="btn-alert-toggle"
              className={`btn btn-ghost${alertEnabled ? ' btn-active' : ''}`}
              type="button"
              aria-pressed={alertEnabled}
              onClick={handleToggleAlert}
            >
              Alert Offline: {alertEnabled ? 'ON' : 'OFF'}
            </button>
            <button
              id="btn-clear-offline"
              className="btn btn-ghost"
              type="button"
              onClick={handleClearOffline}
            >
              Bersihkan Offline
            </button>
            <button
              id="btn-logout"
              className="btn btn-ghost"
              type="button"
              onClick={handleLogout}
            >
              Logout
            </button>
          </div>
        </header>

        <section className="kpi-grid" aria-label="Ringkasan Akun">
          <article className="kpi-card">
            <span className="kpi-label">Akun Aktif</span>
            <div className="kpi-value mono" id="kpi-online">
              {summary.onlineCount} / {accounts.length}
            </div>
            <span className="kpi-sub" id="kpi-online-sub">
              {accounts.length === 0 ? 'Belum ada akun terhubung' : `${summary.offlineCount} akun OFF`}
            </span>
          </article>

          <article className="kpi-card kpi-purple">
            <span className="kpi-label">Total TimePoints (P)</span>
            <div className="kpi-value mono" id="kpi-tp">
              {formatNumber(summary.totalTp)}
            </div>
            <span className="kpi-sub mono" id="kpi-tp-sub">
              Sesi: {formatSigned(summary.totalTpGain)} • Est. {formatNumber(summary.totalTpRate)}/jam
            </span>
          </article>

          <article className="kpi-card kpi-amber">
            <span className="kpi-label">Total Chocolate</span>
            <div className="kpi-value mono" id="kpi-choc">
              {formatNumber(summary.totalChoc)}
            </div>
            <span className="kpi-sub mono" id="kpi-choc-sub">
              Sesi: {formatSigned(summary.totalChocGain)}
            </span>
          </article>

          <article className="kpi-card">
            <span className="kpi-label">Rata-rata / Update</span>
            <div className="kpi-value mono" id="kpi-sync">
              {summary.newestSeen ? formatAgo(now - summary.newestSeen) : '-'}
            </div>
            <span className="kpi-sub mono" id="kpi-sync-sub">
              Total uptime: {formatDuration(summary.totalUptime)}
            </span>
          </article>
        </section>

        <OverallTrendChart accounts={accounts} totalTpRate={summary.totalTpRate} />

        <MutationFeedSection
          signals={mutations}
          now={now}
          onUpdateStatuses={(ids, status) => void handleUpdateMutationStatuses(ids, status)}
          onClear={(mode) => void handleClearMutations(mode)}
          onToast={showToast}
        />

        <FruitInventorySection
          accounts={accounts}
          hideUsernames={hideUsernames}
          accountNumberMap={accountNumberMap}
        />

        <TradeLogSection
          trades={trades}
          now={now}
          hideUsernames={hideUsernames}
          accountNumberMap={accountNumberMap}
          onClearTrades={handleClearTrades}
        />

        <MarketLogSection
          accounts={accounts}
          marketTransactions={marketTransactions}
          now={now}
          hideUsernames={hideUsernames}
          accountNumberMap={accountNumberMap}
          onClearMarketTransactions={handleClearMarketTransactions}
        />

        <section className="toolbar">
          <div className="search-wrap">
            <input
              id="search-input"
              type="search"
              placeholder="Cari username atau User ID..."
              autoComplete="off"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <div className="filter-group" role="tablist" aria-label="Filter Status">
            <button
              className={`filter-pill${activeFilter === 'all' ? ' active' : ''}`}
              data-filter="all"
              type="button"
              onClick={() => setActiveFilter('all')}
            >
              Semua <span id="count-all" className="pill-count">{accounts.length}</span>
            </button>
            <button
              className={`filter-pill${activeFilter === 'online' ? ' active' : ''}`}
              data-filter="online"
              type="button"
              onClick={() => setActiveFilter('online')}
            >
              Online <span id="count-online" className="pill-count">{summary.onlineCount}</span>
            </button>
            <button
              className={`filter-pill${activeFilter === 'offline' ? ' active' : ''}`}
              data-filter="offline"
              type="button"
              onClick={() => setActiveFilter('offline')}
            >
              OFF <span id="count-offline" className="pill-count">{summary.offlineCount}</span>
            </button>
          </div>

          <div className="sort-wrap">
            <label htmlFor="timeout-select">Tandai OFF setelah:</label>
            <select
              id="timeout-select"
              value={String(offlineTimeoutSec)}
              onChange={handleTimeoutChange}
            >
              <option value="20">20 dtk</option>
              <option value="30">30 dtk</option>
              <option value="45">45 dtk</option>
              <option value="60">60 dtk</option>
              <option value="120">2 mnt</option>
            </select>
          </div>

          <div className="sort-wrap">
            <label htmlFor="sort-select">Urutkan:</label>
            <select
              id="sort-select"
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as SortMode)}
            >
              <option value="online">Online dulu</option>
              <option value="tp-desc">TimePoints tertinggi</option>
              <option value="choc-desc">Chocolate tertinggi</option>
              <option value="uptime-desc">Uptime terlama</option>
              <option value="name-asc">Nama A-Z</option>
            </select>
          </div>
        </section>

        <main>
          <div id="accounts-grid" className="accounts-grid">
            {filteredAccounts.map((acc, idx) => (
              <AccountCard
                key={acc.id}
                account={acc}
                now={now}
                offlineTimeoutSec={offlineTimeoutSec}
                displayIndex={accountNumberMap.get(acc.id) || idx + 1}
                hideUsernames={hideUsernames}
                onDelete={handleDeleteAccount}
              />
            ))}
          </div>

          {filteredAccounts.length === 0 && (
            <div id="empty-state" className="empty-state">
              <div className="empty-icon">⚡</div>
              <h2 id="empty-title">
                {accounts.length > 0
                  ? 'Tidak ada akun yang cocok dengan filter'
                  : 'Belum ada akun Roblox yang melapor'}
              </h2>
              <p id="empty-desc">
                {accounts.length > 0
                  ? 'Ubah kata kunci pencarian atau pilih tab filter "Semua".'
                  : 'Salin script Lua headless di bawah ini dan jalankan di executor Roblox kamu. Data akan langsung muncul otomatis setiap 15 detik.'}
              </p>
              <div className="empty-actions">
                <button
                  id="btn-empty-script"
                  className="btn btn-primary"
                  type="button"
                  onClick={() => setScriptModalOpen(true)}
                >
                  Lihat & Copy Script Lua
                </button>
                <button
                  id="btn-demo"
                  className="btn btn-ghost"
                  type="button"
                  onClick={handleLoadDemo}
                >
                  Coba Data Demo
                </button>
              </div>
            </div>
          )}
        </main>
      </div>

      <ScriptModal
        open={scriptModalOpen}
        onClose={() => setScriptModalOpen(false)}
        onToast={showToast}
      />

      <div id="toast" className={`toast${toastVisible ? '' : ' hidden'}`}>
        {toastMsg}
      </div>
    </>
  );
}

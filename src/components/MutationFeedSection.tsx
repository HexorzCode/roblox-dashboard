'use client';

import { useMemo, useState } from 'react';
import { formatAgo, formatClock } from '@/lib/format';
import type { MutationSignalRecord, MutationSignalStatus } from '@/types/dashboard';

interface MutationFeedSectionProps {
  signals: MutationSignalRecord[];
  now: number;
  onUpdateStatus: (id: string, status: MutationSignalStatus) => void;
  onClear: (mode: 'expired' | 'all') => void;
  onToast: (msg: string) => void;
}

type StatusFilter = 'active' | 'all' | 'claimed' | 'expired';

function formatRemainingSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return m > 0 ? `${m}m ${rem}s` : `${rem}s`;
}

export default function MutationFeedSection({
  signals,
  now,
  onUpdateStatus,
  onClear,
  onToast,
}: MutationFeedSectionProps) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('active');
  const [query, setQuery] = useState<string>('');
  const [collapsed, setCollapsed] = useState<boolean>(false);

  const nowSec = Math.floor(now / 1000);

  const enriched = useMemo(() => {
    return signals.map((sig) => {
      const effectiveStatus: MutationSignalStatus =
        sig.status === 'active' && nowSec >= sig.expiresAt ? 'expired' : sig.status;
      return {
        ...sig,
        effectiveStatus,
        remSec: Math.max(0, sig.expiresAt - nowSec),
      };
    });
  }, [signals, nowSec]);

  const stats = useMemo(() => {
    let activeCount = 0;
    let claimedCount = 0;
    let expiredCount = 0;
    const workers = new Set<string>();
    const jobs = new Set<string>();

    for (const sig of enriched) {
      if (sig.effectiveStatus === 'active') {
        activeCount += 1;
        workers.add(sig.workerUsername);
        jobs.add(sig.jobId);
      } else if (sig.effectiveStatus === 'claimed') {
        claimedCount += 1;
      } else {
        expiredCount += 1;
      }
    }

    return {
      activeCount,
      claimedCount,
      expiredCount,
      workerCount: workers.size,
      jobCount: jobs.size,
    };
  }, [enriched]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return enriched.filter((sig) => {
      if (statusFilter !== 'all' && sig.effectiveStatus !== statusFilter) return false;
      if (q) {
        const hay =
          `${sig.mutation} ${sig.fruitName} ${sig.zoneName} ${sig.jobId} ${sig.workerUsername} z${sig.zone}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [enriched, statusFilter, query]);

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast(`${label} disalin ke clipboard`);
    } catch {
      onToast(`Gagal menyalin ${label}`);
    }
  };

  return (
    <section className="trade-panel" aria-label="Mutation Hunter Signal Feed">
      <div className="trade-panel-head">
        <div className="trade-panel-title-wrap">
          <div className="trade-panel-title-row">
            <h2>Mutation Hunter Feed</h2>
            <span className="badge badge-storage mono">{stats.activeCount} aktif</span>
          </div>
          <p className="trade-panel-sub">
            Sinyal real-time dari Worker Script (skema tunggal JSON) untuk client Premium mode WaitWorkerSignal
          </p>
        </div>

        <div className="trade-panel-actions">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setCollapsed((v) => !v)}
          >
            {collapsed ? 'Tampilkan' : 'Ciutkan'}
          </button>
          {stats.expiredCount > 0 && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => onClear('expired')}
            >
              Bersihkan Expired
            </button>
          )}
          {signals.length > 0 && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => onClear('all')}
            >
              Bersihkan Semua
            </button>
          )}
        </div>
      </div>

      <div className="trade-summary-strip mono">
        <div className="trade-sum-pill fruit">
          <span className="trade-sum-label">Aktif</span>
          <strong className="trade-sum-val">{stats.activeCount}</strong>
        </div>
        <div className="trade-sum-pill tp">
          <span className="trade-sum-label">Claimed</span>
          <strong className="trade-sum-val">{stats.claimedCount}</strong>
        </div>
        <div className="trade-sum-pill choc">
          <span className="trade-sum-label">Expired</span>
          <strong className="trade-sum-val">{stats.expiredCount}</strong>
        </div>
        <div className="trade-sum-pill">
          <span className="trade-sum-label">Worker Aktif</span>
          <strong className="trade-sum-val">{stats.workerCount}</strong>
        </div>
        <div className="trade-sum-pill">
          <span className="trade-sum-label">Server Unik</span>
          <strong className="trade-sum-val">{stats.jobCount}</strong>
        </div>
      </div>

      {!collapsed && (
        <>
          <div className="trade-toolbar">
            <div className="filter-group" role="tablist" aria-label="Filter Status Sinyal">
              <button
                type="button"
                className={`filter-pill${statusFilter === 'active' ? ' active' : ''}`}
                onClick={() => setStatusFilter('active')}
              >
                Aktif <span className="pill-count">{stats.activeCount}</span>
              </button>
              <button
                type="button"
                className={`filter-pill${statusFilter === 'all' ? ' active' : ''}`}
                onClick={() => setStatusFilter('all')}
              >
                Semua <span className="pill-count">{enriched.length}</span>
              </button>
              <button
                type="button"
                className={`filter-pill${statusFilter === 'claimed' ? ' active' : ''}`}
                onClick={() => setStatusFilter('claimed')}
              >
                Claimed <span className="pill-count">{stats.claimedCount}</span>
              </button>
              <button
                type="button"
                className={`filter-pill${statusFilter === 'expired' ? ' active' : ''}`}
                onClick={() => setStatusFilter('expired')}
              >
                Expired <span className="pill-count">{stats.expiredCount}</span>
              </button>
            </div>

            <input
              type="search"
              className="trade-search"
              placeholder="Cari mutasi, fruit, zona, worker, JobId..."
              autoComplete="off"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          {filtered.length === 0 ? (
            <div className="trade-empty">
              {signals.length === 0
                ? 'Belum ada sinyal mutasi dari Worker Script.'
                : 'Tidak ada sinyal mutasi yang cocok dengan filter.'}
            </div>
          ) : (
            <div className="trade-list">
              {filtered.map((sig) => {
                const joinSnippet = `game:GetService("TeleportService"):TeleportToPlaceInstance(${sig.placeId}, "${sig.jobId}")`;
                return (
                  <article key={sig.id} className="trade-row">
                    <div className="trade-row-main">
                      <div className="trade-row-top">
                        <span className="trade-chip trade-chip-mut">{sig.mutation}</span>
                        {sig.sizePercent > 0 && (
                          <span className="trade-chip trade-chip-giant mono">
                            Giant +{Math.round(sig.sizePercent)}%
                          </span>
                        )}
                        <strong>{sig.fruitName}</strong>
                        <span className="badge badge-storage mono">
                          Z{sig.zone} • {sig.zoneName}
                        </span>
                        <span className="trade-chip mono">{sig.workerUsername}</span>
                      </div>

                      <div className="trade-items-row mono">
                        <span className="trade-chip">
                          Job: {sig.jobId.slice(0, 12)}...
                        </span>
                        <span className="trade-chip">
                          Pos: ({Math.round(sig.position.x)}, {Math.round(sig.position.y)},{' '}
                          {Math.round(sig.position.z)})
                        </span>
                        <span className="trade-chip">
                          {formatClock(sig.detectedAt * 1000)} ({formatAgo(Math.max(0, now - sig.detectedAt * 1000))})
                        </span>
                        {sig.effectiveStatus === 'active' ? (
                          <span className="trade-chip trade-chip-giant">
                            Sisa {formatRemainingSec(sig.remSec)}
                          </span>
                        ) : (
                          <span className="trade-chip">
                            Status: {sig.effectiveStatus.toUpperCase()}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="trade-panel-actions">
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => void copyText(sig.jobId, 'JobId')}
                      >
                        Copy JobId
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => void copyText(joinSnippet, 'Join Snippet')}
                      >
                        Copy Join
                      </button>
                      {sig.effectiveStatus === 'active' && (
                        <>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => onUpdateStatus(sig.id, 'claimed')}
                          >
                            Claim
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => onUpdateStatus(sig.id, 'expired')}
                          >
                            Expire
                          </button>
                        </>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}
    </section>
  );
}

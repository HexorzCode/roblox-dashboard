'use client';

import { useMemo, useState } from 'react';
import { formatAgo, formatClock } from '@/lib/format';
import type { MutationSignalRecord, MutationSignalStatus } from '@/types/dashboard';

interface MutationFeedSectionProps {
  signals: MutationSignalRecord[];
  now: number;
  onUpdateStatuses: (ids: string[], status: MutationSignalStatus) => void;
  onClear: (mode: 'expired' | 'all') => void;
  onToast: (msg: string) => void;
}

type StatusFilter = 'active' | 'all' | 'claimed' | 'expired';

interface EnrichedSignal extends MutationSignalRecord {
  effectiveStatus: MutationSignalStatus;
  remSec: number;
}

interface ServerMutationGroup {
  jobId: string;
  placeId: number;
  items: EnrichedSignal[];
  workers: string[];
  latestDetectedAt: number;
  maxExpiresAt: number;
  remSec: number;
  activeIds: string[];
  effectiveStatus: MutationSignalStatus;
}

function formatRemainingSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return m > 0 ? `${m}m ${rem}s` : `${rem}s`;
}

export default function MutationFeedSection({
  signals,
  now,
  onUpdateStatuses,
  onClear,
  onToast,
}: MutationFeedSectionProps) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('active');
  const [query, setQuery] = useState<string>('');
  const [collapsed, setCollapsed] = useState<boolean>(false);

  const nowSec = Math.floor(now / 1000);

  const enriched = useMemo<EnrichedSignal[]>(() => {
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
    const activeJobs = new Set<string>();
    const allJobs = new Set<string>();

    for (const sig of enriched) {
      allJobs.add(sig.jobId);
      if (sig.effectiveStatus === 'active') {
        activeCount += 1;
        workers.add(sig.workerUsername);
        activeJobs.add(sig.jobId);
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
      jobCount: activeJobs.size,
      allJobCount: allJobs.size,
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

  const groupedServers = useMemo<ServerMutationGroup[]>(() => {
    const map = new Map<string, ServerMutationGroup>();
    for (const sig of filtered) {
      let grp = map.get(sig.jobId);
      if (!grp) {
        grp = {
          jobId: sig.jobId,
          placeId: sig.placeId,
          items: [],
          workers: [],
          latestDetectedAt: sig.detectedAt,
          maxExpiresAt: sig.expiresAt,
          remSec: sig.remSec,
          activeIds: [],
          effectiveStatus: 'expired',
        };
        map.set(sig.jobId, grp);
      }
      grp.items.push(sig);
      if (!grp.workers.includes(sig.workerUsername)) {
        grp.workers.push(sig.workerUsername);
      }
      if (sig.detectedAt > grp.latestDetectedAt) {
        grp.latestDetectedAt = sig.detectedAt;
      }
      if (sig.expiresAt > grp.maxExpiresAt) {
        grp.maxExpiresAt = sig.expiresAt;
        grp.remSec = Math.max(0, grp.maxExpiresAt - nowSec);
      }
      if (sig.effectiveStatus === 'active') {
        grp.activeIds.push(sig.id);
      }
    }

    const groups = Array.from(map.values());
    for (const grp of groups) {
      grp.items.sort((a, b) => {
        if (b.sizePercent !== a.sizePercent) return b.sizePercent - a.sizePercent;
        if (b.zone !== a.zone) return b.zone - a.zone;
        return a.fruitName.localeCompare(b.fruitName);
      });
      if (grp.activeIds.length > 0) {
        grp.effectiveStatus = 'active';
      } else if (grp.items.some((i) => i.effectiveStatus === 'claimed')) {
        grp.effectiveStatus = 'claimed';
      } else {
        grp.effectiveStatus = 'expired';
      }
    }

    groups.sort((a, b) => b.latestDetectedAt - a.latestDetectedAt);
    return groups;
  }, [filtered, nowSec]);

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
            <span className="badge badge-storage mono">
              {stats.activeCount} mutasi • {stats.jobCount} server
            </span>
          </div>
          <p className="trade-panel-sub">
            Dikelompokkan per JobId agar beberapa mutasi dalam satu server tidak menumpuk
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

            <div className="search-wrap trade-search">
              <input
                type="search"
                placeholder="Cari mutasi, fruit, zona, worker, JobId..."
                autoComplete="off"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </div>

          {groupedServers.length === 0 ? (
            <div className="trade-empty">
              {signals.length === 0
                ? 'Belum ada sinyal mutasi dari Worker Script.'
                : 'Tidak ada server / mutasi yang cocok dengan filter.'}
            </div>
          ) : (
            <div className="trade-list">
              {groupedServers.map((group) => {
                const joinSnippet = `game:GetService("TeleportService"):TeleportToPlaceInstance(${group.placeId}, "${group.jobId}")`;
                return (
                  <article key={group.jobId} className="trade-row">
                    <div className="trade-row-main">
                      <div className="trade-row-top mono">
                        <span className="trade-chip">
                          Job: {group.jobId.slice(0, 12)}...
                        </span>
                        <span className="badge badge-storage">
                          {group.items.length} mutasi
                        </span>
                        {group.workers.map((wName) => (
                          <span key={wName} className="trade-chip">
                            {wName}
                          </span>
                        ))}
                        <span className="trade-chip">
                          {formatClock(group.latestDetectedAt * 1000)} (
                          {formatAgo(Math.max(0, now - group.latestDetectedAt * 1000))})
                        </span>
                        {group.effectiveStatus === 'active' ? (
                          <span className="trade-chip trade-chip-giant">
                            Sisa {formatRemainingSec(group.remSec)}
                          </span>
                        ) : (
                          <span className="trade-chip">
                            Status: {group.effectiveStatus.toUpperCase()}
                          </span>
                        )}
                      </div>

                      <div className="mut-group-items">
                        {group.items.map((item) => (
                          <div key={item.id} className="mut-item-row">
                            <span className="trade-chip trade-chip-mut">{item.mutation}</span>
                            {item.sizePercent > 0 && (
                              <span className="trade-chip trade-chip-giant mono">
                                Giant +{Math.round(item.sizePercent)}%
                              </span>
                            )}
                            <strong>{item.fruitName}</strong>
                            <span className="badge badge-storage mono">
                              Z{item.zone} • {item.zoneName}
                            </span>
                            <span className="mut-item-pos mono">
                              Pos: ({Math.round(item.position.x)}, {Math.round(item.position.y)},{' '}
                              {Math.round(item.position.z)})
                            </span>
                            {statusFilter === 'all' &&
                              item.effectiveStatus !== group.effectiveStatus && (
                                <span className="trade-chip mono">
                                  {item.effectiveStatus.toUpperCase()}
                                </span>
                              )}
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="trade-panel-actions">
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => void copyText(group.jobId, 'JobId')}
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
                      {group.activeIds.length > 0 && (
                        <>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => onUpdateStatuses(group.activeIds, 'claimed')}
                          >
                            Claim
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => onUpdateStatuses(group.activeIds, 'expired')}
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

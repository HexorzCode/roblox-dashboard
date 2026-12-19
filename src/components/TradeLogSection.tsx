'use client';

import { useMemo, useState } from 'react';
import { formatAgo, formatClock, formatNumber } from '@/lib/format';
import type { TradeRecord } from '@/types/dashboard';

interface TradeLogSectionProps {
  trades: TradeRecord[];
  now: number;
  hideUsernames: boolean;
  accountNumberMap: Map<string, number>;
  onClearTrades: () => void;
}

type TradeDirectionFilter = 'all' | 'received' | 'sent';

export default function TradeLogSection({
  trades,
  now,
  hideUsernames,
  accountNumberMap,
  onClearTrades,
}: TradeLogSectionProps) {
  const [dirFilter, setDirFilter] = useState<TradeDirectionFilter>('all');
  const [query, setQuery] = useState<string>('');
  const [collapsed, setCollapsed] = useState<boolean>(false);

  const stats = useMemo(() => {
    let receivedCount = 0;
    let sentCount = 0;
    let totalPoints = 0;
    let totalChocolate = 0;
    let totalFruits = 0;
    let totalMutated = 0;
    let totalGiant = 0;

    for (const tr of trades) {
      if (tr.direction === 'received') receivedCount++;
      else sentCount++;
      totalPoints += Number(tr.points) || 0;
      totalChocolate += Number(tr.chocolate) || 0;
      totalFruits += Number(tr.fruitCount) || 0;
      totalMutated += Number(tr.mutatedCount) || 0;
      totalGiant += Number(tr.giantCount) || 0;
    }

    return {
      receivedCount,
      sentCount,
      totalPoints,
      totalChocolate,
      totalFruits,
      totalMutated,
      totalGiant,
    };
  }, [trades]);

  const filteredTrades = useMemo(() => {
    const q = query.trim().toLowerCase();
    return trades.filter((tr) => {
      if (dirFilter !== 'all' && tr.direction !== dirFilter) return false;
      if (q) {
        const fruitText = (tr.fruits || [])
          .map((f) => `${f.name} ${f.mutation} ${f.giant > 0 ? `giant ${f.giant}%` : ''}`)
          .join(' ');
        const hay = `${tr.accountUsername} ${tr.partnerUsername} ${tr.source} ${fruitText}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [trades, dirFilter, query]);

  const maskName = (username: string, accountId?: string) => {
    if (!hideUsernames) return username;
    if (accountId && accountNumberMap.has(accountId)) {
      return `Akun #${accountNumberMap.get(accountId)}`;
    }
    return 'Hidden';
  };

  return (
    <section className="trade-panel" aria-label="Riwayat Trade Save Store">
      <div className="trade-panel-head">
        <div className="trade-panel-title-wrap">
          <div className="trade-panel-title-row">
            <h2>Riwayat Trade Save Store</h2>
            <span className="badge badge-storage mono">{trades.length} trade</span>
          </div>
          <p className="trade-panel-sub">
            Log otomatis barang (Fruit Mutasi/Giant, P Coin, Chocolate) yang masuk ke Save Store maupun dikirim dari Farm Auto Save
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
          {trades.length > 0 && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={onClearTrades}
            >
              Bersihkan Log
            </button>
          )}
        </div>
      </div>

      <div className="trade-summary-strip mono">
        <div className="trade-sum-pill">
          <span className="trade-sum-label">Save Store Masuk</span>
          <strong className="trade-sum-val">{formatNumber(stats.receivedCount)}x</strong>
        </div>
        <div className="trade-sum-pill">
          <span className="trade-sum-label">Farm Auto Save</span>
          <strong className="trade-sum-val">{formatNumber(stats.sentCount)}x</strong>
        </div>
        <div className="trade-sum-pill tp">
          <span className="trade-sum-label">Total P Ditrade</span>
          <strong className="trade-sum-val">{formatNumber(stats.totalPoints)} P</strong>
        </div>
        <div className="trade-sum-pill choc">
          <span className="trade-sum-label">Total Chocolate</span>
          <strong className="trade-sum-val">{formatNumber(stats.totalChocolate)}</strong>
        </div>
        <div className="trade-sum-pill fruit">
          <span className="trade-sum-label">Total Buah</span>
          <strong className="trade-sum-val">
            {formatNumber(stats.totalFruits)} ({stats.totalMutated} Mutasi • {stats.totalGiant} Giant)
          </strong>
        </div>
      </div>

      {!collapsed && (
        <>
          <div className="trade-toolbar">
            <div className="filter-group" role="tablist" aria-label="Filter Arah Trade">
              <button
                type="button"
                className={`filter-pill${dirFilter === 'all' ? ' active' : ''}`}
                onClick={() => setDirFilter('all')}
              >
                Semua <span className="pill-count">{trades.length}</span>
              </button>
              <button
                type="button"
                className={`filter-pill${dirFilter === 'received' ? ' active' : ''}`}
                onClick={() => setDirFilter('received')}
              >
                Save Store <span className="pill-count">{stats.receivedCount}</span>
              </button>
              <button
                type="button"
                className={`filter-pill${dirFilter === 'sent' ? ' active' : ''}`}
                onClick={() => setDirFilter('sent')}
              >
                Auto Save <span className="pill-count">{stats.sentCount}</span>
              </button>
            </div>

            <div className="search-wrap trade-search">
              <input
                type="search"
                placeholder="Cari akun, buah, atau mutasi..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </div>

          {filteredTrades.length === 0 ? (
            <div className="trade-empty">
              {trades.length === 0
                ? 'Belum ada transaksi Save Store tercatat. Saat akun Farm mengirim item ke akun Save Store, riwayatnya otomatis muncul di sini.'
                : 'Tidak ada trade yang cocok dengan filter / pencarian saat ini.'}
            </div>
          ) : (
            <div className="trade-list">
              {filteredTrades.slice(0, 60).map((tr) => {
                const fromName =
                  tr.direction === 'received'
                    ? maskName(tr.partnerUsername)
                    : maskName(tr.accountUsername, tr.accountId);
                const toName =
                  tr.direction === 'received'
                    ? maskName(tr.accountUsername, tr.accountId)
                    : maskName(tr.partnerUsername);
                const age = Math.max(0, now - tr.timestamp);

                return (
                  <div key={tr.id} className="trade-row">
                    <div className="trade-row-main">
                      <div className="trade-row-top">
                        <span
                          className={`badge ${
                            tr.direction === 'received' ? 'badge-storage' : 'badge-save'
                          }`}
                        >
                          {tr.direction === 'received' ? 'Save Store (Masuk)' : 'Auto Save (Keluar)'}
                        </span>
                        <span className="trade-route">
                          <strong className={hideUsernames ? 'username-masked' : ''}>{fromName}</strong>
                          <span className="trade-arrow">→</span>
                          <strong className={hideUsernames ? 'username-masked' : ''}>{toName}</strong>
                        </span>
                      </div>

                      <div className="trade-items-row">
                        {tr.points > 0 && (
                          <span className="trade-chip trade-chip-p mono">
                            +{formatNumber(tr.points)} P
                          </span>
                        )}
                        {tr.chocolate > 0 && (
                          <span className="trade-chip trade-chip-choc mono">
                            +{formatNumber(tr.chocolate)} Choc
                          </span>
                        )}
                        {(tr.fruits || []).map((fr, idx) => {
                          const hasMut = fr.mutation && fr.mutation.toLowerCase() !== 'normal';
                          const hasGiant = fr.giant >= 100;
                          return (
                            <span
                              key={`${tr.id}-f-${idx}`}
                              className={`trade-chip ${
                                hasMut
                                  ? 'trade-chip-mut'
                                  : hasGiant
                                    ? 'trade-chip-giant'
                                    : 'trade-chip-fruit'
                              }`}
                            >
                              {fr.name}
                              {hasMut ? ` [${fr.mutation}]` : ''}
                              {hasGiant ? ` Giant +${fr.giant}%` : ''}
                            </span>
                          );
                        })}
                        {(tr.fruits || []).length === 0 && tr.fruitCount > 0 && (
                          <span className="trade-chip trade-chip-fruit mono">
                            +{tr.fruitCount} Buah
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="trade-row-time mono">
                      <span>{formatClock(tr.timestamp)}</span>
                      <span className="trade-age">{formatAgo(age)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </section>
  );
}

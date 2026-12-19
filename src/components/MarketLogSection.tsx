'use client';

import { useMemo, useState } from 'react';
import { formatAgo, formatClock, formatNumber } from '@/lib/format';
import type { AccountRecord, MarketAction, MarketTransactionRecord } from '@/types/dashboard';

interface MarketLogSectionProps {
  accounts: AccountRecord[];
  marketTransactions: MarketTransactionRecord[];
  now: number;
  hideUsernames: boolean;
  accountNumberMap: Map<string, number>;
  onClearMarketTransactions: () => void;
}

type MarketFilter = 'all' | 'sold' | 'listed' | 'reprice' | 'timeout' | 'collected';

function getActionMeta(action: MarketAction): { label: string; badgeClass: string } {
  switch (action) {
    case 'sold':
      return { label: 'Terjual', badgeClass: 'badge-market-sold' };
    case 'listed':
      return { label: 'Dipasang', badgeClass: 'badge-market-listed' };
    case 'reprice':
      return { label: 'Reprice', badgeClass: 'badge-market-reprice' };
    case 'hidden_cancel':
      return { label: 'Cancel Hidden', badgeClass: 'badge-market-reprice' };
    case 'timeout':
      return { label: 'Timeout', badgeClass: 'badge-market-timeout' };
    case 'collected':
      return { label: 'Klaim', badgeClass: 'badge-market-collect' };
    case 'cancelled':
      return { label: 'Batal', badgeClass: 'badge-market-timeout' };
    case 'bought':
      return { label: 'Dibeli', badgeClass: 'badge-market-sold' };
    default:
      return { label: String(action), badgeClass: 'badge-market-listed' };
  }
}

export default function MarketLogSection({
  accounts,
  marketTransactions,
  now,
  hideUsernames,
  accountNumberMap,
  onClearMarketTransactions,
}: MarketLogSectionProps) {
  const [filter, setFilter] = useState<MarketFilter>('all');
  const [query, setQuery] = useState<string>('');
  const [collapsed, setCollapsed] = useState<boolean>(false);

  const stats = useMemo(() => {
    let listed = 0;
    let sold = 0;
    let revenue = 0;
    let reprice = 0;
    let timeout = 0;
    let collected = 0;

    for (const tx of marketTransactions) {
      if (tx.action === 'listed') listed++;
      else if (tx.action === 'sold') {
        sold++;
        revenue += Number(tx.price) || 0;
      } else if (tx.action === 'reprice' || tx.action === 'hidden_cancel') {
        reprice++;
      } else if (tx.action === 'timeout') {
        timeout++;
      } else if (tx.action === 'collected') {
        collected++;
      }
    }

    let liveOpenSlots = 0;
    let liveMaxSlots = 0;
    let activeMarketAccounts = 0;
    for (const acc of accounts) {
      if (acc.marketSummary) {
        activeMarketAccounts++;
        liveOpenSlots += Number(acc.marketSummary.openListings) || 0;
        liveMaxSlots += Number(acc.marketSummary.maxListings) || 10;
      }
    }

    return {
      listed,
      sold,
      revenue,
      reprice,
      timeout,
      collected,
      liveOpenSlots,
      liveMaxSlots,
      activeMarketAccounts,
    };
  }, [accounts, marketTransactions]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return marketTransactions.filter((tx) => {
      if (filter === 'sold' && tx.action !== 'sold') return false;
      if (filter === 'listed' && tx.action !== 'listed') return false;
      if (filter === 'reprice' && tx.action !== 'reprice' && tx.action !== 'hidden_cancel') {
        return false;
      }
      if (filter === 'timeout' && tx.action !== 'timeout' && tx.action !== 'cancelled') {
        return false;
      }
      if (filter === 'collected' && tx.action !== 'collected') return false;
      if (q) {
        const hay =
          `${tx.accountUsername} ${tx.fruitName} ${tx.mutation} ${tx.action} ${tx.note || ''} ${tx.giant > 0 ? `giant ${tx.giant}%` : ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [marketTransactions, filter, query]);

  const maskName = (username: string, accountId?: string) => {
    if (!hideUsernames) return username;
    if (accountId && accountNumberMap.has(accountId)) {
      return `Akun #${accountNumberMap.get(accountId)}`;
    }
    return 'Hidden';
  };

  return (
    <section className="trade-panel" aria-label="Riwayat Transaksi Market">
      <div className="trade-panel-head">
        <div className="trade-panel-title-wrap">
          <div className="trade-panel-title-row">
            <h2>Riwayat Transaksi Market</h2>
            <span className="badge badge-market-listed mono">
              {marketTransactions.length} log
            </span>
          </div>
          <p className="trade-panel-sub">
            Log otomatis AutoSell Market V2 (pasang harga terendah, terjual, cancel Hidden/reprice, timeout ganti fruit, dan klaim)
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
          {marketTransactions.length > 0 && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={onClearMarketTransactions}
            >
              Bersihkan Log
            </button>
          )}
        </div>
      </div>

      <div className="trade-summary-strip mono">
        <div className="trade-sum-pill">
          <span className="trade-sum-label">Dipasang</span>
          <strong className="trade-sum-val">{formatNumber(stats.listed)}x</strong>
        </div>
        <div className="trade-sum-pill fruit">
          <span className="trade-sum-label">Terjual</span>
          <strong className="trade-sum-val">{formatNumber(stats.sold)}x</strong>
        </div>
        <div className="trade-sum-pill tp">
          <span className="trade-sum-label">Pendapatan Market</span>
          <strong className="trade-sum-val">+{formatNumber(stats.revenue)} P</strong>
        </div>
        <div className="trade-sum-pill choc">
          <span className="trade-sum-label">Hidden / Reprice</span>
          <strong className="trade-sum-val">{formatNumber(stats.reprice)}x</strong>
        </div>
        <div className="trade-sum-pill">
          <span className="trade-sum-label">Timeout (Ganti)</span>
          <strong className="trade-sum-val">{formatNumber(stats.timeout)}x</strong>
        </div>
        <div className="trade-sum-pill">
          <span className="trade-sum-label">Slot Aktif (Live)</span>
          <strong className="trade-sum-val">
            {stats.activeMarketAccounts > 0
              ? `${stats.liveOpenSlots} / ${stats.liveMaxSlots}`
              : '-'}
          </strong>
        </div>
      </div>

      {!collapsed && (
        <>
          <div className="trade-toolbar">
            <div className="filter-group" role="tablist" aria-label="Filter Transaksi Market">
              <button
                type="button"
                className={`filter-pill${filter === 'all' ? ' active' : ''}`}
                onClick={() => setFilter('all')}
              >
                Semua <span className="pill-count">{marketTransactions.length}</span>
              </button>
              <button
                type="button"
                className={`filter-pill${filter === 'sold' ? ' active' : ''}`}
                onClick={() => setFilter('sold')}
              >
                Terjual <span className="pill-count">{stats.sold}</span>
              </button>
              <button
                type="button"
                className={`filter-pill${filter === 'listed' ? ' active' : ''}`}
                onClick={() => setFilter('listed')}
              >
                Dipasang <span className="pill-count">{stats.listed}</span>
              </button>
              <button
                type="button"
                className={`filter-pill${filter === 'reprice' ? ' active' : ''}`}
                onClick={() => setFilter('reprice')}
              >
                Hidden / Reprice <span className="pill-count">{stats.reprice}</span>
              </button>
              <button
                type="button"
                className={`filter-pill${filter === 'timeout' ? ' active' : ''}`}
                onClick={() => setFilter('timeout')}
              >
                Timeout <span className="pill-count">{stats.timeout}</span>
              </button>
              <button
                type="button"
                className={`filter-pill${filter === 'collected' ? ' active' : ''}`}
                onClick={() => setFilter('collected')}
              >
                Klaim <span className="pill-count">{stats.collected}</span>
              </button>
            </div>

            <div className="search-wrap trade-search">
              <input
                type="search"
                placeholder="Cari akun, buah, mutasi, atau catatan..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </div>

          {filteredItems.length === 0 ? (
            <div className="trade-empty">
              {marketTransactions.length === 0
                ? 'Belum ada transaksi Market tercatat. Saat akun menjalankan AutoSell Market (Tab #2 atau autosell.luau), log otomatis muncul di sini.'
                : 'Tidak ada log transaksi Market yang cocok dengan filter / pencarian saat ini.'}
            </div>
          ) : (
            <div className="trade-list">
              {filteredItems.slice(0, 80).map((tx) => {
                const meta = getActionMeta(tx.action);
                const hasMut = tx.mutation && tx.mutation.toLowerCase() !== 'normal';
                const hasGiant = tx.giant >= 100;
                const age = Math.max(0, now - tx.timestamp);
                const pricePrefix = tx.action === 'sold' ? '+' : '';
                const curLabel = tx.currency === 'Points' ? 'P' : tx.currency;

                return (
                  <div key={tx.id} className="trade-row">
                    <div className="trade-row-main">
                      <div className="trade-row-top">
                        <span className={`badge ${meta.badgeClass}`}>{meta.label}</span>
                        <strong className={hideUsernames ? 'username-masked' : ''}>
                          {maskName(tx.accountUsername, tx.accountId)}
                        </strong>
                        {tx.note && <span className="trade-arrow">• {tx.note}</span>}
                      </div>

                      <div className="trade-items-row">
                        {tx.price > 0 && (
                          <span className="trade-chip trade-chip-p mono">
                            {pricePrefix}
                            {formatNumber(tx.price)} {curLabel}
                          </span>
                        )}
                        {tx.marketLowest != null && tx.marketLowest > 0 && (
                          <span className="trade-chip trade-chip-info mono">
                            Termurah: {formatNumber(tx.marketLowest)} {curLabel}
                          </span>
                        )}
                        <span
                          className={`trade-chip ${
                            hasMut
                              ? 'trade-chip-mut'
                              : hasGiant
                                ? 'trade-chip-giant'
                                : 'trade-chip-fruit'
                          }`}
                        >
                          {tx.fruitName}
                          {hasMut ? ` [${tx.mutation}]` : ''}
                          {hasGiant ? ` Giant +${tx.giant}%` : ''}
                        </span>
                        {tx.ahead != null && tx.ahead > 0 && (
                          <span className="trade-chip trade-chip-choc mono">
                            {tx.ahead} lebih murah
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="trade-row-time mono">
                      <span>{formatClock(tx.timestamp)}</span>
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

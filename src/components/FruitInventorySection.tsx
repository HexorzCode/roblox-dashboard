'use client';

import { useMemo, useState } from 'react';
import { formatNumber } from '@/lib/format';
import type { AccountRecord } from '@/types/dashboard';

interface FruitInventorySectionProps {
  accounts: AccountRecord[];
  hideUsernames: boolean;
  accountNumberMap: Map<string, number>;
}

type RoleFilter = 'all' | 'storage' | 'farm';
type ViewMode = 'mutations' | 'accounts';

const MUTATION_RANK: Record<string, number> = {
  glitched: 15,
  divine: 14,
  astral: 13,
  void: 12,
  cosmic: 11,
  galaxy: 10,
  rainbow: 9,
  prism: 8,
  diamond: 7,
  choco: 6,
  chocolate: 6,
  golden: 5,
  gold: 5,
  silver: 4,
  emerald: 3,
  ruby: 3,
  shiny: 2,
  normal: 0,
};

export function getMutationTierClass(mutation: string): string {
  const m = mutation.trim().toLowerCase();
  if (m === 'glitched') return 'mut-glitched';
  if (m === 'divine') return 'mut-divine';
  if (m === 'astral') return 'mut-astral';
  if (m === 'void') return 'mut-void';
  if (m === 'cosmic' || m === 'galaxy') return 'mut-cosmic';
  if (m === 'rainbow' || m === 'prism') return 'mut-rainbow';
  if (m === 'choco' || m === 'chocolate') return 'mut-choco';
  if (m === 'golden' || m === 'gold') return 'mut-gold';
  if (m === 'normal') return 'mut-normal';
  return 'mut-other';
}

export function getMutationRank(mutation: string): number {
  const m = mutation.trim().toLowerCase();
  return MUTATION_RANK[m] ?? 1;
}

interface AggregatedMutation {
  mutation: string;
  key: string;
  count: number;
  giantCount: number;
  isNormal: boolean;
  holders: Array<{
    accountId: string;
    username: string;
    role?: string;
    count: number;
    giantCount: number;
  }>;
  fruits: Array<{ name: string; count: number }>;
}

export default function FruitInventorySection({
  accounts,
  hideUsernames,
  accountNumberMap,
}: FruitInventorySectionProps) {
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all');
  const [viewMode, setViewMode] = useState<ViewMode>('mutations');
  const [showNormal, setShowNormal] = useState<boolean>(false);
  const [query, setQuery] = useState<string>('');
  const [collapsed, setCollapsed] = useState<boolean>(false);
  const [expandedMutation, setExpandedMutation] = useState<string | null>(null);

  const maskName = (username: string, accountId: string) => {
    if (!hideUsernames) return username;
    if (accountNumberMap.has(accountId)) {
      return `Akun #${accountNumberMap.get(accountId)}`;
    }
    return 'Hidden';
  };

  const accountsWithInventory = useMemo(() => {
    return accounts.filter((acc) => {
      if (!acc.fruitInventory || acc.fruitInventory.entries.length === 0) return false;
      if (roleFilter === 'storage' && acc.role !== 'storage') return false;
      if (roleFilter === 'farm' && acc.role === 'storage') return false;
      return true;
    });
  }, [accounts, roleFilter]);

  const aggregated = useMemo(() => {
    const mutMap = new Map<
      string,
      {
        mutation: string;
        count: number;
        giantCount: number;
        holders: Map<
          string,
          { accountId: string; username: string; role?: string; count: number; giantCount: number }
        >;
        fruits: Map<string, number>;
      }
    >();

    let totalFruits = 0;
    let totalMutated = 0;
    let totalGiant = 0;

    for (const acc of accountsWithInventory) {
      const inv = acc.fruitInventory;
      if (!inv) continue;
      totalFruits += inv.total || 0;
      totalMutated += inv.mutatedTotal || 0;
      totalGiant += inv.giantTotal || 0;

      for (const entry of inv.entries) {
        if (!entry || entry.count <= 0) continue;
        const mutName = entry.mutation || 'Normal';
        const key = mutName.toLowerCase();
        let rec = mutMap.get(key);
        if (!rec) {
          rec = {
            mutation: mutName,
            count: 0,
            giantCount: 0,
            holders: new Map(),
            fruits: new Map(),
          };
          mutMap.set(key, rec);
        }
        rec.count += entry.count;
        rec.giantCount += entry.giantCount || 0;

        const existingHolder = rec.holders.get(acc.id);
        if (existingHolder) {
          existingHolder.count += entry.count;
          existingHolder.giantCount += entry.giantCount || 0;
        } else {
          rec.holders.set(acc.id, {
            accountId: acc.id,
            username: acc.username,
            role: acc.role,
            count: entry.count,
            giantCount: entry.giantCount || 0,
          });
        }

        if (entry.fruits) {
          for (const [fName, fCnt] of Object.entries(entry.fruits)) {
            rec.fruits.set(fName, (rec.fruits.get(fName) || 0) + fCnt);
          }
        }
      }
    }

    const mutations: AggregatedMutation[] = Array.from(mutMap.entries())
      .map(([key, rec]) => ({
        mutation: rec.mutation,
        key,
        count: rec.count,
        giantCount: rec.giantCount,
        isNormal: key === 'normal',
        holders: Array.from(rec.holders.values()).sort(
          (a, b) => b.count - a.count || a.username.localeCompare(b.username)
        ),
        fruits: Array.from(rec.fruits.entries())
          .map(([name, count]) => ({ name, count }))
          .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
      }))
      .sort((a, b) => {
        const ra = getMutationRank(a.mutation);
        const rb = getMutationRank(b.mutation);
        if (ra !== rb) return rb - ra;
        if (b.count !== a.count) return b.count - a.count;
        return a.mutation.localeCompare(b.mutation);
      });

    const uniqueMutatedTypes = mutations.filter((m) => !m.isNormal).length;

    return {
      totalFruits,
      totalMutated,
      totalGiant,
      uniqueMutatedTypes,
      mutations,
    };
  }, [accountsWithInventory]);

  const filteredMutations = useMemo(() => {
    const q = query.trim().toLowerCase();
    return aggregated.mutations.filter((m) => {
      if (!showNormal && m.isNormal) return false;
      if (q) {
        const fruitHay = m.fruits.map((f) => f.name).join(' ');
        const holderHay = m.holders.map((h) => h.username).join(' ');
        const hay = `${m.mutation} ${fruitHay} ${holderHay}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [aggregated.mutations, showNormal, query]);

  const filteredAccounts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return accountsWithInventory
      .filter((acc) => {
        const inv = acc.fruitInventory;
        if (!inv) return false;
        const visibleEntries = inv.entries.filter(
          (e) => showNormal || e.mutation.toLowerCase() !== 'normal'
        );
        if (visibleEntries.length === 0 && !showNormal) return false;
        if (q) {
          const mutHay = inv.entries
            .map((e) => `${e.mutation} ${Object.keys(e.fruits || {}).join(' ')}`)
            .join(' ');
          const hay = `${acc.username} ${acc.displayName} ${mutHay}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const am = a.fruitInventory?.mutatedTotal || 0;
        const bm = b.fruitInventory?.mutatedTotal || 0;
        if (bm !== am) return bm - am;
        return (b.fruitInventory?.total || 0) - (a.fruitInventory?.total || 0);
      });
  }, [accountsWithInventory, showNormal, query]);

  return (
    <section className="inv-panel" aria-label="Inventory Fruit & Mutasi">
      <div className="trade-panel-head">
        <div className="trade-panel-title-wrap">
          <div className="trade-panel-title-row">
            <h2>Inventory Fruit &amp; Mutasi</h2>
            <span className="badge badge-mut mono">
              {aggregated.uniqueMutatedTypes} mutasi • {formatNumber(aggregated.totalMutated)} buah
            </span>
          </div>
          <p className="trade-panel-sub">
            Ringkasan jumlah buah dan mutasi di backpack / karakter dari seluruh akun yang melapor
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
        </div>
      </div>

      <div className="trade-summary-strip mono">
        <div className="trade-sum-pill fruit">
          <span className="trade-sum-label">Total Buah</span>
          <strong className="trade-sum-val">{formatNumber(aggregated.totalFruits)}</strong>
        </div>
        <div className="trade-sum-pill inv-mut">
          <span className="trade-sum-label">Buah Bermutasi</span>
          <strong className="trade-sum-val">{formatNumber(aggregated.totalMutated)}</strong>
        </div>
        <div className="trade-sum-pill choc">
          <span className="trade-sum-label">Buah Giant</span>
          <strong className="trade-sum-val">{formatNumber(aggregated.totalGiant)}</strong>
        </div>
        <div className="trade-sum-pill tp">
          <span className="trade-sum-label">Jenis Mutasi</span>
          <strong className="trade-sum-val">{aggregated.uniqueMutatedTypes} jenis</strong>
        </div>
        <div className="trade-sum-pill">
          <span className="trade-sum-label">Akun Melapor</span>
          <strong className="trade-sum-val">{accountsWithInventory.length} akun</strong>
        </div>
      </div>

      {!collapsed && (
        <>
          <div className="inv-toolbar">
            <div className="inv-toolbar-left">
              <div className="filter-group" role="tablist" aria-label="Filter Role Akun">
                <button
                  type="button"
                  className={`filter-pill${roleFilter === 'all' ? ' active' : ''}`}
                  onClick={() => setRoleFilter('all')}
                >
                  Semua
                </button>
                <button
                  type="button"
                  className={`filter-pill${roleFilter === 'storage' ? ' active' : ''}`}
                  onClick={() => setRoleFilter('storage')}
                >
                  Save Store
                </button>
                <button
                  type="button"
                  className={`filter-pill${roleFilter === 'farm' ? ' active' : ''}`}
                  onClick={() => setRoleFilter('farm')}
                >
                  Farm
                </button>
              </div>

              <div className="filter-group" role="tablist" aria-label="Mode Tampilan Inventory">
                <button
                  type="button"
                  className={`filter-pill${viewMode === 'mutations' ? ' active' : ''}`}
                  onClick={() => setViewMode('mutations')}
                >
                  Ringkasan Mutasi
                </button>
                <button
                  type="button"
                  className={`filter-pill${viewMode === 'accounts' ? ' active' : ''}`}
                  onClick={() => setViewMode('accounts')}
                >
                  Per Akun
                </button>
              </div>

              <button
                type="button"
                className={`btn btn-ghost btn-sm${showNormal ? ' btn-active' : ''}`}
                aria-pressed={showNormal}
                onClick={() => setShowNormal((v) => !v)}
              >
                Normal: {showNormal ? 'Tampil' : 'Sembunyi'}
              </button>
            </div>

            <div className="search-wrap trade-search">
              <input
                type="search"
                placeholder="Cari mutasi, nama buah, atau akun..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </div>

          {accountsWithInventory.length === 0 ? (
            <div className="trade-empty">
              Belum ada data <code>fruitInventory</code> dari script Roblox. Salin script Lua terbaru dari tombol{' '}
              <strong>Copy Script Lua</strong> agar setiap akun otomatis mengirim jumlah buah &amp; mutasinya.
            </div>
          ) : viewMode === 'mutations' ? (
            filteredMutations.length === 0 ? (
              <div className="trade-empty">
                Tidak ada mutasi yang cocok dengan filter saat ini.
                {!showNormal && aggregated.totalFruits > 0 && ' Coba aktifkan tombol "Normal".'}
              </div>
            ) : (
              <div className="inv-grid">
                {filteredMutations.map((item) => {
                  const tierClass = getMutationTierClass(item.mutation);
                  const isExpanded = expandedMutation === item.key;
                  const topFruits = item.fruits.slice(0, 3);

                  return (
                    <article
                      key={item.key}
                      className={`inv-mut-card ${tierClass}${isExpanded ? ' is-expanded' : ''}`}
                      onClick={() =>
                        setExpandedMutation((prev) => (prev === item.key ? null : item.key))
                      }
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setExpandedMutation((prev) => (prev === item.key ? null : item.key));
                        }
                      }}
                    >
                      <div className="inv-mut-top">
                        <span className={`inv-mut-badge ${tierClass}`}>{item.mutation}</span>
                        <span className="inv-mut-holders-count mono">
                          {item.holders.length} akun
                        </span>
                      </div>

                      <div className="inv-mut-count-row mono">
                        <strong className="inv-mut-count">{formatNumber(item.count)}</strong>
                        <span className="inv-mut-unit">buah</span>
                        {item.giantCount > 0 && (
                          <span className="trade-chip trade-chip-giant mono">
                            Giant {item.giantCount}
                          </span>
                        )}
                      </div>

                      {topFruits.length > 0 && (
                        <div className="inv-mut-fruits">
                          {topFruits.map((f) => (
                            <span key={f.name} className="inv-fruit-tag mono">
                              {f.name} ×{f.count}
                            </span>
                          ))}
                          {item.fruits.length > topFruits.length && (
                            <span className="inv-fruit-tag mono">
                              +{item.fruits.length - topFruits.length} lain
                            </span>
                          )}
                        </div>
                      )}

                      {isExpanded && (
                        <div className="inv-holders">
                          <div className="inv-holders-title">Rincian per Akun</div>
                          {item.holders.map((h) => (
                            <div key={h.accountId} className="inv-holder-row mono">
                              <span className={hideUsernames ? 'username-masked' : ''}>
                                {maskName(h.username, h.accountId)}
                                {h.role === 'storage' ? ' [Storage]' : ''}
                              </span>
                              <span>
                                <strong>{formatNumber(h.count)}</strong>
                                {h.giantCount > 0 ? ` (${h.giantCount}G)` : ''}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )
          ) : filteredAccounts.length === 0 ? (
            <div className="trade-empty">Tidak ada akun dengan inventory yang cocok filter.</div>
          ) : (
            <div className="inv-account-list">
              {filteredAccounts.map((acc) => {
                const inv = acc.fruitInventory!;
                const entries = inv.entries
                  .filter((e) => showNormal || e.mutation.toLowerCase() !== 'normal')
                  .slice()
                  .sort((a, b) => {
                    const ra = getMutationRank(a.mutation);
                    const rb = getMutationRank(b.mutation);
                    if (ra !== rb) return rb - ra;
                    return b.count - a.count;
                  });

                return (
                  <div key={acc.id} className="inv-account-row">
                    <div className="inv-account-head">
                      <strong className={hideUsernames ? 'username-masked' : ''}>
                        {maskName(acc.username, acc.id)}
                      </strong>
                      {acc.role === 'storage' && (
                        <span className="badge badge-storage">Save Store</span>
                      )}
                      {acc.role === 'farm' && <span className="badge badge-save">Farm</span>}
                      <span className="inv-account-meta mono">
                        Total: {formatNumber(inv.total)} • Mutasi: {formatNumber(inv.mutatedTotal)}
                        {inv.giantTotal > 0 ? ` • Giant: ${formatNumber(inv.giantTotal)}` : ''}
                      </span>
                    </div>
                    <div className="trade-items-row">
                      {entries.map((entry) => (
                        <span
                          key={entry.mutation}
                          className={`inv-mut-chip mono ${getMutationTierClass(entry.mutation)}`}
                        >
                          {entry.mutation} ×{formatNumber(entry.count)}
                          {entry.giantCount > 0 ? ` (${entry.giantCount}G)` : ''}
                        </span>
                      ))}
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

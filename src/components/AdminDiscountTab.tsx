'use client';

import { useCallback, useEffect, useState } from 'react';

type PlanId = '3d' | '7d' | '30d';
type CurrencyCode = 'IDR' | 'USD' | 'MYR' | 'SGD' | 'PHP' | 'THB' | 'EUR' | 'GBP';

interface DiscountConfig {
  enabled: boolean;
  label: string;
  percent: number;
  plans: PlanId[];
  startsAt: number | null;
  expiresAt: number | null;
  updatedAt: number;
}

interface DiscountApiResp {
  ok?: boolean;
  discount?: DiscountConfig;
  rates?: Record<CurrencyCode, number>;
  rateSource?: string;
  discordConfigured?: boolean;
  discordRefresh?: { ok: boolean; mode?: string; error?: string } | null;
  error?: string;
}

const CURRENCIES: CurrencyCode[] = ['IDR', 'USD', 'MYR', 'SGD', 'PHP', 'THB', 'EUR', 'GBP'];
const PLAN_BASE: Record<PlanId, { label: string; idr: number; usd: number }> = {
  '3d': { label: '3 Day', idr: 10000, usd: 1 },
  '7d': { label: '7 Day', idr: 20000, usd: 1.5 },
  '30d': { label: '30 Day', idr: 50000, usd: 3 },
};
const PRESETS = [10, 15, 20, 25, 30, 50];

function fmtAmount(cur: CurrencyCode, amount: number): string {
  switch (cur) {
    case 'IDR':
      return `Rp${Math.round(amount).toLocaleString('id-ID')}`;
    case 'USD':
      return `$${amount.toFixed(2)}`;
    case 'MYR':
      return `RM${amount.toFixed(2)}`;
    case 'SGD':
      return `S$${amount.toFixed(2)}`;
    case 'PHP':
      return `PHP ${Math.round(amount).toLocaleString('en-US')}`;
    case 'THB':
      return `THB ${Math.round(amount).toLocaleString('en-US')}`;
    case 'EUR':
      return `€${amount.toFixed(2)}`;
    case 'GBP':
      return `£${amount.toFixed(2)}`;
  }
}

function calcPreview(
  planId: PlanId,
  cur: CurrencyCode,
  rates: Record<CurrencyCode, number> | null,
  enabled: boolean,
  percent: number,
  plans: PlanId[]
): { orig: number; final: number; active: boolean } {
  const base = PLAN_BASE[planId];
  const rate = rates?.[cur] || 1;
  let orig: number;
  if (cur === 'IDR') orig = base.idr;
  else if (cur === 'USD') orig = base.usd;
  else if (cur === 'PHP' || cur === 'THB') orig = Math.round(base.usd * rate);
  else orig = Math.round((base.usd * rate + 1e-9) * 100) / 100;

  if (!enabled || percent <= 0 || !plans.includes(planId)) {
    return { orig, final: orig, active: false };
  }
  const mult = 1 - percent / 100;
  let final: number;
  if (cur === 'IDR') final = Math.max(1000, Math.round((orig * mult) / 500) * 500);
  else if (cur === 'PHP' || cur === 'THB') final = Math.max(1, Math.round(orig * mult));
  else final = Math.max(0.5, Math.round((orig * mult + 1e-9) * 100) / 100);
  return { orig, final, active: final < orig };
}

export default function AdminDiscountTab({
  onNotice,
}: {
  onNotice: (msg: string, kind: 'ok' | 'err') => void;
}) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [label, setLabel] = useState('Special Promo');
  const [percent, setPercent] = useState(20);
  const [plans, setPlans] = useState<PlanId[]>(['3d', '7d', '30d']);
  const [expiryMode, setExpiryMode] = useState<'none' | '24h' | '3d' | '7d' | 'keep'>('none');
  const [currentExpiry, setCurrentExpiry] = useState<number | null>(null);
  const [rates, setRates] = useState<Record<CurrencyCode, number> | null>(null);
  const [rateSource, setRateSource] = useState('live');
  const [discordConfigured, setDiscordConfigured] = useState(false);

  const loadDiscount = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/vip/discount', { cache: 'no-store' });
      const data = (await res.json()) as DiscountApiResp;
      if (!res.ok || !data.ok) {
        onNotice(data.error || 'Failed to load discount settings.', 'err');
        return;
      }
      if (data.discount) {
        setEnabled(data.discount.enabled);
        setLabel(data.discount.label || 'Special Promo');
        setPercent(data.discount.percent || 20);
        setPlans(data.discount.plans?.length ? data.discount.plans : ['3d', '7d', '30d']);
        setCurrentExpiry(data.discount.expiresAt || null);
        setExpiryMode(data.discount.expiresAt ? 'keep' : 'none');
      }
      setRates(data.rates || null);
      setRateSource(data.rateSource || 'live');
      setDiscordConfigured(Boolean(data.discordConfigured));
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Network error.', 'err');
    } finally {
      setLoading(false);
    }
  }, [onNotice]);

  useEffect(() => {
    void loadDiscount();
  }, [loadDiscount]);

  function togglePlan(id: PlanId) {
    setPlans((prev) => {
      if (prev.includes(id)) {
        const next = prev.filter((p) => p !== id);
        return next.length > 0 ? next : prev;
      }
      return [...prev, id];
    });
  }

  function resolveExpiresAt(): number | null {
    const now = Date.now();
    if (expiryMode === 'none') return null;
    if (expiryMode === '24h') return now + 24 * 3600 * 1000;
    if (expiryMode === '3d') return now + 3 * 24 * 3600 * 1000;
    if (expiryMode === '7d') return now + 7 * 24 * 3600 * 1000;
    return currentExpiry;
  }

  async function saveDiscount(nextEnabled: boolean, refreshDiscordPanel: boolean) {
    setSaving(true);
    try {
      const res = await fetch('/api/admin/vip/discount', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: nextEnabled,
          label: label.trim() || 'Special Promo',
          percent: nextEnabled ? Math.min(90, Math.max(1, Number(percent) || 0)) : 0,
          plans,
          expiresAt: nextEnabled ? resolveExpiresAt() : null,
          refreshDiscordPanel,
        }),
      });
      const data = (await res.json()) as DiscountApiResp;
      if (!res.ok || !data.ok) {
        onNotice(data.error || 'Failed to save discount.', 'err');
        return;
      }
      if (data.discount) {
        setEnabled(data.discount.enabled);
        setPercent(data.discount.percent || percent);
        setCurrentExpiry(data.discount.expiresAt || null);
        setExpiryMode(data.discount.expiresAt ? 'keep' : 'none');
      }
      let msg = nextEnabled
        ? `Discount saved (${data.discount?.percent}% OFF — ${data.discount?.label}).`
        : 'Discount disabled. Prices reverted to standard rates.';
      if (refreshDiscordPanel) {
        if (data.discordRefresh?.ok) {
          msg += ` Discord #buy-premium panel ${data.discordRefresh.mode} immediately.`;
        } else if (data.discordRefresh && !data.discordRefresh.ok) {
          onNotice(`${msg} Discord instant sync warning: ${data.discordRefresh.error}`, 'err');
          return;
        }
      } else {
        msg += ' #buy-premium panel will auto-sync via HEXABOT within ~30s (and auto-revert when expired/disabled).';
      }
      onNotice(msg, 'ok');
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Network error.', 'err');
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <div className="kx-card">Loading discount settings...</div>;
  }

  const isExpired = Boolean(enabled && currentExpiry && Date.now() > currentExpiry);
  const pillClass = isExpired ? 'kx-pill-warn' : enabled ? 'kx-pill-ok' : 'kx-pill-muted';
  const pillText = isExpired
    ? 'EXPIRED (Normal Prices)'
    : enabled
      ? `ACTIVE: ${percent}% OFF`
      : 'OFF';

  return (
    <section className="kx-stack">
      <div className="kx-grid-2">
        <div className="kx-card">
          <div className="kx-panel-head">
            <h2 className="kx-section-title" style={{ marginBottom: 0 }}>
              Premium Discount Control
            </h2>
            <span className={pillClass}>{pillText}</span>
          </div>

          <label className="kx-check" style={{ marginTop: 14 }}>
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            <span>Enable Premium discount across checkout & Discord</span>
          </label>

          <div className="kx-form-grid">
            <label className="kx-field">
              <span>Promo Label</span>
              <input
                type="text"
                className="kx-input"
                maxLength={60}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g. Weekend Flash Sale"
              />
            </label>
            <label className="kx-field">
              <span>Expiration</span>
              <select
                className="kx-input"
                value={expiryMode}
                onChange={(e) =>
                  setExpiryMode(e.target.value as 'none' | '24h' | '3d' | '7d' | 'keep')
                }
              >
                <option value="none">No Expiry (Manual Off)</option>
                <option value="24h">24 Hours from now</option>
                <option value="3d">3 Days from now</option>
                <option value="7d">7 Days from now</option>
                {currentExpiry && (
                  <option value="keep">
                    Keep Current ({new Date(currentExpiry).toLocaleString('id-ID')})
                  </option>
                )}
              </select>
            </label>
          </div>

          <label className="kx-field" style={{ marginTop: 12 }}>
            <span>Discount Percent ({percent}%)</span>
            <div className="kx-slider-row">
              <input
                type="range"
                min={1}
                max={90}
                value={Math.max(1, Math.min(90, percent || 1))}
                onChange={(e) => setPercent(Number(e.target.value))}
                style={{ flex: 1 }}
              />
              <input
                type="number"
                min={1}
                max={90}
                className="kx-input"
                style={{ width: 82 }}
                value={percent}
                onChange={(e) => setPercent(Math.min(90, Math.max(0, Number(e.target.value) || 0)))}
              />
            </div>
          </label>

          <div className="kx-preset-row">
            {PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                className={`kx-btn-xs ${percent === p ? 'kx-btn-xs-active' : ''}`}
                onClick={() => {
                  setPercent(p);
                  setEnabled(true);
                }}
              >
                {p}% OFF
              </button>
            ))}
          </div>

          <div className="kx-field" style={{ marginTop: 14 }}>
            <span>Applies To Plans</span>
            <div className="kx-preset-row">
              {(['3d', '7d', '30d'] as PlanId[]).map((id) => (
                <label key={id} className="kx-check" style={{ margin: 0 }}>
                  <input
                    type="checkbox"
                    checked={plans.includes(id)}
                    onChange={() => togglePlan(id)}
                  />
                  <span>{PLAN_BASE[id].label}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="kx-row-actions" style={{ marginTop: 16 }}>
            <button
              type="button"
              className="kx-btn kx-btn-primary"
              disabled={saving}
              onClick={() => void saveDiscount(enabled, discordConfigured)}
            >
              {saving ? 'Saving...' : 'Save Discount'}
            </button>
            <button
              type="button"
              className="kx-btn kx-btn-secondary"
              disabled={saving || !discordConfigured}
              title={
                discordConfigured
                  ? 'Save and immediately edit #buy-premium embed'
                  : 'Set DISCORD_BOT_TOKEN in Vercel to enable live Discord sync'
              }
              onClick={() => void saveDiscount(enabled, true)}
            >
              Save & Update #buy-premium
            </button>
            {enabled && (
              <button
                type="button"
                className="kx-btn kx-btn-danger"
                disabled={saving}
                onClick={() => void saveDiscount(false, discordConfigured)}
              >
                Disable
              </button>
            )}
          </div>
        </div>

        <div className="kx-card">
          <div className="kx-panel-head">
            <h2 className="kx-section-title" style={{ marginBottom: 0 }}>
              Live Sync Info
            </h2>
            <span className="kx-pill-muted">FX: {rateSource.toUpperCase()}</span>
          </div>
          <div className="kx-env-list" style={{ marginTop: 12 }}>
            <div className="kx-env-item">
              <span>Checkout API (`/api/vip/orders`)</span>
              <span className="kx-pill-ok">Auto-Applies</span>
            </div>
            <div className="kx-env-item">
              <span>Rates API (`/api/vip/rates`)</span>
              <span className="kx-pill-ok">Live</span>
            </div>
            <div className="kx-env-item">
              <span>Discord Bot Live Panel Sync</span>
              <span className="kx-pill-ok">
                {discordConfigured ? 'Instant + 30s Auto-Revert' : 'VPS Bot Auto-Sync (~30s)'}
              </span>
            </div>
            <div className="kx-env-item">
              <span>IDR Rounding Rule</span>
              <span className="mono" style={{ fontSize: 12 }}>
                Nearest Rp500 (min Rp1.000)
              </span>
            </div>
          </div>
          <p className="kx-subtitle" style={{ marginTop: 14, lineHeight: 1.5 }}>
            Discounts apply automatically to every new checkout order (including IDR unique
            nominal generation and all USD-linked currencies). Existing pending orders keep the
            price at creation time.
          </p>
        </div>
      </div>

      <div className="kx-card">
        <h2 className="kx-section-title">Real-Time Multi-Currency Price Preview</h2>
        <div className="kx-table-wrap">
          <table className="kx-table">
            <thead>
              <tr>
                <th>Currency</th>
                <th>3 Day</th>
                <th>7 Day</th>
                <th>30 Day (Best Value)</th>
              </tr>
            </thead>
            <tbody>
              {CURRENCIES.map((cur) => (
                <tr key={cur}>
                  <td className="mono">
                    <strong>{cur}</strong>
                  </td>
                  {(['3d', '7d', '30d'] as PlanId[]).map((pid) => {
                    const p = calcPreview(pid, cur, rates, enabled, percent, plans);
                    return (
                      <td key={pid} className="mono">
                        {p.active ? (
                          <span>
                            <span className="kx-strike">{fmtAmount(cur, p.orig)}</span>{' '}
                            <strong className="kx-green">{fmtAmount(cur, p.final)}</strong>
                          </span>
                        ) : (
                          <span>{fmtAmount(cur, p.final)}</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

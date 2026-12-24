'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { VipOrderRecord } from '@/lib/vip-store';

type OrderFilter = 'all' | 'pending' | 'paid' | 'expired';

function fmtDate(ms: number | null | undefined): string {
  if (!ms) return '—';
  return new Date(ms).toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function AdminOrdersTab({
  onNotice,
}: {
  onNotice: (msg: string, kind: 'ok' | 'err') => void;
}) {
  const [orders, setOrders] = useState<VipOrderRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<OrderFilter>('all');
  const [busyCode, setBusyCode] = useState<string | null>(null);

  // Test delivery simulator
  const [testUserId, setTestUserId] = useState('');
  const [testPlan, setTestPlan] = useState<'3d' | '7d' | '30d'>('3d');
  const [testCurrency, setTestCurrency] = useState('IDR');
  const [testTtl, setTestTtl] = useState('1');
  const [testing, setTesting] = useState(false);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/vip/orders', { cache: 'no-store' });
      const data = (await res.json()) as { ok?: boolean; orders?: VipOrderRecord[]; error?: string };
      if (!res.ok || !data.ok) {
        onNotice(data.error || 'Failed to load VIP orders.', 'err');
        return;
      }
      setOrders(data.orders || []);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Network error.', 'err');
    } finally {
      setLoading(false);
    }
  }, [onNotice]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  async function handleConfirm(orderCode: string) {
    setBusyCode(orderCode);
    try {
      const res = await fetch('/api/admin/vip/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'confirm', orderCode }),
      });
      const data = (await res.json()) as { ok?: boolean; alreadyPaid?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        onNotice(data.error || `Failed to confirm ${orderCode}.`, 'err');
        return;
      }
      onNotice(
        data.alreadyPaid
          ? `Order ${orderCode} was already paid.`
          : `Order ${orderCode} confirmed! Key queued for automatic Discord DM delivery.`,
        'ok'
      );
      await loadOrders();
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Network error.', 'err');
    } finally {
      setBusyCode(null);
    }
  }

  async function handleTestDelivery(e: React.FormEvent) {
    e.preventDefault();
    if (!testUserId.trim()) {
      onNotice('Enter a target Discord User ID.', 'err');
      return;
    }
    setTesting(true);
    try {
      const res = await fetch('/api/admin/vip/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'test-delivery',
          planId: testPlan,
          currency: testCurrency,
          discordUserId: testUserId.trim(),
          ttlHours: Number(testTtl) || 1,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        order?: VipOrderRecord;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.order) {
        onNotice(data.error || 'Failed to trigger test delivery.', 'err');
        return;
      }
      onNotice(
        `Test order ${data.order.orderCode} fulfilled! VPS bot will DM the [TEST] key within 10 seconds.`,
        'ok'
      );
      await loadOrders();
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Network error.', 'err');
    } finally {
      setTesting(false);
    }
  }

  const filtered = useMemo(() => {
    if (filter === 'all') return orders;
    return orders.filter((o) => o.status === filter);
  }, [orders, filter]);

  return (
    <section className="kx-stack">
      <form className="kx-card" onSubmit={handleTestDelivery}>
        <h2 className="kx-section-title">Simulate Auto-Delivery Test ([TEST] Key)</h2>
        <div className="kx-form-grid">
          <label className="kx-field">
            <span>Discord User ID</span>
            <input
              type="text"
              className="kx-input mono"
              placeholder="e.g. 911950875130486784"
              value={testUserId}
              onChange={(e) => setTestUserId(e.target.value)}
              required
            />
          </label>
          <label className="kx-field">
            <span>Plan</span>
            <select
              className="kx-input"
              value={testPlan}
              onChange={(e) => setTestPlan(e.target.value as '3d' | '7d' | '30d')}
            >
              <option value="3d">Premium 3 Day</option>
              <option value="7d">Premium 7 Day</option>
              <option value="30d">Premium 30 Day</option>
            </select>
          </label>
          <label className="kx-field">
            <span>Currency</span>
            <select
              className="kx-input"
              value={testCurrency}
              onChange={(e) => setTestCurrency(e.target.value)}
            >
              {['IDR', 'USD', 'MYR', 'SGD', 'PHP', 'THB', 'EUR', 'GBP'].map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="kx-field">
            <span>Test Key TTL (hours)</span>
            <input
              type="number"
              min={1}
              max={24}
              className="kx-input"
              value={testTtl}
              onChange={(e) => setTestTtl(e.target.value)}
            />
          </label>
        </div>
        <div className="kx-row-actions" style={{ marginTop: 12 }}>
          <button type="submit" className="kx-btn kx-btn-primary" disabled={testing}>
            {testing ? 'Sending...' : 'Trigger Test Auto-Delivery'}
          </button>
          <button
            type="button"
            className="kx-btn kx-btn-secondary"
            disabled={loading}
            onClick={() => void loadOrders()}
          >
            Refresh Orders
          </button>
        </div>
      </form>

      <div className="kx-card">
        <div className="kx-toolbar">
          <div className="kx-tabs">
            {(['all', 'pending', 'paid', 'expired'] as OrderFilter[]).map((tab) => (
              <button
                key={tab}
                type="button"
                className={`kx-tab ${filter === tab ? 'active' : ''}`}
                onClick={() => setFilter(tab)}
              >
                {tab.toUpperCase()}
              </button>
            ))}
          </div>
          <span className="kx-subtitle">{filtered.length} order(s)</span>
        </div>

        <div className="kx-table-wrap">
          <table className="kx-table">
            <thead>
              <tr>
                <th>Order Code</th>
                <th>Buyer</th>
                <th>Plan</th>
                <th>Amount</th>
                <th>Status</th>
                <th>Delivery</th>
                <th>Created</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={8} className="kx-empty">
                    Loading orders...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="kx-empty">
                    No VIP orders found.
                  </td>
                </tr>
              ) : (
                filtered.map((o) => (
                  <tr key={o.orderCode}>
                    <td className="mono">
                      <strong>{o.orderCode}</strong>
                      {o.isTest && (
                        <span className="kx-pill-warn" style={{ marginLeft: 6 }}>
                          TEST
                        </span>
                      )}
                    </td>
                    <td>
                      <div>{o.discordUsername}</div>
                      <small className="mono" style={{ color: 'var(--muted)' }}>
                        {o.discordUserId}
                      </small>
                    </td>
                    <td>{o.planLabel}</td>
                    <td className="mono">
                      {o.expectedFormatted || `Rp${o.amountIdr.toLocaleString('id-ID')}`}
                      {o.discountPercent ? (
                        <span className="kx-pill-ok" style={{ marginLeft: 6 }}>
                          -{o.discountPercent}%
                        </span>
                      ) : null}
                    </td>
                    <td>
                      <span
                        className={
                          o.status === 'paid'
                            ? 'kx-pill-ok'
                            : o.status === 'pending'
                              ? 'kx-pill-warn'
                              : 'kx-pill-muted'
                        }
                      >
                        {o.status.toUpperCase()}
                      </span>
                    </td>
                    <td>
                      {o.status === 'paid' ? (
                        <span className={o.deliveredAt ? 'kx-pill-ok' : 'kx-pill-warn'}>
                          {o.deliveredAt ? 'Delivered' : 'Queued'}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td>{fmtDate(o.createdAt)}</td>
                    <td>
                      {o.status !== 'paid' ? (
                        <button
                          type="button"
                          className="kx-btn-xs kx-btn-xs-success"
                          disabled={busyCode === o.orderCode}
                          onClick={() => void handleConfirm(o.orderCode)}
                        >
                          {busyCode === o.orderCode ? 'Confirming...' : 'Confirm & Issue Key'}
                        </button>
                      ) : (
                        <span className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>
                          {o.issuedKey ? `${o.issuedKey.slice(0, 9)}...` : 'Paid'}
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

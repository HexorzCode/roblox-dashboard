'use client';

import { useState } from 'react';

interface DashboardLoginProps {
  configured: boolean;
}

export default function DashboardLogin({ configured }: DashboardLoginProps) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/key/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error || 'Password admin salah.');
        return;
      }
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghubungi server.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="kx-shell">
      <form className="kx-card kx-center-card" onSubmit={handleSubmit}>
        <div className="kx-badge-row">
          <div className="kx-logo">HB</div>
          <div>
            <h1 className="kx-title">AFK Monitor — Private Access</h1>
            <p className="kx-subtitle">Login admin diperlukan untuk melihat akun & transaksi</p>
          </div>
        </div>

        {!configured && (
          <div className="kx-alert kx-alert-error">
            Set <code>KEY_ADMIN_PASSWORD</code> di environment variables terlebih dahulu agar dashboard bisa diakses.
          </div>
        )}

        {error && <div className="kx-alert kx-alert-error">{error}</div>}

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
          disabled={loading || !configured}
        >
          {loading ? 'Memverifikasi...' : 'Buka Dashboard'}
        </button>
      </form>
    </main>
  );
}

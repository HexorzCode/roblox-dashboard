'use client';

import { useState } from 'react';

interface Props {
  ttlHours: number;
  lootlabsConfigured: boolean;
}

export default function KeyGetClient({ ttlHours, lootlabsConfigured }: Props) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleStart() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/key/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = (await res.json()) as { redirectUrl?: string; error?: string };
      if (!res.ok || !data.redirectUrl) {
        setError(data.error || 'Failed to start key session. Please try again.');
        setLoading(false);
        return;
      }
      window.location.href = data.redirectUrl;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error.');
      setLoading(false);
    }
  }

  return (
    <main className="kx-shell">
      <div className="kx-card kx-center-card">
        <div className="kx-badge-row">
          <div className="kx-logo">H2</div>
          <div>
            <h1 className="kx-title">HexaHub V2 Key System</h1>
            <p className="kx-subtitle">Chop a Tree and Grow an Egg • Free Access</p>
          </div>
        </div>

        <div className="kx-info-box">
          <div className="kx-info-item">
            <span className="kx-info-label">Key Duration</span>
            <span className="kx-info-value">{ttlHours} Hours</span>
          </div>
          <div className="kx-info-item">
            <span className="kx-info-label">Binding</span>
            <span className="kx-info-value">1 Device (HWID)</span>
          </div>
          <div className="kx-info-item">
            <span className="kx-info-label">Provider</span>
            <span className="kx-info-value">
              {lootlabsConfigured ? 'LootLabs' : 'Dev Mode'}
            </span>
          </div>
        </div>

        <ol className="kx-steps">
          <li>Click <strong>Get Free Key ({ttlHours}h)</strong> below.</li>
          <li>Complete the quick checkpoint task on LootLabs.</li>
          <li>Return automatically to claim your key and paste it into the loader.</li>
        </ol>

        {error && <div className="kx-alert kx-alert-error">{error}</div>}

        <button
          type="button"
          className="kx-btn kx-btn-primary kx-btn-block"
          onClick={handleStart}
          disabled={loading}
        >
          {loading ? 'Preparing checkpoint...' : `Get Free Key (${ttlHours}h)`}
        </button>

        <p className="kx-footnote">
          Keys automatically expire after {ttlHours} hours. Need a permanent VIP key without ads?
          Contact the HexaHub V2 admin.
        </p>
      </div>
    </main>
  );
}

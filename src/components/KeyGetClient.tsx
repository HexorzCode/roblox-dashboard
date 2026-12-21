'use client';

import { useState } from 'react';

interface Props {
  ttlHours: number;
  lootlabsConfigured: boolean;
}

export default function KeyGetClient({ ttlHours, lootlabsConfigured }: Props) {
  const [loading, setLoading] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const [redirectUrl, setRedirectUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleStart() {
    setLoading(true);
    setRedirecting(false);
    setRedirectUrl(null);
    setError(null);

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 12000);

    try {
      const res = await fetch('/api/key/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => ({}))) as {
        redirectUrl?: string;
        error?: string;
      };
      if (!res.ok || !data.redirectUrl) {
        setError(data.error || `Failed to start key session (HTTP ${res.status}).`);
        setLoading(false);
        return;
      }

      setRedirectUrl(data.redirectUrl);
      setRedirecting(true);
      window.location.assign(data.redirectUrl);

      // If browser stays on this page (slow LootLabs / ISP block / popup intercept), unlock UI + show fallback link
      window.setTimeout(() => {
        setLoading(false);
      }, 3500);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setError('Request timed out (12s). Please check your connection and try again.');
      } else {
        setError(err instanceof Error ? err.message : 'Network error.');
      }
      setLoading(false);
    } finally {
      window.clearTimeout(timer);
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

        {redirectUrl && (
          <div className="kx-alert kx-alert-info">
            Checkpoint ready. If you are not redirected automatically (or if <code>loot-link.com</code> is blocked by your ISP, try a VPN/1.1.1.1 DNS),{' '}
            <a
              href={redirectUrl}
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: '#fff', fontWeight: 700, textDecoration: 'underline' }}
            >
              click here to open LootLabs
            </a>
            .
          </div>
        )}

        <button
          type="button"
          className="kx-btn kx-btn-primary kx-btn-block"
          onClick={handleStart}
          disabled={loading}
        >
          {loading
            ? redirecting
              ? 'Redirecting to LootLabs...'
              : 'Preparing checkpoint...'
            : `Get Free Key (${ttlHours}h)`}
        </button>

        <p className="kx-footnote">
          Keys automatically expire after {ttlHours} hours. Need a permanent VIP key without ads?
          Contact the HexaHub V2 admin.
        </p>
      </div>
    </main>
  );
}

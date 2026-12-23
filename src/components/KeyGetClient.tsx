'use client';

import { useState } from 'react';

const DISCORD_INVITE_URL = 'https://discord.gg/GY64DXP6dz';
const YOUTUBE_CHANNEL_URL = 'https://www.youtube.com/@Hexablox187';
const DIRECT_LINKS = [
  'https://uplcm.com/4/12550227',
  'https://uplcm.com/4/12549467',
];

interface Props {
  ttlHours: number;
  lootlabsConfigured: boolean;
}

export default function KeyGetClient({ ttlHours, lootlabsConfigured }: Props) {
  const [directLinkStep, setDirectLinkStep] = useState(0);
  const [loading, setLoading] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const [redirectUrl, setRedirectUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleStart() {
    if (directLinkStep < DIRECT_LINKS.length) {
      const targetUrl = DIRECT_LINKS[directLinkStep];
      setDirectLinkStep((prev) => prev + 1);
      window.open(targetUrl, '_blank', 'noopener,noreferrer');
      return;
    }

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

        <div className="kx-social-section">
          <div className="kx-social-divider">
            <span>Community &amp; Guides</span>
          </div>
          <div className="kx-social-grid">
            <a
              href={DISCORD_INVITE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="kx-social-card kx-social-discord"
            >
              <span className="kx-social-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
                  <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028 14.09 14.09 0 0 0 1.226-1.994.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
                </svg>
              </span>
              <span className="kx-social-meta">
                <span className="kx-social-title">Discord Server</span>
                <span className="kx-social-sub">Support, updates &amp; VIP</span>
              </span>
            </a>

            <a
              href={YOUTUBE_CHANNEL_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="kx-social-card kx-social-youtube"
            >
              <span className="kx-social-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
                  <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
                </svg>
              </span>
              <span className="kx-social-meta">
                <span className="kx-social-title">YouTube</span>
                <span className="kx-social-sub">@Hexablox187</span>
              </span>
            </a>
          </div>
        </div>

        <p className="kx-footnote">
          Keys automatically expire after {ttlHours} hours. Need a permanent VIP key without ads?{' '}
          <a
            href={DISCORD_INVITE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="kx-footnote-link"
          >
            Join our Discord
          </a>{' '}
          to contact the HexaHub V2 admin.
        </p>
      </div>
    </main>
  );
}

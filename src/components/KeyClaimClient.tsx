'use client';

import { useCallback, useEffect, useState } from 'react';

interface Props {
  sid: string;
  token: string;
}

function formatRemaining(expiresAt: number | null): string {
  if (expiresAt === null) return 'Permanent (Premium)';
  const diffSec = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
  const h = Math.floor(diffSec / 3600);
  const m = Math.floor((diffSec % 3600) / 60);
  const s = diffSec % 60;
  return `${h}h ${m}m ${s}s`;
}

export default function KeyClaimClient({ sid, token }: Props) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [claimedKey, setClaimedKey] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [countdown, setCountdown] = useState('');

  const attemptClaim = useCallback(async () => {
    if (!sid || !token) {
      setError('Invalid claim link. Please start again from the Get Key page.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/key/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sid, token }),
      });
      const data = (await res.json()) as {
        key?: string;
        expiresAt?: number | null;
        error?: string;
      };
      if (!res.ok || !data.key) {
        setError(data.error || 'Could not claim key yet.');
        setLoading(false);
        return;
      }
      setClaimedKey(data.key);
      setExpiresAt(data.expiresAt ?? null);
      setCountdown(formatRemaining(data.expiresAt ?? null));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error.');
    } finally {
      setLoading(false);
    }
  }, [sid, token]);

  useEffect(() => {
    void attemptClaim();
  }, [attemptClaim]);

  useEffect(() => {
    if (!claimedKey || expiresAt === null) return;
    const id = window.setInterval(() => {
      setCountdown(formatRemaining(expiresAt));
    }, 1000);
    return () => window.clearInterval(id);
  }, [claimedKey, expiresAt]);

  async function handleCopy() {
    if (!claimedKey) return;
    try {
      await navigator.clipboard.writeText(claimedKey);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <main className="kx-shell">
      <div className="kx-card kx-center-card">
        <div className="kx-badge-row">
          <div className="kx-logo">H2</div>
          <div>
            <h1 className="kx-title">Claim Your Key</h1>
            <p className="kx-subtitle">HexaHub V2 License Generator</p>
          </div>
        </div>

        {loading && <div className="kx-alert kx-alert-info">Verifying checkpoint...</div>}

        {!loading && error && (
          <>
            <div className="kx-alert kx-alert-error">{error}</div>
            <div className="kx-row-actions">
              <button
                type="button"
                className="kx-btn kx-btn-secondary"
                onClick={attemptClaim}
              >
                Retry Verification
              </button>
              <a className="kx-btn kx-btn-primary" href="/key">
                Back to Get Key
              </a>
            </div>
          </>
        )}

        {!loading && claimedKey && (
          <>
            <div className="kx-alert kx-alert-success">
              Your HexaHub V2 key is ready! Paste it into the Roblox loader.
            </div>
            <div className="kx-key-display mono">{claimedKey}</div>
            <div className="kx-info-box">
              <div className="kx-info-item">
                <span className="kx-info-label">Remaining Time</span>
                <span className="kx-info-value mono">{countdown}</span>
              </div>
              <div className="kx-info-item">
                <span className="kx-info-label">Expires At</span>
                <span className="kx-info-value">
                  {expiresAt ? new Date(expiresAt).toLocaleString() : 'Never'}
                </span>
              </div>
            </div>
            <div className="kx-row-actions">
              <button
                type="button"
                className="kx-btn kx-btn-primary kx-btn-block"
                onClick={handleCopy}
              >
                {copied ? 'Copied!' : 'Copy Key'}
              </button>
            </div>
            <p className="kx-footnote">
              This key binds to the first device (HWID) that validates it. Do not share it.
            </p>
          </>
        )}
      </div>
    </main>
  );
}

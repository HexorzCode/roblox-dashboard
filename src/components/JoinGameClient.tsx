'use client';

import { useEffect, useState } from 'react';

interface JoinGameClientProps {
  placeId: string;
  jobId: string;
}

export default function JoinGameClient({ placeId, jobId }: JoinGameClientProps) {
  const [copied, setCopied] = useState<'job' | 'lua' | null>(null);
  const hasJob = jobId.length > 0;

  const deepLink = hasJob
    ? `roblox://experiences/start?placeId=${encodeURIComponent(placeId)}&gameInstanceId=${encodeURIComponent(jobId)}`
    : `roblox://experiences/start?placeId=${encodeURIComponent(placeId)}`;
  const webUrl = `https://www.roblox.com/games/${encodeURIComponent(placeId)}`;
  const teleportLua = hasJob
    ? `game:GetService("TeleportService"):TeleportToPlaceInstance(${placeId}, "${jobId}")`
    : `game:GetService("TeleportService"):Teleport(${placeId})`;

  useEffect(() => {
    if (!placeId) return;
    const timer = window.setTimeout(() => {
      try {
        window.location.href = deepLink;
      } catch {
        // user can click the Join Server button manually
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [placeId, deepLink]);

  const handleCopy = async (text: string, kind: 'job' | 'lua') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      window.setTimeout(() => setCopied((cur) => (cur === kind ? null : cur)), 1800);
    } catch {
      setCopied(null);
    }
  };

  return (
    <main
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px',
        background: 'radial-gradient(circle at top, #17192d 0%, #0b0d17 65%)',
        color: '#f1f5f9',
        fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '460px',
          background: 'rgba(18, 22, 38, 0.92)',
          border: '1px solid rgba(139, 92, 246, 0.35)',
          borderRadius: '16px',
          padding: '28px',
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.5)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '18px' }}>
          <div
            style={{
              width: '38px',
              height: '38px',
              borderRadius: '10px',
              background: 'linear-gradient(135deg, #7c3aed, #3b82f6)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 800,
              fontSize: '18px',
              color: '#fff',
            }}
          >
            H
          </div>
          <div>
            <h1 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: '#f8fafc' }}>
              Join Roblox Server
            </h1>
            <p style={{ margin: '2px 0 0', fontSize: '12px', color: '#94a3b8' }}>
              Launching Roblox client automatically...
            </p>
          </div>
        </div>

        <div
          style={{
            background: 'rgba(10, 13, 24, 0.8)',
            border: '1px solid rgba(148, 163, 184, 0.16)',
            borderRadius: '10px',
            padding: '14px',
            marginBottom: '18px',
            fontSize: '13px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: hasJob ? '10px' : '0' }}>
            <span style={{ color: '#94a3b8' }}>PlaceId</span>
            <code style={{ color: '#e2e8f0', fontWeight: 600 }}>{placeId}</code>
          </div>
          {hasJob ? (
            <div>
              <span style={{ color: '#94a3b8', display: 'block', marginBottom: '4px' }}>JobId</span>
              <code
                style={{
                  display: 'block',
                  wordBreak: 'break-all',
                  color: '#c4b5fd',
                  fontSize: '12px',
                  lineHeight: 1.4,
                }}
              >
                {jobId}
              </code>
            </div>
          ) : (
            <p style={{ margin: '8px 0 0', fontSize: '12px', color: '#fbbf24' }}>
              No specific JobId provided — opening the game page.
            </p>
          )}
        </div>

        <a
          href={deepLink}
          style={{
            display: 'block',
            width: '100%',
            boxSizing: 'border-box',
            textAlign: 'center',
            padding: '12px 16px',
            borderRadius: '10px',
            background: 'linear-gradient(135deg, #7c3aed, #6366f1)',
            color: '#ffffff',
            fontWeight: 700,
            fontSize: '14px',
            textDecoration: 'none',
            marginBottom: '10px',
          }}
        >
          Join Server in Roblox
        </a>

        <div style={{ display: 'grid', gridTemplateColumns: hasJob ? '1fr 1fr' : '1fr', gap: '8px', marginBottom: '10px' }}>
          {hasJob && (
            <button
              type="button"
              onClick={() => void handleCopy(jobId, 'job')}
              style={{
                padding: '10px 12px',
                borderRadius: '9px',
                border: '1px solid rgba(148, 163, 184, 0.25)',
                background: 'rgba(30, 41, 59, 0.75)',
                color: copied === 'job' ? '#4ade80' : '#e2e8f0',
                fontWeight: 600,
                fontSize: '12px',
                cursor: 'pointer',
              }}
            >
              {copied === 'job' ? 'Copied JobId!' : 'Copy JobId'}
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleCopy(teleportLua, 'lua')}
            style={{
              padding: '10px 12px',
              borderRadius: '9px',
              border: '1px solid rgba(148, 163, 184, 0.25)',
              background: 'rgba(30, 41, 59, 0.75)',
              color: copied === 'lua' ? '#4ade80' : '#e2e8f0',
              fontWeight: 600,
              fontSize: '12px',
              cursor: 'pointer',
            }}
          >
            {copied === 'lua' ? 'Copied Script!' : 'Copy Teleport Script'}
          </button>
        </div>

        <a
          href={webUrl}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            display: 'block',
            textAlign: 'center',
            padding: '9px 12px',
            borderRadius: '9px',
            color: '#94a3b8',
            fontSize: '12px',
            textDecoration: 'none',
            border: '1px solid rgba(148, 163, 184, 0.14)',
          }}
        >
          Open on Roblox Web
        </a>
      </div>
    </main>
  );
}

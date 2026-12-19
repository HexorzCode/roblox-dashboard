'use client';

import { useEffect, useState } from 'react';
import type { ServerInfo } from '@/types/dashboard';

interface ScriptModalProps {
  open: boolean;
  onClose: () => void;
  onToast: (msg: string) => void;
}

function fallbackCopyText(text: string): boolean {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  document.body.removeChild(ta);
  return copied;
}

export default function ScriptModal({ open, onClose, onToast }: ScriptModalProps) {
  const [reportUrl, setReportUrl] = useState('http://127.0.0.1:3456/api/report');
  const [scriptContent, setScriptContent] = useState('');
  const [loadingScript, setLoadingScript] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState('');

  useEffect(() => {
    if (!open) return;
    setCopyFeedback('');

    let cancelled = false;

    async function loadData() {
      try {
        const infoRes = await fetch('/api/info');
        const info = (await infoRes.json()) as Partial<ServerInfo>;
        if (!cancelled) {
          if (info?.isCloud && info.reportPublicUrl) {
            setReportUrl(info.reportPublicUrl);
          } else if (info && Array.isArray(info.reportLanUrls) && info.reportLanUrls.length > 0) {
            setReportUrl(info.reportLanUrls[0]);
          } else {
            setReportUrl(info?.reportPublicUrl || `${window.location.origin}/api/report`);
          }
        }
      } catch {
        if (!cancelled) {
          setReportUrl(`${window.location.origin}/api/report`);
        }
      }

      if (!scriptContent) {
        setLoadingScript(true);
        try {
          const res = await fetch('/api/script');
          const text = await res.text();
          if (!cancelled) {
            setScriptContent(text);
          }
        } catch {
          if (!cancelled) {
            setScriptContent('Gagal memuat script dari server.');
          }
        } finally {
          if (!cancelled) {
            setLoadingScript(false);
          }
        }
      }
    }

    loadData();

    return () => {
      cancelled = true;
    };
  }, [open, scriptContent]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose]);

  const handleCopy = async () => {
    let textToCopy = scriptContent;
    if (!textToCopy) {
      try {
        const res = await fetch('/api/script');
        textToCopy = await res.text();
        setScriptContent(textToCopy);
      } catch {
        setCopyFeedback('Gagal memuat script dari server.');
        return;
      }
    }

    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopyFeedback('Berhasil disalin ke clipboard!');
      onToast('Script Lua disalin ke clipboard');
    } catch {
      if (fallbackCopyText(textToCopy)) {
        setCopyFeedback('Berhasil disalin ke clipboard!');
        onToast('Script Lua disalin ke clipboard');
      } else {
        setCopyFeedback('Gagal menyalin otomatis, silakan block manual.');
      }
    }
  };

  return (
    <div
      id="script-modal"
      className={`modal${open ? '' : ' hidden'}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
    >
      <div className="modal-backdrop" id="modal-backdrop" onClick={onClose} />
      <div className="modal-card">
        <div className="modal-header">
          <div>
            <h2 id="modal-title">Script Luau Headless + Dashboard Reporter</h2>
            <p className="modal-sub">
              Mengirim <code>TimePoints</code>, <code>Chocolate</code> &amp; <code>Fruit Inventory</code> ke{' '}
              <code id="modal-report-url">{reportUrl}</code> setiap 15 detik.
            </p>
          </div>
          <button
            id="btn-close-modal"
            className="btn-icon"
            type="button"
            aria-label="Tutup"
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <div className="modal-body">
          <pre id="script-preview" className="code-box">
            {loadingScript && !scriptContent
              ? 'Memuat script...'
              : scriptContent || 'Memuat script...'}
          </pre>
        </div>
        <div className="modal-footer">
          <span id="copy-feedback" className="copy-feedback">
            {copyFeedback}
          </span>
          <button
            id="btn-copy-script"
            className="btn btn-primary"
            type="button"
            onClick={handleCopy}
          >
            Copy ke Clipboard
          </button>
        </div>
      </div>
    </div>
  );
}

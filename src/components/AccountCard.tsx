'use client';

import { getMutationRank, getMutationTierClass } from '@/components/FruitInventorySection';
import {
  calcRatePerHour,
  formatAgo,
  formatDuration,
  formatNumber,
  formatSigned,
  getAccountStatus,
  getStatNum,
} from '@/lib/format';
import type { AccountRecord, HistorySample } from '@/types/dashboard';

interface AccountCardProps {
  account: AccountRecord;
  now: number;
  offlineTimeoutSec: number;
  displayIndex: number;
  hideUsernames: boolean;
  onDelete: (id: string) => void;
}

function Sparkline({ history, statKey }: { history: HistorySample[]; statKey: string }) {
  const pts = (Array.isArray(history) ? history : [])
    .map((h) => Number(h[statKey]))
    .filter((v) => Number.isFinite(v));

  if (pts.length < 2) {
    return (
      <svg className="spark-svg" viewBox="0 0 240 36" preserveAspectRatio="none">
        <line
          x1="0"
          y1="18"
          x2="240"
          y2="18"
          stroke="rgba(168,85,247,0.35)"
          strokeWidth="2"
          strokeDasharray="4 4"
        />
      </svg>
    );
  }

  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = max - min || 1;
  const w = 240;
  const h = 36;
  const pad = 4;

  const coords = pts.map((val, idx) => {
    const x = (idx / (pts.length - 1)) * w;
    const y = h - pad - ((val - min) / span) * (h - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const areaCoords = `0,${h} ${coords.join(' ')} ${w},${h}`;

  return (
    <svg className="spark-svg" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
      <polygon points={areaCoords} fill="rgba(168,85,247,0.16)" />
      <polyline
        points={coords.join(' ')}
        fill="none"
        stroke="#a855f7"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function AccountCard({
  account,
  now,
  offlineTimeoutSec,
  displayIndex,
  hideUsernames,
  onDelete,
}: AccountCardProps) {
  const st = getAccountStatus(account, now, offlineTimeoutSec);
  const tpCurr = getStatNum(account, 'TimePoints', 'current');
  const tpDelta = getStatNum(account, 'TimePoints', 'delta');
  const tpGain = getStatNum(account, 'TimePoints', 'sessionGain');
  const tpRate = calcRatePerHour(account, 'TimePoints');

  const chCurr = getStatNum(account, 'Chocolate', 'current');
  const chDelta = getStatNum(account, 'Chocolate', 'delta');
  const chGain = getStatNum(account, 'Chocolate', 'sessionGain');

  const extraKeys = Object.keys(account.stats || {}).filter(
    (k) => k !== 'TimePoints' && k !== 'Chocolate'
  );

  const statusDotClass =
    st.state === 'online'
      ? 'status-online'
      : st.state === 'stale'
        ? 'status-stale'
        : 'status-offline';

  const statusBadgeClass =
    st.state === 'online'
      ? 'badge-online'
      : st.state === 'stale'
        ? 'badge-stale'
        : 'badge-offline';

  const shownUsername = hideUsernames ? `Akun #${displayIndex}` : account.username;
  const usernameTitle = hideUsernames ? 'Username disembunyikan' : account.username;
  const usernameClass = hideUsernames ? 'username username-masked' : 'username';

  return (
    <article
      className={`account-card ${st.state === 'offline' ? 'is-offline' : ''}`}
      data-id={account.id}
    >
      <div className="card-head">
        <div className="user-info">
          <div className="user-title-row">
            <span className={`status-dot ${statusDotClass}`} />
            <span className={usernameClass} title={usernameTitle}>
              {shownUsername}
            </span>
          </div>
          <div className="badges-row">
            <span className={`badge ${statusBadgeClass}`}>{st.label}</span>
            {account.role === 'storage' && (
              <span className="badge badge-storage">Save Store</span>
            )}
            {account.role === 'farm' && (
              <span className="badge badge-save">Farm</span>
            )}
            {(account.tradesReceived || 0) > 0 && (
              <span className="badge badge-online mono">Masuk: {account.tradesReceived}x</span>
            )}
            {(account.tradesSent || 0) > 0 && (
              <span className="badge badge-save mono">Save: {account.tradesSent}x</span>
            )}
            <span className="badge badge-headless">
              {account.headless ? 'Headless' : 'Visible'}
            </span>
            <span className="badge mono">{account.fpsCap || 15} FPS</span>
          </div>
        </div>
        <button
          className="btn-icon btn-delete"
          type="button"
          title="Hapus akun ini"
          onClick={() => onDelete(account.id)}
        >
          ×
        </button>
      </div>

      <div className="stats-pair">
        <div className="stat-box tp">
          <div className="stat-name">TimePoints (P)</div>
          <div className="stat-val mono">{formatNumber(tpCurr)}</div>
          <div className="stat-meta mono">
            <span>
              Delta:{' '}
              <strong className={tpDelta > 0 ? 'gain-pos' : ''}>
                {formatSigned(tpDelta)}
              </strong>{' '}
              • Sesi:{' '}
              <strong className={tpGain > 0 ? 'gain-pos' : ''}>
                {formatSigned(tpGain)}
              </strong>
            </span>
            <span>Est: {formatNumber(tpRate)} P/jam</span>
          </div>
        </div>

        <div className="stat-box choc">
          <div className="stat-name">Chocolate</div>
          <div className="stat-val mono">{formatNumber(chCurr)}</div>
          <div className="stat-meta mono">
            <span>
              Delta:{' '}
              <strong className={chDelta > 0 ? 'gain-pos' : ''}>
                {formatSigned(chDelta)}
              </strong>
            </span>
            <span>
              Sesi:{' '}
              <strong className={chGain > 0 ? 'gain-pos' : ''}>
                {formatSigned(chGain)}
              </strong>
            </span>
          </div>
        </div>
      </div>

      {extraKeys.length > 0 && (
        <div className="extra-stats">
          {extraKeys.map((k) => {
            const val = account.stats[k] ? account.stats[k].current : '-';
            return (
              <span key={k} className="badge mono">
                {k}: {String(val)}
              </span>
            );
          })}
        </div>
      )}

      {account.fruitInventory && account.fruitInventory.total > 0 && (
        <div className="card-fruit-inv">
          <div className="card-fruit-inv-head">
            <span>Inventory Fruit</span>
            <span className="mono">
              {formatNumber(account.fruitInventory.total)} total
              {account.fruitInventory.mutatedTotal > 0
                ? ` • ${formatNumber(account.fruitInventory.mutatedTotal)} mutasi`
                : ''}
            </span>
          </div>
          <div className="card-fruit-inv-chips">
            {(() => {
              const sorted = account.fruitInventory.entries
                .slice()
                .sort((a, b) => {
                  const ra = getMutationRank(a.mutation);
                  const rb = getMutationRank(b.mutation);
                  if (ra !== rb) return rb - ra;
                  return b.count - a.count;
                });
              const shown = sorted.slice(0, 4);
              const rest = sorted.length - shown.length;
              return (
                <>
                  {shown.map((e) => (
                    <span
                      key={e.mutation}
                      className={`inv-mut-chip mono ${getMutationTierClass(e.mutation)}`}
                    >
                      {e.mutation} ×{formatNumber(e.count)}
                    </span>
                  ))}
                  {rest > 0 && <span className="inv-fruit-tag mono">+{rest} lain</span>}
                </>
              );
            })()}
          </div>
        </div>
      )}

      <div className="spark-wrap">
        <div className="spark-header">
          <span>Tren TimePoints</span>
          <span className="mono">{(account.history && account.history.length) || 0} sampel</span>
        </div>
        <Sparkline history={account.history} statKey="TimePoints" />
      </div>

      <div className="card-foot mono">
        <span>Uptime: {formatDuration(account.uptimeSec)}</span>
        <span className={st.state === 'offline' ? 'last-update-off' : ''}>
          {st.state === 'offline'
            ? `OFF (${formatAgo(st.age)})`
            : `Update: ${formatAgo(st.age)}`}
        </span>
      </div>
    </article>
  );
}

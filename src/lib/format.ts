import type { AccountRecord, AccountStatus } from '@/types/dashboard';

export interface OverallTrendPoint {
  t: number;
  value: number;
}

export function formatNumber(n: number): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '0';
  return n.toLocaleString('id-ID');
}

const COMPACT_SUFFIXES = [
  '',
  'K',
  'M',
  'B',
  'T',
  'Qa',
  'Qi',
  'Sx',
  'Sp',
  'Oc',
  'No',
  'Dc',
  'Ud',
  'Dd',
  'Td',
  'Qad',
  'Qid',
  'Sxd',
  'Spd',
  'Ocd',
  'Nod',
  'Vg',
  'Uvg',
  'Dvg',
];

export function formatCompactNumber(n: number): string {
  if (typeof n !== 'number' || !Number.isFinite(n) || n === 0) return '0';
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  if (abs < 10_000) {
    return sign + Math.round(abs).toLocaleString('en-US');
  }
  const tier = Math.floor(Math.log10(abs) / 3);
  if (tier >= COMPACT_SUFFIXES.length) {
    return sign + abs.toExponential(2).replace('+', '');
  }
  const scaled = abs / 10 ** (tier * 3);
  const formatted = scaled
    .toFixed(scaled >= 100 ? 1 : 2)
    .replace(/\.?0+$/, '');
  return `${sign}${formatted}${COMPACT_SUFFIXES[tier]}`;
}

export function formatSigned(n: number): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '0';
  if (n > 0) return '+' + formatNumber(n);
  return formatNumber(n);
}

export function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return [h, m, rem].map((v) => String(v).padStart(2, '0')).join(':');
}

export function formatAgo(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 60) return `${sec} dtk lalu`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} mnt lalu`;
  const hr = Math.floor(min / 60);
  return `${hr} jam ${min % 60} mnt lalu`;
}

export function formatClock(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function getAccountStatus(
  acc: AccountRecord,
  now: number,
  offlineTimeoutSec: number
): AccountStatus {
  const age = Math.max(0, now - (acc.lastSeen || 0));
  const timeoutMs = offlineTimeoutSec * 1000;
  const warnMs = Math.floor(timeoutMs * 0.75);
  if (age > timeoutMs) return { state: 'offline', label: 'OFF', age };
  if (age > warnMs) return { state: 'stale', label: 'Menunggu...', age };
  return { state: 'online', label: 'Online', age };
}

export function getStatNum(
  acc: AccountRecord,
  key: string,
  field: 'current' | 'delta' | 'start' | 'sessionGain' = 'current'
): number {
  const entry = acc.stats && acc.stats[key];
  if (!entry) return 0;
  const val = Number(entry[field]);
  return Number.isFinite(val) ? val : 0;
}

export function calcRatePerHour(acc: AccountRecord, key: string): number {
  const gain = getStatNum(acc, key, 'sessionGain');
  const up = Number(acc.uptimeSec) || 0;
  if (up < 30 || gain <= 0) return 0;
  return Math.round((gain / up) * 3600);
}

export function buildOverallTrendSeries(
  accountList: AccountRecord[],
  key = 'TimePoints',
  fallbackNow = 0
): OverallTrendPoint[] {
  const seriesList: Array<Array<{ t: number; v: number }>> = [];
  for (const acc of accountList) {
    const samples = (Array.isArray(acc.history) ? acc.history : [])
      .map((h) => ({ t: Number(h && h.t), v: Number(h && h[key]) }))
      .filter((s) => Number.isFinite(s.t) && Number.isFinite(s.v))
      .sort((a, b) => a.t - b.t);

    const hasCurr =
      Boolean(acc.stats) &&
      Object.prototype.hasOwnProperty.call(acc.stats, key) &&
      Number.isFinite(Number(acc.stats[key] && acc.stats[key].current));
    if (hasCurr) {
      const curr = Number(acc.stats[key].current);
      const liveT = Number.isFinite(Number(acc.lastSeen)) ? Number(acc.lastSeen) : fallbackNow;
      if (samples.length === 0) {
        samples.push({ t: liveT, v: curr });
      } else {
        const lastSample = samples[samples.length - 1];
        if (lastSample.v !== curr || liveT > lastSample.t) {
          samples.push({ t: Math.max(liveT, lastSample.t), v: curr });
        }
      }
    }

    if (samples.length > 0) {
      seriesList.push(samples);
    }
  }

  if (seriesList.length === 0) return [];

  const windowEnd = Math.max(...seriesList.map((s) => s[s.length - 1].t));
  const recentCutoff = windowEnd - 60 * 60 * 1000;
  const recentStarts = seriesList
    .filter((s) => s[s.length - 1].t >= recentCutoff)
    .map((s) => s[0].t);
  const windowStart =
    recentStarts.length > 0
      ? Math.min(...recentStarts)
      : Math.min(...seriesList.map((s) => s[0].t));

  if (windowEnd <= windowStart) {
    const total = seriesList.reduce((sum, s) => sum + s[s.length - 1].v, 0);
    return [{ t: windowEnd, value: total }];
  }

  const spanMs = windowEnd - windowStart;
  const targetCount = Math.min(60, Math.max(2, Math.round(spanMs / 15000) + 1));
  const timestamps: number[] = [];
  for (let i = 0; i < targetCount; i++) {
    const ratio = i / (targetCount - 1);
    timestamps.push(Math.round(windowStart + spanMs * ratio));
  }
  timestamps[0] = windowStart;
  timestamps[timestamps.length - 1] = windowEnd;

  const totals = new Array<number>(timestamps.length).fill(0);
  for (const s of seriesList) {
    let idx = 0;
    for (let i = 0; i < timestamps.length; i++) {
      const ts = timestamps[i];
      while (idx + 1 < s.length && s[idx + 1].t <= ts) {
        idx++;
      }
      totals[i] += s[idx].v;
    }
  }

  return timestamps.map((t, i) => ({ t, value: totals[i] }));
}

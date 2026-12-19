'use client';

import { useMemo, useRef, useState } from 'react';
import {
  buildOverallTrendSeries,
  formatClock,
  formatDuration,
  formatNumber,
  formatSigned,
} from '@/lib/format';
import type { AccountRecord } from '@/types/dashboard';

interface OverallTrendChartProps {
  accounts: AccountRecord[];
  totalTpRate: number;
}

interface PlottedPoint {
  x: number;
  y: number;
  t: number;
  value: number;
}

const CHART_W = 920;
const CHART_H = 190;
const PAD_LEFT = 66;
const PAD_RIGHT = 18;
const PAD_TOP = 16;
const PAD_BOTTOM = 28;
const PLOT_W = CHART_W - PAD_LEFT - PAD_RIGHT;
const PLOT_H = CHART_H - PAD_TOP - PAD_BOTTOM;

export default function OverallTrendChart({
  accounts,
  totalTpRate,
}: OverallTrendChartProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [tooltipLeft, setTooltipLeft] = useState<number>(8);

  const chartData = useMemo(() => {
    const points = buildOverallTrendSeries(accounts, 'TimePoints', 0);
    if (points.length < 2) {
      return {
        points,
        plotted: [] as PlottedPoint[],
        gridLines: [] as Array<{ y: number; label: string }>,
        xLabels: [] as Array<{ x: number; anchor: 'start' | 'middle' | 'end'; label: string }>,
        polyCoords: '',
        areaCoords: '',
        first: points[0] ?? null,
        last: points[points.length - 1] ?? null,
        diff: 0,
        spanSec: 0,
      };
    }

    const first = points[0];
    const last = points[points.length - 1];
    const diff = last.value - first.value;
    const spanSec = Math.max(1, Math.round((last.t - first.t) / 1000));

    const values = points.map((p) => p.value);
    const rawMin = Math.min(...values);
    const rawMax = Math.max(...values);
    let yMin: number;
    let yMax: number;
    if (rawMax === rawMin) {
      yMin = Math.max(0, rawMin - 1);
      yMax = rawMax + 1;
    } else {
      const yPad = Math.max(1, (rawMax - rawMin) * 0.12);
      yMin = Math.max(0, rawMin - yPad);
      yMax = rawMax + yPad;
    }
    const ySpan = yMax - yMin || 1;
    const tSpan = last.t - first.t || 1;

    const plotted: PlottedPoint[] = points.map((p) => ({
      x: PAD_LEFT + ((p.t - first.t) / tSpan) * PLOT_W,
      y: PAD_TOP + PLOT_H - ((p.value - yMin) / ySpan) * PLOT_H,
      t: p.t,
      value: p.value,
    }));

    const gridLines: Array<{ y: number; label: string }> = [];
    const yTicks = 4;
    for (let i = 0; i <= yTicks; i++) {
      const ratio = i / yTicks;
      const val = yMax - ratio * ySpan;
      gridLines.push({
        y: PAD_TOP + ratio * PLOT_H,
        label: formatNumber(Math.round(val)),
      });
    }

    const xLabels: Array<{ x: number; anchor: 'start' | 'middle' | 'end'; label: string }> = [];
    const xTicks = 5;
    for (let i = 0; i < xTicks; i++) {
      const ratio = i / (xTicks - 1);
      const tVal = Math.round(first.t + ratio * tSpan);
      const anchor = i === 0 ? 'start' : i === xTicks - 1 ? 'end' : 'middle';
      xLabels.push({
        x: PAD_LEFT + ratio * PLOT_W,
        anchor,
        label: formatClock(tVal),
      });
    }

    const coordStrings = plotted.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`);
    const baseLineY = (PAD_TOP + PLOT_H).toFixed(1);
    const areaCoords = `${plotted[0].x.toFixed(1)},${baseLineY} ${coordStrings.join(' ')} ${plotted[plotted.length - 1].x.toFixed(1)},${baseLineY}`;

    return {
      points,
      plotted,
      gridLines,
      xLabels,
      polyCoords: coordStrings.join(' '),
      areaCoords,
      first,
      last,
      diff,
      spanSec,
    };
  }, [accounts]);

  const hasChart = chartData.plotted.length >= 2 && chartData.first && chartData.last;
  const windowRate =
    hasChart && chartData.diff > 0 && chartData.spanSec >= 30
      ? Math.round((chartData.diff / chartData.spanSec) * 3600)
      : totalTpRate;

  const subText = hasChart
    ? `${accounts.length} akun • Rentang ${formatDuration(chartData.spanSec)} • ${chartData.points.length} titik`
    : accounts.length === 0
      ? 'Belum ada data histori akun'
      : 'Menunggu minimal 2 titik waktu untuk membentuk grafik tren...';

  const currentTotalLabel = chartData.last ? formatNumber(chartData.last.value) : '-';

  const hoveredPoint =
    hasChart && hoverIndex !== null && hoverIndex >= 0 && hoverIndex < chartData.plotted.length
      ? chartData.plotted[hoverIndex]
      : null;

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!hasChart || !svgRef.current || !wrapRef.current) return;
    const svgRect = svgRef.current.getBoundingClientRect();
    if (!svgRect.width) return;

    const svgX = ((e.clientX - svgRect.left) / svgRect.width) * CHART_W;
    let bestIdx = 0;
    let bestDist = Math.abs(svgX - chartData.plotted[0].x);
    for (let i = 1; i < chartData.plotted.length; i++) {
      const d = Math.abs(svgX - chartData.plotted[i].x);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }

    const nearest = chartData.plotted[bestIdx];
    const wrapRect = wrapRef.current.getBoundingClientRect();
    const tipW = (tooltipRef.current && tooltipRef.current.offsetWidth) || 140;
    const rawLeft = svgRect.left - wrapRect.left + (nearest.x / CHART_W) * svgRect.width + 12;
    const clampedLeft = Math.max(8, Math.min(wrapRect.width - tipW - 8, rawLeft));

    setHoverIndex(bestIdx);
    setTooltipLeft(Math.round(clampedLeft));
  };

  const handleMouseLeave = () => {
    setHoverIndex(null);
  };

  const lastPt = hasChart ? chartData.plotted[chartData.plotted.length - 1] : null;

  return (
    <section className="trend-card" id="overall-trend-section" aria-label="Tren TimePoints Keseluruhan">
      <div className="trend-head">
        <div>
          <h2 className="trend-title">Tren TimePoints Keseluruhan</h2>
          <p className="trend-sub" id="overall-trend-sub">
            {subText}
          </p>
        </div>
        <div className="trend-metrics mono">
          <div className="trend-metric">
            <span className="trend-metric-label">Awal</span>
            <strong id="trend-start">
              {hasChart && chartData.first ? formatNumber(chartData.first.value) : '-'}
            </strong>
          </div>
          <div className="trend-metric">
            <span className="trend-metric-label">Sekarang</span>
            <strong id="trend-current">{currentTotalLabel}</strong>
          </div>
          <div className="trend-metric">
            <span className="trend-metric-label">Perubahan</span>
            <strong id="trend-change" className={hasChart && chartData.diff > 0 ? 'gain-pos' : ''}>
              {hasChart ? formatSigned(chartData.diff) : '-'}
            </strong>
          </div>
          <div className="trend-metric">
            <span className="trend-metric-label">Laju</span>
            <strong id="trend-rate">{hasChart ? `${formatNumber(windowRate)} P/jam` : '-'}</strong>
          </div>
        </div>
      </div>

      <div
        className="trend-chart-wrap"
        id="overall-trend-chart-wrap"
        ref={wrapRef}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
      >
        <div id="overall-trend-chart" className="trend-chart">
          {!hasChart ? (
            <div className="trend-empty">
              Belum cukup sampel histori untuk menampilkan grafik tren keseluruhan.
            </div>
          ) : (
            <svg
              ref={svgRef}
              className="trend-svg"
              viewBox={`0 0 ${CHART_W} ${CHART_H}`}
              preserveAspectRatio="none"
            >
              <defs>
                <linearGradient id="overall-tp-grad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#a855f7" stopOpacity="0.34" />
                  <stop offset="100%" stopColor="#a855f7" stopOpacity="0.02" />
                </linearGradient>
              </defs>

              {chartData.gridLines.map((g, idx) => (
                <g key={idx}>
                  <line
                    x1={PAD_LEFT}
                    y1={g.y.toFixed(1)}
                    x2={CHART_W - PAD_RIGHT}
                    y2={g.y.toFixed(1)}
                    stroke="rgba(148, 163, 184, 0.14)"
                    strokeDasharray="3 4"
                  />
                  <text
                    x={PAD_LEFT - 8}
                    y={(g.y + 4).toFixed(1)}
                    textAnchor="end"
                    fill="#94a3b8"
                    fontSize="11"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
                  >
                    {g.label}
                  </text>
                </g>
              ))}

              {chartData.xLabels.map((xl, idx) => (
                <text
                  key={idx}
                  x={xl.x.toFixed(1)}
                  y={CHART_H - 6}
                  textAnchor={xl.anchor}
                  fill="#94a3b8"
                  fontSize="11"
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
                >
                  {xl.label}
                </text>
              ))}

              <polygon points={chartData.areaCoords} fill="url(#overall-tp-grad)" />
              <polyline
                points={chartData.polyCoords}
                fill="none"
                stroke="#a855f7"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />

              {lastPt && (
                <>
                  <circle
                    cx={lastPt.x.toFixed(1)}
                    cy={lastPt.y.toFixed(1)}
                    r="6"
                    fill="rgba(168, 85, 247, 0.25)"
                  />
                  <circle
                    cx={lastPt.x.toFixed(1)}
                    cy={lastPt.y.toFixed(1)}
                    r="3.4"
                    fill="#c084fc"
                    stroke="#0b0f17"
                    strokeWidth="1.5"
                  />
                </>
              )}

              {hoveredPoint && (
                <>
                  <line
                    x1={hoveredPoint.x.toFixed(1)}
                    y1={PAD_TOP}
                    x2={hoveredPoint.x.toFixed(1)}
                    y2={PAD_TOP + PLOT_H}
                    stroke="rgba(192, 132, 252, 0.55)"
                    strokeWidth="1.2"
                    strokeDasharray="3 3"
                  />
                  <circle
                    cx={hoveredPoint.x.toFixed(1)}
                    cy={hoveredPoint.y.toFixed(1)}
                    r="4.5"
                    fill="#e9d5ff"
                    stroke="#a855f7"
                    strokeWidth="2"
                  />
                </>
              )}
            </svg>
          )}
        </div>

        <div
          ref={tooltipRef}
          id="overall-trend-tooltip"
          className={`trend-tooltip${hoveredPoint ? '' : ' hidden'}`}
          style={{ left: `${tooltipLeft}px` }}
        >
          {hoveredPoint && chartData.first && (
            <>
              <div className="mono">
                <strong>{formatNumber(hoveredPoint.value)} P</strong> (
                {formatSigned(hoveredPoint.value - chartData.first.value)})
              </div>
              <div style={{ color: 'var(--muted)', marginTop: '2px' }}>
                {formatClock(hoveredPoint.t)}
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

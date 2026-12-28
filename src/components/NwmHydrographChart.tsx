/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AntecedentConditions, HourlyPrecipForecast, NwmReachForecast } from '../types/hydrology';

interface NwmHydrographChartProps {
  nwmReach: NwmReachForecast;
  precipForecast: HourlyPrecipForecast[];
  antecedent?: AntecedentConditions | null;
  tr55PeakRunoffCfs: number;
  darkMode: boolean;
  onShowGaugeStage?: () => void;
  nearbyGaugeLabel?: string | null;
}

const MONTH_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

function fmtTime(epoch: number): string {
  const d = new Date(epoch);
  return `${MONTH_SHORT[d.getMonth()]} ${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:00`;
}

export const NwmHydrographChart: React.FC<NwmHydrographChartProps> = ({
  nwmReach,
  precipForecast,
  antecedent,
  tr55PeakRunoffCfs,
  darkMode,
  onShowGaugeStage,
  nearbyGaugeLabel,
}) => {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 920, height: 158 });
  const [hoverEpoch, setHoverEpoch] = useState<number | null>(null);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const upd = (w: number, h: number) =>
      setSize((p) => {
        const nw = Math.max(320, Math.floor(w));
        const nh = Math.max(120, Math.floor(h));
        return p.width === nw && p.height === nh ? p : { width: nw, height: nh };
      });
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) upd(rect.width, rect.height);
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) upd(e.contentRect.width, e.contentRect.height);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const pad = { top: 20, right: 56, bottom: 26, left: 58 };
  const plotW = Math.max(100, size.width - pad.left - pad.right);
  const plotH = Math.max(60, size.height - pad.top - pad.bottom);

  const { allPts, minEpoch, maxEpoch, maxFlow, maxPrecip, nowEpoch, peakPt } = useMemo(() => {
    const merged: Array<{ epoch: number; analysis?: number; forecast?: number; precip: number }> = [];
    const byEpoch = new Map<number, { epoch: number; analysis?: number; forecast?: number; precip: number }>();

    const touch = (epoch: number) => {
      let row = byEpoch.get(epoch);
      if (!row) {
        row = { epoch, precip: 0 };
        byEpoch.set(epoch, row);
      }
      return row;
    };

    for (const pt of nwmReach.analysisPoints) touch(pt.epochMillis).analysis = pt.flowCfs;
    for (const pt of nwmReach.shortRangePoints) touch(pt.epochMillis).forecast = pt.flowCfs;

    const latestAnalysis =
      nwmReach.analysisPoints.length > 0
        ? nwmReach.analysisPoints[nwmReach.analysisPoints.length - 1].epochMillis
        : Date.now();
    const minT = nwmReach.analysisPoints[0]?.epochMillis ?? latestAnalysis - 24 * 3_600_000;
    const maxT =
      nwmReach.shortRangePoints[nwmReach.shortRangePoints.length - 1]?.epochMillis ??
      latestAnalysis + 18 * 3_600_000;

    for (const p of precipForecast) {
      if (p.epochMillis >= minT && p.epochMillis <= maxT) {
        touch(p.epochMillis).precip += p.precipInches;
      }
    }

    const sorted = Array.from(byEpoch.values()).sort((a, b) => a.epoch - b.epoch);
    merged.push(...sorted);

    let hiFlow = Math.max(10, tr55PeakRunoffCfs);
    let hiPrecip = 0.25;
    let peak: { epoch: number; flow: number } | null = null;
    for (const r of sorted) {
      if (r.analysis != null && r.analysis > hiFlow) hiFlow = r.analysis;
      if (r.forecast != null) {
        if (r.forecast > hiFlow) hiFlow = r.forecast;
        if (!peak || r.forecast > peak.flow) peak = { epoch: r.epoch, flow: r.forecast };
      }
      if (r.precip > hiPrecip) hiPrecip = r.precip;
    }

    return {
      allPts: merged,
      minEpoch: minT,
      maxEpoch: Math.max(minT + 3_600_000, maxT),
      maxFlow: hiFlow * 1.18,
      maxPrecip: hiPrecip,
      nowEpoch: latestAnalysis,
      peakPt: peak,
    };
  }, [nwmReach, precipForecast, tr55PeakRunoffCfs]);

  const xOf = (t: number) => pad.left + ((t - minEpoch) / (maxEpoch - minEpoch)) * plotW;
  const yFlow = (q: number) => pad.top + plotH - (q / Math.max(1, maxFlow)) * plotH;

  const analysisPath = nwmReach.analysisPoints
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xOf(p.epochMillis).toFixed(1)} ${yFlow(p.flowCfs).toFixed(1)}`)
    .join(' ');
  const forecastPath = nwmReach.shortRangePoints
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xOf(p.epochMillis).toFixed(1)} ${yFlow(p.flowCfs).toFixed(1)}`)
    .join(' ');

  const gridStroke = darkMode ? '#1F3A56' : '#E2EBF2';
  const textMuted = darkMode ? '#8DA9C4' : '#64748B';
  const analysisColor = darkMode ? '#2DD4BF' : '#0D9488';
  const forecastColor = darkMode ? '#A78BFA' : '#6D28D9';

  const activePt = useMemo(() => {
    if (hoverEpoch == null || allPts.length === 0) return null;
    let best = allPts[0];
    let bd = Infinity;
    for (const pt of allPts) {
      const d = Math.abs(pt.epoch - hoverEpoch);
      if (d < bd) {
        bd = d;
        best = pt;
      }
    }
    return best;
  }, [hoverEpoch, allPts]);

  const flowTicks = 4;

  return (
    <div className="flex h-full w-full flex-col">
      <div className="mb-1 flex shrink-0 flex-wrap items-center justify-between gap-2 px-1 font-mono text-[10px]">
        <div className="flex flex-wrap items-center gap-3 text-[#486581] dark:text-[#A6C0D6]">
          <span className="font-semibold text-[#0D9488] dark:text-[#2DD4BF]">
            NOAA NWM Reach Flow — {nwmReach.reachName} (COMID {nwmReach.reachId})
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-0.5 w-3" style={{ backgroundColor: analysisColor }} />
            Analysis (47h)
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-[2.5px] w-3" style={{ backgroundColor: forecastColor }} />
            Short-Range Fcst (18h)
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-2.5 w-2 bg-[#0077B6]/40" />
            QPF (in)
          </span>
          {antecedent && (
            <span className="rounded-sm border border-[#0D9488]/40 bg-[#0D9488]/10 px-1.5 py-0 text-[9px] text-[#0D9488] dark:text-[#2DD4BF]">
              {antecedent.amcLabel} · 5d rain {antecedent.past5dPrecipIn.toFixed(2)}"
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {activePt ? (
            <span className="tabular-nums text-[#0F172A] dark:text-[#E6F1F8]">
              <strong>{fmtTime(activePt.epoch)}</strong> ·{' '}
              {activePt.forecast != null
                ? `Fcst ${activePt.forecast.toFixed(1)} cfs`
                : activePt.analysis != null
                  ? `Obs/Sim ${activePt.analysis.toFixed(1)} cfs`
                  : '—'}
              {activePt.precip > 0 ? ` · ${activePt.precip.toFixed(2)}"` : ''}
            </span>
          ) : (
            onShowGaugeStage &&
            nearbyGaugeLabel && (
              <button
                type="button"
                onClick={onShowGaugeStage}
                className="rounded-sm border border-amber-500/50 bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-semibold text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
                title="View nearby out-of-basin river gauge stage instead"
              >
                View nearby river ({nearbyGaugeLabel}) →
              </button>
            )
          )}
        </div>
      </div>

      <div ref={boxRef} className="min-h-0 flex-1">
        <svg
          width={size.width}
          height={size.height}
          className="h-full w-full"
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = Math.max(pad.left, Math.min(size.width - pad.right, e.clientX - rect.left));
            setHoverEpoch(minEpoch + ((relX - pad.left) / plotW) * (maxEpoch - minEpoch));
          }}
          onMouseLeave={() => setHoverEpoch(null)}
        >
          {/* Horizontal gridlines */}
          {Array.from({ length: flowTicks + 1 }).map((_, i) => {
            const val = (maxFlow / flowTicks) * i;
            const y = yFlow(val);
            return (
              <g key={i}>
                <line x1={pad.left} x2={size.width - pad.right} y1={y} y2={y} stroke={gridStroke} strokeWidth={1} />
                <text x={pad.left - 6} y={y + 3} textAnchor="end" fontSize={9.5} fill={textMuted} className="font-mono tabular-nums">
                  {val < 10 ? val.toFixed(1) : Math.round(val)} cfs
                </text>
              </g>
            );
          })}

          {/* QPF bars hanging from top */}
          {allPts.map((pt, i) => {
            if (pt.precip <= 0) return null;
            const bh = Math.max(2, (pt.precip / Math.max(0.1, maxPrecip)) * (plotH * 0.34));
            return (
              <rect
                key={i}
                x={xOf(pt.epoch) - 2}
                y={pad.top}
                width={4}
                height={bh}
                fill="rgba(0, 119, 182, 0.38)"
              />
            );
          })}

          {/* Now line */}
          {nowEpoch >= minEpoch && nowEpoch <= maxEpoch && (
            <g>
              <line
                x1={xOf(nowEpoch)}
                x2={xOf(nowEpoch)}
                y1={pad.top}
                y2={pad.top + plotH}
                stroke="#00A8E8"
                strokeWidth={1.2}
                strokeDasharray="3 3"
              />
              <text x={xOf(nowEpoch)} y={pad.top - 6} textAnchor="middle" fontSize={9} fontWeight={700} fill="#00A8E8" className="font-mono">
                NOW
              </text>
            </g>
          )}

          {/* NWM Analysis & Short-Range Curves */}
          {analysisPath && <path d={analysisPath} fill="none" stroke={analysisColor} strokeWidth={2.1} />}
          {forecastPath && <path d={forecastPath} fill="none" stroke={forecastColor} strokeWidth={2.4} />}

          {/* Peak marker */}
          {peakPt && (
            <g>
              <circle cx={xOf(peakPt.epoch)} cy={yFlow(peakPt.flow)} r={3.5} fill={forecastColor} stroke="#FFFFFF" strokeWidth={1.2} />
              <text
                x={Math.min(size.width - pad.right - 2, xOf(peakPt.epoch) + 5)}
                y={Math.max(pad.top + 10, yFlow(peakPt.flow) - 6)}
                fontSize={9}
                fontWeight={700}
                fill={forecastColor}
                className="font-mono tabular-nums"
              >
                {peakPt.flow.toFixed(1)} cfs peak
              </text>
            </g>
          )}

          {/* X-axis ticks */}
          {[0, 0.25, 0.5, 0.75, 1].map((frac, i) => {
            const ep = minEpoch + frac * (maxEpoch - minEpoch);
            return (
              <text
                key={i}
                x={xOf(ep)}
                y={size.height - 8}
                textAnchor={i === 0 ? 'start' : i === 4 ? 'end' : 'middle'}
                fontSize={9.5}
                fill={textMuted}
                className="font-mono tabular-nums"
              >
                {fmtTime(ep)}
              </text>
            );
          })}

          {activePt && (
            <line
              x1={xOf(activePt.epoch)}
              x2={xOf(activePt.epoch)}
              y1={pad.top}
              y2={pad.top + plotH}
              stroke={darkMode ? '#94A3B8' : '#475569'}
              strokeWidth={1}
              strokeDasharray="2 2"
            />
          )}
        </svg>
      </div>
    </div>
  );
};

/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FloodRiskLevel,
  FloodThresholds,
  HydrologyPoint,
  RISK_META,
} from '../types/hydrology';

interface HydrographChartProps {
  timeline: HydrologyPoint[];
  thresholds: FloodThresholds;
  darkMode: boolean;
  forecastSourceLabel?: string;
  distanceKm?: number | null;
  channelDistanceKm?: number | null;
  channelDistanceSource?: 'nldi-flowline' | 'haversine-1.25x';
  peakEpochMillis?: number | null;
  gaugeLabel?: string | null;
  outOfBasinNote?: string | null;
}

const MONTH_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

function formatDateTimeShort(epochMillis: number): string {
  const d = new Date(epochMillis);
  const mon = MONTH_SHORT[d.getMonth()];
  const day = d.getDate();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${mon} ${day} ${hh}:${mm}`;
}

function formatDateShort(epochMillis: number): string {
  const d = new Date(epochMillis);
  return `${MONTH_SHORT[d.getMonth()]} ${d.getDate()}`;
}

export const HydrographChart: React.FC<HydrographChartProps> = ({
  timeline,
  thresholds,
  darkMode,
  forecastSourceLabel,
  distanceKm,
  channelDistanceKm,
  channelDistanceSource,
  peakEpochMillis,
  gaugeLabel,
  outOfBasinNote,
}) => {
  const chartBoxRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ width: number; height: number }>({
    width: 920,
    height: 158,
  });
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [showArrival, setShowArrival] = useState<boolean>(true);
  const [pinPosition, setPinPosition] = useState<'downstream' | 'upstream'>('downstream');

  // Measure the actual container dimensions so the SVG renders at 1:1 native aspect ratio
  useEffect(() => {
    const el = chartBoxRef.current;
    if (!el) return;

    const updateSize = (w: number, h: number) => {
      const nextW = Math.max(320, Math.floor(w));
      const nextH = Math.max(120, Math.floor(h));
      setSize((prev) =>
        prev.width === nextW && prev.height === nextH
          ? prev
          : { width: nextW, height: nextH },
      );
    };

    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      updateSize(rect.width, rect.height);
    }

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        updateSize(entry.contentRect.width, entry.contentRect.height);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const width = size.width;
  const height = size.height;
  const pad = { top: 20, right: 68, bottom: 26, left: 54 };
  const plotW = Math.max(100, width - pad.left - pad.right);
  const plotH = Math.max(60, height - pad.top - pad.bottom);

  const {
    maxStage,
    minStage,
    maxPrecip,
    nowIndex,
    minEpoch,
    maxEpoch,
    hasOfficial,
    officialPeakIdx,
  } = useMemo(() => {
    const stages: number[] = [];
    let foundOfficial = false;
    let peakIdx = -1;
    let peakVal = -Infinity;

    timeline.forEach((pt, idx) => {
      if (pt.observedStageFt != null) stages.push(pt.observedStageFt);
      if (pt.predictedStageFt != null) stages.push(pt.predictedStageFt);
      if (pt.officialStageFt != null) {
        foundOfficial = true;
        stages.push(pt.officialStageFt);
        if (pt.label !== 'Now' && pt.officialStageFt > peakVal) {
          peakVal = pt.officialStageFt;
          peakIdx = idx;
        }
      }
    });
    if (thresholds.actionFt != null) stages.push(thresholds.actionFt);
    if (thresholds.minorFt != null) stages.push(thresholds.minorFt);
    if (thresholds.moderateFt != null) stages.push(thresholds.moderateFt);

    const rawMin = stages.length > 0 ? Math.min(...stages) : 0;
    const rawMax = stages.length > 0 ? Math.max(...stages) : 10;
    const margin = Math.max(1.0, (rawMax - rawMin) * 0.14);
    const maxP = Math.max(0.25, ...timeline.map((t) => t.precipInches));
    const idx = timeline.findIndex((t) => t.label === 'Now');
    const epochs = timeline.map((t) => t.epochMillis);
    const eMin = epochs.length > 0 ? Math.min(...epochs) : 0;
    const eMax = epochs.length > 0 ? Math.max(...epochs) : 1;

    return {
      minStage: Math.max(0, rawMin - margin * 0.6),
      maxStage: rawMax + margin,
      maxPrecip: maxP,
      nowIndex: idx >= 0 ? idx : Math.floor(timeline.length / 3),
      minEpoch: eMin,
      maxEpoch: eMax > eMin ? eMax : eMin + 1,
      hasOfficial: foundOfficial,
      officialPeakIdx: peakIdx,
    };
  }, [timeline, thresholds]);

  // True time-proportional X axis so multi-day 6-hour RFC steps space accurately alongside 1-hour obs
  const xOfEpoch = (epoch: number) =>
    pad.left + ((epoch - minEpoch) / Math.max(1, maxEpoch - minEpoch)) * plotW;

  const xOf = (idx: number) =>
    timeline[idx] ? xOfEpoch(timeline[idx].epochMillis) : pad.left;

  const yStage = (val: number) => {
    const t = (val - minStage) / Math.max(0.5, maxStage - minStage);
    return pad.top + plotH - t * plotH;
  };

  const yPrecipHeight = (inches: number) => {
    const maxBarH = plotH * 0.34;
    return (inches / maxPrecip) * maxBarH;
  };

  const observedPath = useMemo(() => {
    let d = '';
    timeline.forEach((pt, idx) => {
      if (pt.observedStageFt == null) return;
      d += `${d ? 'L' : 'M'} ${xOf(idx).toFixed(1)} ${yStage(pt.observedStageFt).toFixed(1)} `;
    });
    return d;
  }, [timeline, minEpoch, maxEpoch, minStage, maxStage, plotW, plotH]);

  const officialPath = useMemo(() => {
    let d = '';
    timeline.forEach((pt, idx) => {
      if (pt.officialStageFt == null) return;
      d += `${d ? 'L' : 'M'} ${xOf(idx).toFixed(1)} ${yStage(pt.officialStageFt).toFixed(1)} `;
    });
    return d;
  }, [timeline, minEpoch, maxEpoch, minStage, maxStage, plotW, plotH]);

  const predictedPath = useMemo(() => {
    let d = '';
    timeline.forEach((pt, idx) => {
      if (pt.predictedStageFt == null) return;
      d += `${d ? 'L' : 'M'} ${xOf(idx).toFixed(1)} ${yStage(pt.predictedStageFt).toFixed(1)} `;
    });
    return d;
  }, [timeline, minEpoch, maxEpoch, minStage, maxStage, plotW, plotH]);

  const thresholdLines = [
    { label: 'ACT', value: thresholds.actionFt, color: RISK_META[FloodRiskLevel.ACTION].colorHex },
    { label: 'MIN', value: thresholds.minorFt, color: RISK_META[FloodRiskLevel.MINOR].colorHex },
    { label: 'MOD', value: thresholds.moderateFt, color: RISK_META[FloodRiskLevel.MODERATE].colorHex },
    { label: 'MAJ', value: thresholds.majorFt, color: RISK_META[FloodRiskLevel.MAJOR].colorHex },
  ].filter((t) => t.value != null && t.value >= minStage && t.value <= maxStage);

  // Build clean multi-day date/time ticks at midnight boundaries or balanced intervals
  const xTicks = useMemo(() => {
    if (timeline.length === 0) return [] as Array<{ epoch: number; label: string; isNow?: boolean; align: 'start' | 'middle' | 'end' }>;
    const spanHrs = (maxEpoch - minEpoch) / 3_600_000;
    const nowEpoch = timeline[nowIndex]?.epochMillis ?? minEpoch;
    const candidates: Array<{ epoch: number; label: string; isNow?: boolean; priority: number }> = [];

    // Always anchor start, NOW, and end
    candidates.push({
      epoch: minEpoch,
      label: formatDateShort(minEpoch),
      priority: 2,
    });
    candidates.push({
      epoch: nowEpoch,
      label: 'Now',
      isNow: true,
      priority: 3,
    });
    candidates.push({
      epoch: maxEpoch,
      label: formatDateShort(maxEpoch),
      priority: 2,
    });

    if (spanHrs >= 90) {
      // Multi-day RFC forecast: tick at local midnight for each day
      const startDay = new Date(minEpoch);
      startDay.setHours(24, 0, 0, 0);
      for (let t = startDay.getTime(); t < maxEpoch; t += 24 * 3_600_000) {
        candidates.push({ epoch: t, label: formatDateShort(t), priority: 2 });
      }
      // Also add noon ticks if plot is wide
      if (plotW > 950) {
        const noon = new Date(minEpoch);
        noon.setHours(12, 0, 0, 0);
        for (let t = noon.getTime(); t < maxEpoch; t += 24 * 3_600_000) {
          if (t > minEpoch) candidates.push({ epoch: t, label: `${formatDateShort(t)} 12h`, priority: 1 });
        }
      }
    } else {
      // Standard 72h view: tick at every 12h boundary with date on 00:00
      const stepHrs = plotW > 850 ? 6 : 12;
      const startDate = new Date(minEpoch);
      startDate.setMinutes(0, 0, 0);
      const rem = startDate.getHours() % stepHrs;
      if (rem !== 0) startDate.setHours(startDate.getHours() + (stepHrs - rem));
      for (let t = startDate.getTime(); t < maxEpoch; t += stepHrs * 3_600_000) {
        const d = new Date(t);
        const isMidnight = d.getHours() === 0;
        const label = isMidnight
          ? formatDateShort(t)
          : `${String(d.getHours()).padStart(2, '0')}:00`;
        candidates.push({ epoch: t, label, priority: isMidnight ? 2 : 1 });
      }
    }

    candidates.sort((a, b) => a.epoch - b.epoch || b.priority - a.priority);
    const minPx = spanHrs >= 90 ? 58 : 54;
    const kept: Array<{ epoch: number; label: string; isNow?: boolean; priority: number }> = [];
    for (const c of candidates) {
      const x = xOfEpoch(c.epoch);
      const prev = kept[kept.length - 1];
      if (!prev) {
        kept.push(c);
        continue;
      }
      if (x - xOfEpoch(prev.epoch) >= minPx) {
        kept.push(c);
      } else if (c.priority > prev.priority) {
        kept[kept.length - 1] = c;
      }
    }

    return kept.map((c, i) => ({
      epoch: c.epoch,
      label: c.label,
      isNow: c.isNow,
      align: (i === 0 ? 'start' : i === kept.length - 1 ? 'end' : 'middle') as
        | 'start'
        | 'middle'
        | 'end',
    }));
  }, [timeline, minEpoch, maxEpoch, nowIndex, plotW]);

  const stageTicks = 4;
  const gridStroke = darkMode ? '#1F3A56' : '#E2EBF2';
  const textMuted = darkMode ? '#8DA9C4' : '#64748B';
  const obsColor = darkMode ? '#E6F1F8' : '#0B1F33';
  const officialColor = darkMode ? '#A78BFA' : '#6D28D9';
  const predColor = '#00A8E8';
  const labelHalo = darkMode ? '#10273D' : '#FFFFFF';

  const activePoint = hoverIdx != null ? timeline[hoverIdx] : null;
  const barWidth = Math.min(14, Math.max(2.5, (plotW / Math.max(1, (maxEpoch - minEpoch) / 3_600_000)) * 0.65));

  const precipTopY = pad.top + 4;
  const precipBottomY = pad.top + plotH * 0.34;
  const thresholdYs = thresholdLines.map((t) => yStage(t.value as number));
  const showPrecipTop = thresholdYs.every((ty) => Math.abs(ty - precipTopY) > 11);
  const showPrecipBottom = thresholdYs.every((ty) => Math.abs(ty - precipBottomY) > 11);

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (timeline.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = e.clientX - rect.left;
    const clampedX = Math.max(pad.left, Math.min(width - pad.right, relX));
    const targetEpoch = minEpoch + ((clampedX - pad.left) / plotW) * (maxEpoch - minEpoch);
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < timeline.length; i++) {
      const dist = Math.abs(timeline[i].epochMillis - targetEpoch);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    setHoverIdx(bestIdx);
  };

  const officialPeakPt =
    officialPeakIdx >= 0 && timeline[officialPeakIdx] ? timeline[officialPeakIdx] : null;

  // Screening flood-wave travel-time estimate between selected gauge & clicked pin.
  // Uses 1.25x river sinuosity on Haversine distance and Kleitz-Seddon celerity range (1.1–2.2 m/s).
  const arrivalInfo = useMemo(() => {
    if (timeline.length === 0) return null;
    const anchorEpoch =
      peakEpochMillis ??
      officialPeakPt?.epochMillis ??
      (() => {
        let bestEpoch: number | null = null;
        let bestVal = -Infinity;
        for (const pt of timeline) {
          if (pt.label === 'Now') continue;
          const v = pt.officialStageFt ?? pt.predictedStageFt;
          if (v != null && v > bestVal) {
            bestVal = v;
            bestEpoch = pt.epochMillis;
          }
        }
        return bestEpoch;
      })();
    if (anchorEpoch == null) return null;

    const safeDistKm = distanceKm != null && Number.isFinite(distanceKm) ? distanceKm : 0;
    const atGauge = safeDistKm < 0.5;
    const hasTraced =
      channelDistanceKm != null &&
      Number.isFinite(channelDistanceKm) &&
      channelDistanceKm > 0;
    const channelKm = hasTraced ? channelDistanceKm : safeDistKm * 1.25;
    const usedSource: 'nldi-flowline' | 'haversine-1.25x' = hasTraced
      ? (channelDistanceSource ?? 'nldi-flowline')
      : 'haversine-1.25x';
    const minHrs = atGauge ? 0 : channelKm / 7.9; // ~2.2 m/s fast confined channel
    const midHrs = atGauge ? 0 : channelKm / 5.8; // ~1.6 m/s typical natural river
    const maxHrs = atGauge ? 0 : channelKm / 4.0; // ~1.1 m/s slow low-gradient floodplain
    const sign = pinPosition === 'downstream' ? 1 : -1;

    const midEpoch = anchorEpoch + sign * midHrs * 3_600_000;
    const bandStartEpoch =
      anchorEpoch + sign * (sign > 0 ? minHrs : maxHrs) * 3_600_000;
    const bandEndEpoch =
      anchorEpoch + sign * (sign > 0 ? maxHrs : minHrs) * 3_600_000;

    return {
      atGauge,
      anchorEpoch,
      channelKm,
      usedSource,
      minHrs,
      midHrs,
      maxHrs,
      sign,
      midEpoch,
      bandStartEpoch: Math.min(bandStartEpoch, bandEndEpoch),
      bandEndEpoch: Math.max(bandStartEpoch, bandEndEpoch),
      inWindow: midEpoch >= minEpoch && midEpoch <= maxEpoch,
      afterWindow: midEpoch > maxEpoch,
      beforeWindow: midEpoch < minEpoch,
    };
  }, [distanceKm, channelDistanceKm, channelDistanceSource, peakEpochMillis, officialPeakPt, timeline, pinPosition, minEpoch, maxEpoch]);

  const arrivalColor = darkMode ? '#2DD4BF' : '#0D9488';

  return (
    <div className="relative flex h-full w-full flex-col">
      <div className="mb-1 flex shrink-0 flex-wrap items-center justify-between gap-2 px-1 font-mono text-[10px]">
        <div className="flex flex-wrap items-center gap-3 text-[#486581] dark:text-[#A6C0D6]">
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-3.5" style={{ backgroundColor: obsColor }} />
            Observed Stage (-24h)
          </span>
          {hasOfficial && (
            <span className="flex items-center gap-1.5 font-semibold" style={{ color: officialColor }}>
              <span
                className="inline-block h-[2.5px] w-3.5 rounded-full"
                style={{ backgroundColor: officialColor }}
              />
              {forecastSourceLabel || 'Official RFC Forecast'}
            </span>
          )}
          <span className="flex items-center gap-1.5">
            <span
              className="inline-block h-0.5 w-3.5 border-b-2 border-dashed"
              style={{ borderColor: predColor }}
            />
            {hasOfficial ? 'Local TR-55 (+48h)' : 'Projected Stage (+48h)'}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2 bg-[#0077B6]/40" />
            Hourly Precip / QPF (in)
          </span>
          {arrivalInfo && (
            <span className="flex items-center gap-1.5 border-l border-[#D0DCE5] pl-2.5 dark:border-[#284D6E]">
              <button
                type="button"
                onClick={() => setShowArrival((v) => !v)}
                className="flex items-center gap-1 font-semibold transition-opacity hover:opacity-100"
                style={{ color: arrivalColor, opacity: showArrival ? 1 : 0.45 }}
                title={
                  arrivalInfo.atGauge
                    ? `Your pin is <0.5 km from ${gaugeLabel || 'selected gauge'}, so crest arrival matches the gauge peak time (${formatDateTimeShort(arrivalInfo.anchorEpoch)}).`
                    : `Screening flood-wave offset from ${gaugeLabel || 'gauge'}: ${arrivalInfo.channelKm.toFixed(1)} km river path (${arrivalInfo.usedSource === 'nldi-flowline' ? 'traced NHDPlus channel' : '1.25× Haversine est.'}) at 4.0–7.9 km/h (1.1–2.2 m/s). Range: ${arrivalInfo.minHrs.toFixed(1)}–${arrivalInfo.maxHrs.toFixed(1)}h. Not a 2D hydrodynamic model.`
                }
              >
                <span
                  className="inline-block h-3 w-0 border-l-2 border-dashed"
                  style={{ borderColor: arrivalColor }}
                />
                <span>
                  {arrivalInfo.atGauge
                    ? `Crest at Pin (~0h · ${formatDateTimeShort(arrivalInfo.midEpoch)})`
                    : `Est. Arrival (${arrivalInfo.sign > 0 ? '+' : '−'}${arrivalInfo.midHrs.toFixed(1)}h · ${formatDateTimeShort(arrivalInfo.midEpoch)})`}
                </span>
              </button>
              {showArrival && !arrivalInfo.atGauge && (
                <button
                  type="button"
                  onClick={() =>
                    setPinPosition((p) => (p === 'downstream' ? 'upstream' : 'downstream'))
                  }
                  className="rounded-sm border border-[#0D9488]/40 bg-[#0D9488]/10 px-1 py-0 text-[9px] font-semibold text-[#0D9488] hover:bg-[#0D9488]/20 dark:border-[#2DD4BF]/40 dark:text-[#2DD4BF]"
                  title="Switch whether your target pin is downstream (+) or upstream (−) of the selected gauge"
                >
                  {pinPosition === 'downstream' ? 'Pin ↓' : 'Pin ↑'}
                </button>
              )}
            </span>
          )}
          {outOfBasinNote && (
            <span
              className="rounded-sm border border-amber-500/50 bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-amber-700 dark:text-amber-300"
              title={outOfBasinNote}
            >
              ⚠ Out-of-basin river gauge (not local HUC-12 creek)
            </span>
          )}
        </div>

        {activePoint ? (
          <div className="flex flex-wrap items-center gap-2.5 text-[10px] tabular-nums text-[#0F172A] dark:text-[#E6F1F8]">
            <span className="font-semibold">
              {activePoint.label === 'Now'
                ? 'Now'
                : formatDateTimeShort(activePoint.epochMillis)}
            </span>
            <span>
              Obs:{' '}
              {activePoint.observedStageFt != null
                ? `${activePoint.observedStageFt.toFixed(2)} ft`
                : '—'}
            </span>
            {hasOfficial && (
              <span style={{ color: officialColor }}>
                RFC:{' '}
                {activePoint.officialStageFt != null
                  ? `${activePoint.officialStageFt.toFixed(2)} ft`
                  : '—'}
              </span>
            )}
            <span className="text-[#0077B6] dark:text-[#00A8E8]">
              TR-55:{' '}
              {activePoint.predictedStageFt != null
                ? `${activePoint.predictedStageFt.toFixed(2)} ft`
                : '—'}
            </span>
            <span>QPF: {activePoint.precipInches.toFixed(2)} in</span>
            <span>Runoff: {activePoint.runoffCfs.toFixed(0)} cfs</span>
          </div>
        ) : (
          <div className="text-[10px] text-[#64748B] dark:text-[#8DA9C4]">
            Hover chart to scrub values
          </div>
        )}
      </div>

      <div ref={chartBoxRef} className="min-h-0 w-full flex-1 overflow-hidden">
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          className="block h-full w-full cursor-crosshair select-none"
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverIdx(null)}
        >
          {/* Horizontal Stage Grid */}
          {Array.from({ length: stageTicks + 1 }).map((_, i) => {
            const val = minStage + ((maxStage - minStage) * i) / stageTicks;
            const y = yStage(val);
            return (
              <g key={i}>
                <line
                  x1={pad.left}
                  x2={width - pad.right}
                  y1={y}
                  y2={y}
                  stroke={gridStroke}
                  strokeWidth="1"
                />
                <text
                  x={pad.left - 8}
                  y={y + 3}
                  textAnchor="end"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                  fill={textMuted}
                >
                  {val.toFixed(1)} ft
                </text>
              </g>
            );
          })}

          {/* Right axis precip labels */}
          {showPrecipTop && (
            <text
              x={width - pad.right + 8}
              y={precipTopY}
              fontSize="9.5"
              fontFamily="JetBrains Mono, monospace"
              fill={textMuted}
            >
              {maxPrecip.toFixed(2)}" QPF
            </text>
          )}
          {showPrecipBottom && (
            <text
              x={width - pad.right + 8}
              y={precipBottomY}
              fontSize="9.5"
              fontFamily="JetBrains Mono, monospace"
              fill={textMuted}
            >
              0.00"
            </text>
          )}

          {/* Inverted Precip bars at top of plot */}
          {timeline.map((pt, idx) => {
            if (pt.precipInches <= 0) return null;
            const h = Math.max(1.5, yPrecipHeight(pt.precipInches));
            return (
              <rect
                key={`p-${idx}`}
                x={xOf(idx) - barWidth / 2}
                y={pad.top}
                width={barWidth}
                height={h}
                fill={idx <= nowIndex ? 'rgba(72, 101, 129, 0.35)' : 'rgba(0, 119, 182, 0.42)'}
              />
            );
          })}

          {/* Flood stage threshold lines */}
          {thresholdLines.map((t) => {
            const y = yStage(t.value as number);
            return (
              <g key={t.label}>
                <line
                  x1={pad.left}
                  x2={width - pad.right}
                  y1={y}
                  y2={y}
                  stroke={t.color}
                  strokeWidth="1"
                  strokeDasharray="4 4"
                  opacity="0.75"
                />
                <text
                  x={width - pad.right + 8}
                  y={y + 3}
                  fontSize="9.5"
                  fontWeight="600"
                  fontFamily="JetBrains Mono, monospace"
                  fill={t.color}
                  stroke={labelHalo}
                  strokeWidth="3"
                  paintOrder="stroke"
                >
                  {t.label} {(t.value as number).toFixed(1)}
                </text>
              </g>
            );
          })}

          {/* NOW divider */}
          <line
            x1={xOf(nowIndex)}
            x2={xOf(nowIndex)}
            y1={pad.top}
            y2={pad.top + plotH}
            stroke={darkMode ? '#38BDF8' : '#0077B6'}
            strokeWidth="1"
            strokeDasharray="3 3"
            opacity="0.75"
          />
          <text
            x={xOf(nowIndex)}
            y={pad.top - 7}
            textAnchor="middle"
            fontSize="9.5"
            fontWeight="700"
            fontFamily="JetBrains Mono, monospace"
            fill={darkMode ? '#38BDF8' : '#0077B6'}
          >
            NOW
          </text>

          {/* Estimated Flood-Wave Arrival Window / Crest Marker */}
          {showArrival && arrivalInfo && (() => {
            if (!arrivalInfo.inWindow) {
              const edgeX = arrivalInfo.afterWindow ? width - pad.right - 4 : pad.left + 4;
              const anchor = arrivalInfo.afterWindow ? 'end' : 'start';
              const arrow = arrivalInfo.afterWindow ? '→' : '←';
              return (
                <g>
                  <line
                    x1={arrivalInfo.afterWindow ? width - pad.right : pad.left}
                    x2={arrivalInfo.afterWindow ? width - pad.right : pad.left}
                    y1={pad.top}
                    y2={pad.top + plotH}
                    stroke={arrivalColor}
                    strokeWidth="2.5"
                    strokeDasharray="4 3"
                  />
                  <text
                    x={edgeX}
                    y={pad.top + 12}
                    textAnchor={anchor}
                    fontSize="9.5"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                    fill={arrivalColor}
                    stroke={labelHalo}
                    strokeWidth="3.5"
                    paintOrder="stroke"
                  >
                    {arrow} ARRIVAL {arrivalInfo.sign > 0 ? '+' : '−'}
                    {arrivalInfo.midHrs.toFixed(1)}h ({formatDateTimeShort(arrivalInfo.midEpoch)})
                  </text>
                </g>
              );
            }
            const xMid = xOfEpoch(arrivalInfo.midEpoch);
            const xLeft = Math.max(pad.left, xOfEpoch(arrivalInfo.bandStartEpoch));
            const xRight = Math.min(width - pad.right, xOfEpoch(arrivalInfo.bandEndEpoch));
            const bandW = arrivalInfo.atGauge ? 0 : Math.max(4, xRight - xLeft);
            const tooCloseToNow = Math.abs(xMid - xOf(nowIndex)) < 96;
            const align: 'start' | 'middle' | 'end' =
              xMid > width - pad.right - 88
                ? 'end'
                : xMid < pad.left + 88
                  ? 'start'
                  : 'middle';
            const labelText = arrivalInfo.atGauge
              ? 'CREST AT PIN (~0h)'
              : `ARRIVAL ${arrivalInfo.sign > 0 ? '+' : '−'}${arrivalInfo.midHrs.toFixed(1)}h`;
            return (
              <g>
                {bandW > 0 && (
                  <rect
                    x={xLeft}
                    y={pad.top}
                    width={bandW}
                    height={plotH}
                    fill={darkMode ? 'rgba(45, 212, 191, 0.16)' : 'rgba(13, 148, 136, 0.14)'}
                  />
                )}
                <line
                  x1={xMid}
                  x2={xMid}
                  y1={pad.top}
                  y2={pad.top + plotH}
                  stroke={arrivalColor}
                  strokeWidth="1.8"
                  strokeDasharray="4 3"
                  opacity="0.95"
                />
                <text
                  x={xMid}
                  y={tooCloseToNow ? pad.top + 12 : pad.top - 7}
                  textAnchor={align}
                  fontSize="9.5"
                  fontWeight="700"
                  fontFamily="JetBrains Mono, monospace"
                  fill={arrivalColor}
                  stroke={labelHalo}
                  strokeWidth="3.5"
                  paintOrder="stroke"
                >
                  {labelText}
                </text>
              </g>
            );
          })()}

          {/* Local TR-55 reference curve (dashed cyan) */}
          {predictedPath && (
            <path
              d={predictedPath}
              fill="none"
              stroke={predColor}
              strokeWidth={hasOfficial ? '1.6' : '2'}
              strokeDasharray="5 3"
              strokeLinejoin="round"
              strokeLinecap="round"
              opacity={hasOfficial ? '0.8' : '1'}
            />
          )}

          {/* Authoritative NOAA RFC Forecast curve (bold violet) */}
          {officialPath && (
            <path
              d={officialPath}
              fill="none"
              stroke={officialColor}
              strokeWidth="2.5"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          )}

          {/* Official RFC Forecast sample dots */}
          {hasOfficial &&
            timeline.map((pt, idx) => {
              if (pt.officialStageFt == null || pt.label === 'Now') return null;
              const isPeak = idx === officialPeakIdx;
              return (
                <circle
                  key={`rfc-${idx}`}
                  cx={xOf(idx)}
                  cy={yStage(pt.officialStageFt)}
                  r={isPeak ? '3.5' : '2'}
                  fill={officialColor}
                  stroke={labelHalo}
                  strokeWidth={isPeak ? '1.5' : '0.8'}
                />
              );
            })}

          {/* Peak Crest callout badge on official RFC forecast */}
          {officialPeakPt && officialPeakPt.officialStageFt != null && (
            <text
              x={xOf(officialPeakIdx)}
              y={Math.max(pad.top + 10, yStage(officialPeakPt.officialStageFt) - 8)}
              textAnchor={xOf(officialPeakIdx) > width - pad.right - 44 ? 'end' : 'middle'}
              fontSize="9.5"
              fontWeight="700"
              fontFamily="JetBrains Mono, monospace"
              fill={officialColor}
              stroke={labelHalo}
              strokeWidth="3"
              paintOrder="stroke"
            >
              {officialPeakPt.officialStageFt.toFixed(2)} ft
            </text>
          )}

          {/* Observed stage curve */}
          {observedPath && (
            <path
              d={observedPath}
              fill="none"
              stroke={obsColor}
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          )}

          {/* X axis date/time ticks */}
          {xTicks.map((t, i) => (
            <text
              key={`x-${i}`}
              x={xOfEpoch(t.epoch)}
              y={height - 7}
              textAnchor={t.align}
              fontSize="10"
              fontWeight={t.isNow ? '600' : '400'}
              fontFamily="JetBrains Mono, monospace"
              fill={t.isNow ? (darkMode ? '#38BDF8' : '#0077B6') : textMuted}
            >
              {t.label}
            </text>
          ))}

          {/* Hover crosshair */}
          {hoverIdx != null && timeline[hoverIdx] && (
            <g>
              <line
                x1={xOf(hoverIdx)}
                x2={xOf(hoverIdx)}
                y1={pad.top}
                y2={pad.top + plotH}
                stroke={darkMode ? '#94A3B8' : '#475569'}
                strokeWidth="1"
              />
              {timeline[hoverIdx].observedStageFt != null && (
                <circle
                  cx={xOf(hoverIdx)}
                  cy={yStage(timeline[hoverIdx].observedStageFt as number)}
                  r="4"
                  fill={obsColor}
                  stroke={labelHalo}
                  strokeWidth="1.5"
                />
              )}
              {timeline[hoverIdx].officialStageFt != null && (
                <circle
                  cx={xOf(hoverIdx)}
                  cy={yStage(timeline[hoverIdx].officialStageFt as number)}
                  r="4.2"
                  fill={officialColor}
                  stroke={labelHalo}
                  strokeWidth="1.5"
                />
              )}
              {timeline[hoverIdx].predictedStageFt != null && (
                <circle
                  cx={xOf(hoverIdx)}
                  cy={yStage(timeline[hoverIdx].predictedStageFt as number)}
                  r="3.5"
                  fill={predColor}
                  stroke={labelHalo}
                  strokeWidth="1.5"
                />
              )}
            </g>
          )}
        </svg>
      </div>
    </div>
  );
};

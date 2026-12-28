/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import {
  APP_PHASE,
  APP_VERSION,
  PHASE_ROADMAP,
} from '../config/release';
import {
  FloodRiskLevel,
  RISK_META,
  RiverGauge,
  WatershedSnapshot,
} from '../types/hydrology';

interface MethodologyViewProps {
  snapshot: WatershedSnapshot | null;
  selectedGauge: RiverGauge | null;
}

export const MethodologyView: React.FC<MethodologyViewProps> = ({
  snapshot,
  selectedGauge,
}) => {
  const c = snapshot?.calculation ?? null;
  const im = c?.intermediates ?? null;

  const pipelineSteps = [
    {
      step: '01',
      title: 'Spatial Intersect (WBD HUC-12 & HUC-8)',
      body: 'Point-in-polygon queries against USGS National Map WBD Layer 6 (HUC-12 drainage geometry) and Layer 4 (HUC-8 sub-basin metadata) in EPSG:4326. Falls back to a synthetic 12-vertex ellipse (38.5 km² / 14.8 mi²) if outside WBD coverage.',
    },
    {
      step: '02',
      title: 'Adaptive BBox Gauge Discovery (NWIS + NWPS)',
      body: 'Queries active USGS NWIS instantaneous values (00065 stage, 00060 discharge, 00045 precip, PT24H) and NOAA NWPS flood categories over ±0.45° (~50 km lat). Expands automatically to ±0.95° if zero active gauges return. Joins on usgsId and strips sentinels <= -999 / <= -900.',
    },
    {
      step: '03',
      title: 'QPF Resolution (NWS Gridpoint → Open-Meteo)',
      body: 'Resolves NWS forecast office (cwa) and grid (gridX, gridY), expanding ISO-8601 validTime durations (mm / 25.4 evenly across hours). Automatically falls back to Open-Meteo hourly precipitation (in) when NWS data is unavailable.',
    },
    {
      step: '04',
      title: 'NRCS TR-55 SCS Runoff & Unit Hydrograph',
      body: 'Converts cumulative rainfall into hourly excess runoff pulses via the SCS Curve Number equation, then convolves with a triangular unit hydrograph (Tb = 2.67 × Tp) scaled by basin area (sq mi) and Time of Concentration (Tc).',
    },
    {
      step: '05',
      title: 'Stage-Discharge Routing & Risk Classification',
      body: 'Routes excess discharge onto the selected gauge using distance attenuation clamp(1 / (1 + dKm / 45), 0.35, 1.0), a Q^0.40 power-law stage relation, and decaying 3-hour dH/dt momentum. Takes the max severity of stage tier vs active NWS alert escalation.',
    },
  ];

  const liveEquations =
    c && im && snapshot
      ? [
          {
            label: 'Potential Maximum Retention (S)',
            formula: 'S = (1000 / CN) - 10',
            substituted: `(1000 / ${c.curveNumber}) - 10 = ${im.retentionSIn.toFixed(3)} in`,
          },
          {
            label: 'Initial Abstraction (Ia)',
            formula: 'Ia = 0.2 × S',
            substituted: `0.2 × ${im.retentionSIn.toFixed(3)} = ${im.initialAbstractionIn.toFixed(3)} in`,
          },
          {
            label: 'Time of Concentration (Tc)',
            formula: 'Tc = clamp(0.85 × A^0.38, 0.8, 18.0)',
            substituted: `0.85 × ${c.watershedAreaSqMi.toFixed(2)}^0.38 = ${c.timeOfConcentrationHrs.toFixed(2)} hr`,
          },
          {
            label: 'Unit Time to Peak (Tp) & Peak Factor (qp)',
            formula: 'Tp = max(0.5, 0.5 + 0.6×Tc)   |   qp = 484 × A / Tp',
            substituted: `Tp = ${im.timeToPeakUnitHrs.toFixed(2)} hr   |   qp = ${im.unitPeakFactorCfsPerIn.toFixed(1)} cfs/in`,
          },
          {
            label: 'Triangular UH Base Duration (Tb)',
            formula: 'Tb = max(2.0, Tp × 2.67)',
            substituted: `${im.baseDurationHrs.toFixed(2)} hr  (kernel = ${im.kernelLengthHrs} hourly steps)`,
          },
          {
            label: 'Distance Attenuation (w)',
            formula: 'w = clamp(1 / (1 + dKm / 45), 0.35, 1.0)',
            substituted: selectedGauge
              ? `1 / (1 + ${selectedGauge.distanceKm.toFixed(1)} / 45) = ${im.distanceAttenuation.toFixed(3)}`
              : 'Ungauged default = 0.750',
          },
          {
            label: 'Power-Law Stage Delta (ΔH)',
            formula: 'ΔH = ratingScale × (((Q0 + ΔQ×w) / Q0)^0.40 - 1)',
            substituted: `ratingScale = ${im.ratingScale.toFixed(2)} ft  |  Q0 = ${im.baselineFlowCfs.toFixed(1)} cfs  |  Peak = ${c.projectedPeakStageFt.toFixed(2)} ft`,
          },
        ]
      : [
          {
            label: 'Potential Maximum Retention (S)',
            formula: 'S = (1000 / CN) - 10',
            substituted: 'Load a basin to populate',
          },
          {
            label: 'Initial Abstraction (Ia)',
            formula: 'Ia = 0.2 × S',
            substituted: 'Load a basin to populate',
          },
          {
            label: 'Time of Concentration (Tc)',
            formula: 'Tc = clamp(0.85 × A^0.38, 0.8, 18.0)',
            substituted: 'Load a basin to populate',
          },
          {
            label: 'Unit Time to Peak (Tp) & Peak Factor (qp)',
            formula: 'Tp = max(0.5, 0.5 + 0.6×Tc)   |   qp = 484 × A / Tp',
            substituted: 'Load a basin to populate',
          },
          {
            label: 'Triangular UH Base Duration (Tb)',
            formula: 'Tb = max(2.0, Tp × 2.67)',
            substituted: 'Load a basin to populate',
          },
          {
            label: 'Distance Attenuation (w)',
            formula: 'w = clamp(1 / (1 + dKm / 45), 0.35, 1.0)',
            substituted: 'Load a basin to populate',
          },
          {
            label: 'Power-Law Stage Delta (ΔH)',
            formula: 'ΔH = ratingScale × (((Q0 + ΔQ×w) / Q0)^0.40 - 1)',
            substituted: 'Load a basin to populate',
          },
        ];

  return (
    <div className="h-full overflow-y-auto bg-[#F3F7FA] px-6 py-5 dark:bg-[#071524]">
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="relative overflow-hidden rounded-sm border border-[#284D6E] bg-[#0B1F33] text-white">
          <img
            src="./assets/aistudio/img_watershed_hero_0693856e.jpg"
            alt="BasinWatch topographic watershed network"
            className="absolute inset-0 h-full w-full object-cover opacity-35"
          />
          <div className="relative z-10 p-6">
            <div className="font-mono text-[11px] uppercase tracking-wider text-[#00A8E8]">
              BasinWatch Operations &amp; Hydrology Specification · {APP_PHASE} · v{APP_VERSION}
            </div>
            <h1 className="mt-1 text-2xl font-semibold">
              How BasinWatch Calculates &amp; Routes Flood Risk
            </h1>
            <p className="mt-2 max-w-3xl text-xs leading-relaxed text-[#E0F2FE]">
              Every calculation runs deterministically in TypeScript directly inside your browser,
              matching the Android NRCS TR-55 hydrology engine. Click anywhere on the map or search
              an address to pull live USGS &amp; NOAA feeds (or load an optional offline sample
              basin) and inspect live numbers substituted into every equation below.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-5">
          {pipelineSteps.map((item) => (
            <div
              key={item.step}
              className="rounded-sm border border-[#D0DCE5] bg-white p-3.5 dark:border-[#284D6E] dark:bg-[#10273D]"
            >
              <div className="font-mono text-xs font-bold text-[#0077B6] dark:text-[#00A8E8]">
                STEP {item.step}
              </div>
              <div className="mt-1 text-xs font-semibold text-[#0F172A] dark:text-white">
                {item.title}
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-[#486581] dark:text-[#A6C0D6]">
                {item.body}
              </p>
            </div>
          ))}
        </div>

        <div className="rounded-sm border border-[#D0DCE5] bg-white p-4 dark:border-[#284D6E] dark:bg-[#10273D]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAF0F5] pb-2 dark:border-[#284D6E]">
            <h2 className="text-sm font-semibold text-[#0F172A] dark:text-white">
              Hydrologic Equations (NRCS TR-55 &amp; Rating Curve)
            </h2>
            <span className="font-mono text-[11px] text-[#486581] dark:text-[#A6C0D6]">
              {snapshot
                ? `Active HUC-12: ${snapshot.watershed.huc12} · Gauge: ${selectedGauge?.siteCode ?? 'UNGAUGED'}`
                : 'No basin loaded'}
            </span>
          </div>
          <div className="mt-3 divide-y divide-[#EAF0F5] dark:divide-[#183652]">
            {liveEquations.map((eq) => (
              <div
                key={eq.label}
                className="grid grid-cols-1 gap-1 py-2.5 md:grid-cols-12 md:items-center"
              >
                <div className="text-xs font-medium text-[#0F172A] md:col-span-4 dark:text-white">
                  {eq.label}
                </div>
                <div className="font-mono text-[11px] text-[#486581] md:col-span-4 dark:text-[#A6C0D6]">
                  {eq.formula}
                </div>
                <div className="font-mono text-[11px] font-semibold text-[#0077B6] md:col-span-4 md:text-right dark:text-[#00A8E8]">
                  {eq.substituted}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="rounded-sm border border-[#D0DCE5] bg-white p-4 dark:border-[#284D6E] dark:bg-[#10273D]">
            <h2 className="text-sm font-semibold text-[#0F172A] dark:text-white">
              Confidence Score Trace {c ? `(${c.confidenceScorePct}%)` : '(Base 94%)'}
            </h2>
            {c && im ? (
              <div className="mt-3 space-y-2 text-xs">
                <div className="flex items-center justify-between font-mono">
                  <span className="text-[#486581] dark:text-[#A6C0D6]">Baseline</span>
                  <span className="font-semibold text-[#0F172A] dark:text-white">94%</span>
                </div>
                {im.confidenceDeductions.length === 0 ? (
                  <div className="border-t border-[#EAF0F5] pt-2 text-[11px] text-[#1B8A5A] dark:border-[#183652]">
                    No deductions applied for this basin configuration.
                  </div>
                ) : (
                  im.confidenceDeductions.map((d) => (
                    <div
                      key={d.reason}
                      className="flex items-center justify-between border-t border-[#EAF0F5] pt-2 font-mono text-[11px] dark:border-[#183652]"
                    >
                      <span className="text-[#486581] dark:text-[#A6C0D6]">{d.reason}</span>
                      <span className="font-semibold text-[#DC2626]">{d.delta}%</span>
                    </div>
                  ))
                )}
              </div>
            ) : (
              <p className="mt-2 text-xs text-[#486581] dark:text-[#A6C0D6]">
                Confidence starts at 94% with explicit deductions for ungauged basins (-32),
                gauge distance &gt;25 km (-12) or &gt;60 km (-14), bankfull estimates (-6),
                synthetic fallback polygons (-10), and missing QPF (-15), clamped 35–98%.
              </p>
            )}
          </div>

          <div className="rounded-sm border border-[#D0DCE5] bg-white p-4 dark:border-[#284D6E] dark:bg-[#10273D]">
            <h2 className="text-sm font-semibold text-[#0F172A] dark:text-white">
              Warning Tier Definitions
            </h2>
            <div className="mt-3 space-y-2">
              {Object.values(FloodRiskLevel).map((lvl) => {
                const meta = RISK_META[lvl];
                return (
                  <div key={lvl} className="flex items-start gap-2.5 text-xs">
                    <span
                      className="w-24 shrink-0 font-mono text-[11px] font-semibold"
                      style={{ color: meta.colorHex }}
                    >
                      {meta.glyph} {meta.shortBadge}
                    </span>
                    <span className="text-[11px] text-[#486581] dark:text-[#A6C0D6]">
                      {meta.description}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="rounded-sm border border-[#D0DCE5] bg-white p-4 dark:border-[#284D6E] dark:bg-[#10273D]">
          <h2 className="text-sm font-semibold text-[#0F172A] dark:text-white">
            Phased Desktop Development Roadmap
          </h2>
          <div className="mt-3 divide-y divide-[#EAF0F5] dark:divide-[#183652]">
            {PHASE_ROADMAP.map((item) => (
              <div
                key={item.phase}
                className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
              >
                <div className="flex items-center gap-3">
                  <span className="w-20 font-mono text-[11px] font-semibold text-[#0077B6] dark:text-[#00A8E8]">
                    {item.phase} · {item.version}
                  </span>
                  <span className="text-[#0F172A] dark:text-[#E6F1F8]">{item.title}</span>
                </div>
                <span
                  className={`font-mono text-[10px] uppercase ${
                    item.status === 'active'
                      ? 'font-semibold text-[#00A8E8]'
                      : item.status === 'done'
                        ? 'font-semibold text-[#1B8A5A]'
                        : 'text-[#64748B] dark:text-[#8DA9C4]'
                  }`}
                >
                  {item.status === 'active'
                    ? '● Current Build'
                    : item.status === 'done'
                      ? '✓ Complete'
                      : 'Planned'}
                </span>
              </div>
            ))}
          </div>
          <p className="mt-4 border-t border-[#EAF0F5] pt-3 text-[11px] text-[#64748B] dark:border-[#183652] dark:text-[#8DA9C4]">
            Independent Tool Notice: BasinWatch Desktop is an independent hydrology visualization
            and modeling utility. It is not affiliated with, endorsed by, or an official warning
            service of NOAA, NWS, or USGS. Always follow official emergency directives.
          </p>
        </div>
      </div>
    </div>
  );
};

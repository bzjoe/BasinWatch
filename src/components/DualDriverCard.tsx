/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { computeDualDriverScreening } from '../lib/dualDriver';
import {
  FloodRiskLevel,
  RISK_META,
  RiverGauge,
  WatershedSnapshot,
} from '../types/hydrology';

interface DualDriverCardProps {
  snapshot: WatershedSnapshot;
  selectedGauge: RiverGauge;
  showOutOfBasinVector: boolean;
  onToggleOutOfBasinVector: () => void;
  onInspectGaugeStage?: () => void;
  onInspectLocalReach?: () => void;
}

function fmtCfs(val: number | null | undefined): string {
  if (val == null || !Number.isFinite(val)) return 'N/A';
  return val < 100 ? val.toFixed(1) : Math.round(val).toLocaleString();
}

export const DualDriverCard: React.FC<DualDriverCardProps> = ({
  snapshot,
  selectedGauge,
  showOutOfBasinVector,
  onToggleOutOfBasinVector,
  onInspectGaugeStage,
  onInspectLocalReach,
}) => {
  const calc = snapshot.calculation;
  const isOut = selectedGauge.basinRelation === 'out-of-basin';
  const gaugeTag = selectedGauge.nwpsLid || selectedGauge.siteCode;
  const actionFt = selectedGauge.thresholds.actionFt;

  const screening = computeDualDriverScreening(snapshot, selectedGauge);
  const { gaugePeakFt, tailwaterRisk, creekActive, creekElevated, tailwaterAtAction, tailwaterNearAction } =
    screening;
  const tailwaterMeta = RISK_META[tailwaterRisk];
  const nwmCur = calc.nwmCurrentFlowCfs ?? null;
  const nwmPeak = calc.nwmPeakFlowCfs ?? null;

  const watchTitle = screening.statusTitle;
  const watchNote = screening.statusNote;
  let watchTone =
    'border-[#1B8A5A]/45 bg-[#1B8A5A]/10 text-[#14532D] dark:border-[#34D399]/35 dark:bg-[#052E16]/45 dark:text-[#A7F3D0]';

  if (tailwaterAtAction && creekActive) {
    watchTone =
      'border-red-500/60 bg-red-500/10 text-red-800 dark:border-red-400/50 dark:bg-red-950/45 dark:text-red-200';
  } else if (tailwaterAtAction) {
    watchTone =
      'border-amber-500/60 bg-amber-500/10 text-amber-800 dark:border-amber-400/50 dark:bg-amber-950/40 dark:text-amber-200';
  } else if (creekActive) {
    watchTone =
      'border-[#0D9488]/60 bg-[#0D9488]/10 text-[#0F766E] dark:border-[#2DD4BF]/45 dark:bg-[#042F2E]/50 dark:text-[#99F6E4]';
  } else if (tailwaterNearAction) {
    watchTone =
      'border-amber-500/50 bg-amber-500/10 text-amber-800 dark:border-amber-400/40 dark:bg-amber-950/35 dark:text-amber-200';
  }

  return (
    <section className={`rounded-sm border p-2.5 text-[10px] leading-snug ${watchTone}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[9.5px] font-bold uppercase tracking-wider">
          Dual Screening · {watchTitle}
        </span>
      </div>
      <p className="mt-1 opacity-95">{watchNote}</p>

      <div className="mt-2 grid grid-cols-2 gap-1.5 font-mono text-[9.5px] text-[#0F172A] dark:text-[#E6F1F8]">
        {/* Local Creek / Reach Driver */}
        <div className="rounded-sm border border-[#D0DCE5] bg-white/85 p-1.5 dark:border-[#284D6E] dark:bg-[#071524]/90">
          <div className="flex items-center justify-between gap-1 text-[8.5px] uppercase text-[#64748B] dark:text-[#8DA9C4]">
            <span>Local Reach</span>
            <span
              className={
                creekElevated
                  ? 'font-bold text-amber-600 dark:text-amber-400'
                  : creekActive
                    ? 'font-semibold text-[#0D9488] dark:text-[#2DD4BF]'
                    : 'text-[#1B8A5A] dark:text-[#34D399]'
              }
            >
              {creekElevated ? 'ELEV' : creekActive ? 'ACTV' : 'LOW'}
            </span>
          </div>
          <div className="mt-0.5 truncate font-semibold">
            {snapshot.nwmReach?.reachName || snapshot.watershed.name}
          </div>
          <div className="mt-0.5 tabular-nums text-[#486581] dark:text-[#A6C0D6]">
            {nwmCur != null ? `NWM ${fmtCfs(nwmCur)} cfs` : `TR-55 ${fmtCfs(calc.peakRunoffCfs)} cfs`}
          </div>
          <div className="tabular-nums text-[9px] text-[#64748B] dark:text-[#8DA9C4]">
            {nwmPeak != null
              ? `18h pk ${fmtCfs(nwmPeak)} · QPF ${calc.totalForecastPrecip24hIn.toFixed(2)}"`
              : `QPF 24h ${calc.totalForecastPrecip24hIn.toFixed(2)}" · CN ${calc.effectiveCurveNumber ?? calc.curveNumber}`}
          </div>
        </div>

        {/* Receiving-River Tailwater Driver */}
        <div className="rounded-sm border border-[#D0DCE5] bg-white/85 p-1.5 dark:border-[#284D6E] dark:bg-[#071524]/90">
          <div className="flex items-center justify-between gap-1 text-[8.5px] uppercase text-[#64748B] dark:text-[#8DA9C4]">
            <span>{isOut ? 'Tailwater' : 'River Gauge'}</span>
            <span className="font-bold" style={{ color: tailwaterMeta.colorHex }}>
              {tailwaterMeta.shortBadge}
            </span>
          </div>
          <div className="mt-0.5 truncate font-semibold">
            {gaugeTag}{' '}
            <span className="font-normal text-[#64748B] dark:text-[#8DA9C4]">
              ({selectedGauge.distanceKm.toFixed(1)} km)
            </span>
          </div>
          <div className="mt-0.5 tabular-nums text-[#486581] dark:text-[#A6C0D6]">
            Obs {selectedGauge.currentStageFt != null ? `${selectedGauge.currentStageFt.toFixed(1)} ft` : 'N/A'}
            {gaugePeakFt != null ? ` → ${gaugePeakFt.toFixed(1)} ft` : ''}
          </div>
          <div className="tabular-nums text-[9px] text-[#64748B] dark:text-[#8DA9C4]">
            Action {actionFt != null ? `${actionFt.toFixed(1)} ft` : 'N/A'}
            {snapshot.catfim && !snapshot.catfim.mapped ? ' · no CatFIM' : ''}
          </div>
        </div>
      </div>

      {(isOut || onInspectLocalReach) && (
        <div className="mt-2 flex items-center justify-between gap-2 font-mono text-[9px]">
          {isOut ? (
            <button
              type="button"
              onClick={onToggleOutOfBasinVector}
              className="rounded-sm border border-current/35 bg-white/50 px-1.5 py-0.5 font-semibold hover:bg-white/80 dark:bg-[#071524]/60 dark:hover:bg-[#0B1F33]"
            >
              {showOutOfBasinVector ? 'Hide Ref Line' : 'Show Ref Line'}
            </button>
          ) : (
            <span className="opacity-80">
              {calc.runoffAreaSource === 'NLDI_REACH_BASIN'
                ? `TR-55 narrowed: ${calc.watershedAreaSqMi.toFixed(2)} sq mi (NLDI)`
                : `TR-55 area: ${calc.watershedAreaSqMi.toFixed(1)} sq mi (HUC-12)`}
            </span>
          )}
          {isOut && onInspectGaugeStage && (
            <button
              type="button"
              onClick={onInspectGaugeStage}
              className="underline opacity-90 hover:opacity-100"
            >
              Inspect {gaugeTag} Stage →
            </button>
          )}
          {!isOut && onInspectLocalReach && (
            <button
              type="button"
              onClick={onInspectLocalReach}
              className="underline opacity-90 hover:opacity-100"
            >
              Local Reach NWM →
            </button>
          )}
        </div>
      )}
    </section>
  );
};

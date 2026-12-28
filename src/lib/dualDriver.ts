/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { FloodRiskLevel, RiverGauge, WatershedSnapshot } from '../types/hydrology';

export interface DualDriverScreening {
  statusTitle: string;
  statusNote: string;
  creekLevel: 'LOW' | 'ACTV' | 'ELEV';
  creekActive: boolean;
  creekElevated: boolean;
  nwmRatio: number | null;
  gaugePeakFt: number | null;
  tailwaterRisk: FloodRiskLevel;
  tailwaterAtAction: boolean;
  tailwaterNearAction: boolean;
}

export function getGaugePeakStageFt(gauge: RiverGauge | null): number | null {
  if (!gauge) return null;
  let peak: number | null = gauge.currentStageFt ?? null;
  if (gauge.officialForecast) {
    for (const pt of gauge.officialForecast) {
      if (pt.stageFt != null && (peak == null || pt.stageFt > peak)) {
        peak = pt.stageFt;
      }
    }
  }
  return peak;
}

function classifyStageRisk(stageFt: number | null, gauge: RiverGauge): FloodRiskLevel {
  if (stageFt == null) return gauge.currentRisk;
  const t = gauge.thresholds;
  if (t.majorFt != null && stageFt >= t.majorFt) return FloodRiskLevel.MAJOR;
  if (t.moderateFt != null && stageFt >= t.moderateFt) return FloodRiskLevel.MODERATE;
  if (t.minorFt != null && stageFt >= t.minorFt) return FloodRiskLevel.MINOR;
  if (t.actionFt != null && stageFt >= t.actionFt) return FloodRiskLevel.ACTION;
  return FloodRiskLevel.NORMAL;
}

export function computeDualDriverScreening(
  snapshot: WatershedSnapshot,
  selectedGauge: RiverGauge | null,
): DualDriverScreening {
  const calc = snapshot.calculation;
  const nwmCur = calc.nwmCurrentFlowCfs ?? null;
  const nwmPeak = calc.nwmPeakFlowCfs ?? null;
  const nwmRatio = nwmCur != null && nwmCur > 0 && nwmPeak != null ? nwmPeak / nwmCur : null;
  const creekActive =
    calc.totalForecastPrecip24hIn >= 0.5 ||
    (nwmRatio != null && nwmRatio >= 1.4) ||
    calc.peakRunoffCfs >= 150;
  const creekElevated =
    calc.totalForecastPrecip24hIn >= 1.25 ||
    (nwmRatio != null && nwmRatio >= 2.0) ||
    calc.peakRunoffCfs >= 500;
  const creekLevel: 'LOW' | 'ACTV' | 'ELEV' = creekElevated
    ? 'ELEV'
    : creekActive
      ? 'ACTV'
      : 'LOW';

  if (!selectedGauge) {
    return {
      statusTitle: creekActive ? 'Local Creek Dominant (No Gauge)' : 'Local Reach Only (No Gauge)',
      statusNote: creekActive
        ? 'No active receiving-river gauge selected; localized upstream rainfall and tributary runoff drive primary risk.'
        : 'No active receiving-river gauge selected; local tributary runoff currently remains low.',
      creekLevel,
      creekActive,
      creekElevated,
      nwmRatio,
      gaugePeakFt: null,
      tailwaterRisk: FloodRiskLevel.NORMAL,
      tailwaterAtAction: false,
      tailwaterNearAction: false,
    };
  }

  const gaugePeakFt = getGaugePeakStageFt(selectedGauge);
  const tailwaterRisk = classifyStageRisk(gaugePeakFt, selectedGauge);
  const actionFt = selectedGauge.thresholds.actionFt;
  const tailwaterAtAction = tailwaterRisk !== FloodRiskLevel.NORMAL;
  const tailwaterNearAction =
    !tailwaterAtAction && actionFt != null && gaugePeakFt != null && gaugePeakFt >= actionFt - 5;

  let statusTitle = 'Both Drivers Low';
  let statusNote =
    'Receiving-river tailwater stays well below Action and local tributary runoff is low.';

  if (tailwaterAtAction && creekActive) {
    statusTitle = 'Compound / Backwater Watch';
    statusNote =
      'High receiving-river tailwater and active local runoff overlap—drainage at the mouth may be impeded. Treat the higher driver as controlling.';
  } else if (tailwaterAtAction) {
    statusTitle = 'Backwater Dominant';
    statusNote =
      'Receiving river reaches Action/Flood threshold and can back water up the lower tributary regardless of local rain.';
  } else if (creekActive) {
    statusTitle = 'Local Creek Dominant';
    statusNote =
      'Receiving river stays below Action; localized upstream rainfall and tributary runoff drive primary risk.';
  } else if (tailwaterNearAction) {
    statusTitle = 'Monitor Tailwater';
    statusNote = `Receiving river peak is within 5 ft of Action (${actionFt?.toFixed(1)} ft). Keep an eye on confluence backwater if rain develops.`;
  }

  return {
    statusTitle,
    statusNote,
    creekLevel,
    creekActive,
    creekElevated,
    nwmRatio,
    gaugePeakFt,
    tailwaterRisk,
    tailwaterAtAction,
    tailwaterNearAction,
  };
}

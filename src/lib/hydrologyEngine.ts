/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  AntecedentConditions,
  FloodRiskLevel,
  FloodThresholds,
  HourlyPrecipForecast,
  HydrologyCalculation,
  HydrologyPoint,
  NldiBasinPolygon,
  NwmReachForecast,
  RISK_META,
  RiverGauge,
  StreamStatsBasin,
  WatershedBoundary,
  WeatherAlertItem,
} from '../types/hydrology';

/**
 * Standard NRCS (SCS) Antecedent Moisture Condition Curve Number adjustment.
 * Ref: USDA NRCS National Engineering Handbook, Part 630, Chapter 10.
 */
export function adjustCurveNumberForAmc(
  baseCn: number,
  amcClass: 'AMC_I' | 'AMC_II' | 'AMC_III' | undefined,
): number {
  const cn = clamp(baseCn, 40, 98);
  if (amcClass === 'AMC_I') {
    return Math.round(clamp((4.2 * cn) / (10.0 - 0.058 * cn), 30, 98));
  }
  if (amcClass === 'AMC_III') {
    return Math.round(clamp((23.0 * cn) / (10.0 + 0.13 * cn), 40, 99));
  }
  return Math.round(cn);
}

const HOURS_PAST_WINDOW = 24;
const HOURS_FORECAST_WINDOW = 48;
const HOUR_MS = 3_600_000;

function clamp(val: number, minVal: number, maxVal: number): number {
  return Math.max(minVal, Math.min(maxVal, val));
}

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Deterministic spherical Haversine distance (R = 6,371.0 km).
 * Matches Android HydrologyEngine.haversineKm().
 */
export function haversineKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const earthRadiusKm = 6371.0;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return earthRadiusKm * c;
}

export function classifyStageRisk(
  stageFt: number | null,
  thresholds: FloodThresholds,
): FloodRiskLevel {
  if (stageFt == null) return FloodRiskLevel.NORMAL;
  if (thresholds.majorFt != null && stageFt >= thresholds.majorFt) return FloodRiskLevel.MAJOR;
  if (thresholds.moderateFt != null && stageFt >= thresholds.moderateFt)
    return FloodRiskLevel.MODERATE;
  if (thresholds.minorFt != null && stageFt >= thresholds.minorFt) return FloodRiskLevel.MINOR;
  if (thresholds.actionFt != null && stageFt >= thresholds.actionFt) return FloodRiskLevel.ACTION;
  return FloodRiskLevel.NORMAL;
}

/**
 * Generates hydraulic bankfull reference thresholds when an upstream/small-watershed
 * USGS gauge does not have published NOAA NWPS flood categories.
 */
export function deriveFallbackThresholds(
  observedStages: number[],
  currentStageFt: number | null,
): FloodThresholds {
  const base =
    observedStages.length > 0
      ? Math.min(...observedStages)
      : currentStageFt != null
        ? currentStageFt
        : 2.0;
  const spread =
    observedStages.length >= 2
      ? Math.max(0.8, Math.max(...observedStages) - base)
      : 1.2;

  const round2 = (n: number) => Math.round(n * 100) / 100;
  const action = round2(base + Math.max(2.5, spread * 1.4));
  const minor = round2(action + 1.8);
  const moderate = round2(minor + 2.5);
  const major = round2(moderate + 3.5);

  return {
    actionFt: action,
    minorFt: minor,
    moderateFt: moderate,
    majorFt: major,
    source: 'Hydraulic Bankfull Estimate (Small Watershed)',
  };
}

export function computeRateOfRiseFtPerHr(
  readings: Array<[number, number]>,
): number {
  if (readings.length < 2) return 0.0;
  const sorted = [...readings].sort((a, b) => a[0] - b[0]);
  const latest = sorted[sorted.length - 1];
  const cutoff = latest[0] - 3 * HOUR_MS;
  const olderMatches = sorted.filter((pt) => pt[0] <= cutoff);
  const anchor = olderMatches.length > 0 ? olderMatches[olderMatches.length - 1] : sorted[0];
  const dtHours = (latest[0] - anchor[0]) / HOUR_MS;
  if (dtHours < 0.25) return 0.0;
  return (latest[1] - anchor[1]) / dtHours;
}

export function classifyNwsAlertRisk(alerts: WeatherAlertItem[]): FloodRiskLevel {
  let maxRisk = FloodRiskLevel.NORMAL;
  for (const alert of alerts) {
    const ev = alert.event.toLowerCase();
    let r = FloodRiskLevel.NORMAL;
    if (ev.includes('flash flood warning') || ev.includes('flood emergency')) {
      r = FloodRiskLevel.MAJOR;
    } else if (ev.includes('flood warning')) {
      r = FloodRiskLevel.MODERATE;
    } else if (ev.includes('flood watch') || ev.includes('flood advisory')) {
      r = FloodRiskLevel.ACTION;
    }
    if (RISK_META[r].severityOrder > RISK_META[maxRisk].severityOrder) {
      maxRisk = r;
    }
  }
  return maxRisk;
}

function formatHourLabel(epochMillis: number): string {
  const d = new Date(epochMillis);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Deterministic NRCS TR-55 (SCS Curve Number) + Triangular Unit Hydrograph
 * + Stage-Discharge Rating Curve engine (1:1 port of Android HydrologyEngine.kt).
 */
export function calculateHydrology(
  watershed: WatershedBoundary,
  selectedGauge: RiverGauge | null,
  precipForecast: HourlyPrecipForecast[],
  activeAlerts: WeatherAlertItem[],
  curveNumber: number,
  nowMillis: number = Date.now(),
  options?: {
    antecedent?: AntecedentConditions | null;
    nwmReach?: NwmReachForecast | null;
    nldiBasin?: NldiBasinPolygon | null;
    streamStatsBasin?: StreamStatsBasin | null;
    useAmcAdjustment?: boolean;
    channelDistanceKm?: number | null;
    channelDistanceSource?: 'nldi-flowline' | 'haversine-1.25x';
  },
): HydrologyCalculation {
  const nldiBasin = options?.nldiBasin ?? null;
  const ssBasin = options?.streamStatsBasin ?? null;
  const hucAreaSqMi = Math.max(1.0, watershed.areaSqMi);
  // Priority for narrowing TR-55 local runoff:
  // 1. Valid StreamStats pour-point basin (smallest & exact to the snapped pin)
  // 2. USGS NLDI reach contributing basin (when smaller than HUC-12)
  // 3. Containing HUC-12 watershed
  const validSs =
    ssBasin != null &&
    ssBasin.areaSqMi > 0.05 &&
    ssBasin.areaSqMi < hucAreaSqMi * 0.98;
  const validNldi =
    nldiBasin != null &&
    nldiBasin.areaSqMi > 0.05 &&
    nldiBasin.areaSqMi < hucAreaSqMi * 0.95;
  const useSsArea =
    validSs && (!validNldi || ssBasin.areaSqMi <= nldiBasin.areaSqMi * 1.02);
  const useNldiArea = !useSsArea && validNldi;
  const areaSqMi = useSsArea
    ? Math.max(0.25, ssBasin.areaSqMi)
    : useNldiArea
      ? Math.max(0.25, nldiBasin.areaSqMi)
      : hucAreaSqMi;
  const runoffAreaSource: 'STREAMSTATS_POURPOINT' | 'NLDI_REACH_BASIN' | 'HUC12' = useSsArea
    ? 'STREAMSTATS_POURPOINT'
    : useNldiArea
      ? 'NLDI_REACH_BASIN'
      : 'HUC12';
  const runoffAreaLabel = useSsArea
    ? `StreamStats (${ssBasin.stateCode} pour-point)`
    : useNldiArea
      ? `${options?.nwmReach?.reachName || `Reach ${nldiBasin.comid}`} (NLDI)`
      : `HUC-12 ${watershed.huc12}`;
  const baseCn = Math.round(clamp(curveNumber, 40, 98));
  const antecedent = options?.antecedent ?? null;
  const nwmReach = options?.nwmReach ?? null;
  const useAmc = Boolean(options?.useAmcAdjustment && antecedent);
  const cn = useAmc
    ? adjustCurveNumberForAmc(baseCn, antecedent?.amcClass)
    : baseCn;

  // 1. SCS Potential Maximum Retention (S) & Initial Abstraction (Ia)
  const retentionS = 1000.0 / cn - 10.0;
  const initialAbstraction = 0.2 * retentionS;

  // 2. Small-watershed Time of Concentration (Tc) scaled by drainage area
  const tcHours = clamp(0.85 * Math.pow(areaSqMi, 0.38), 0.8, 18.0);
  const lagHours = 0.6 * tcHours;
  const timeToPeakUnit = Math.max(0.5, 0.5 + lagHours);
  const unitPeakFactor = (484.0 * areaSqMi) / timeToPeakUnit;

  // Hourly forecast buckets for 48 hours from current hour boundary
  const currentHourEpoch = Math.floor(nowMillis / HOUR_MS) * HOUR_MS;
  const hourlyPrecip = new Array<number>(HOURS_FORECAST_WINDOW).fill(0);
  for (let idx = 0; idx < HOURS_FORECAST_WINDOW; idx++) {
    const start = currentHourEpoch + idx * HOUR_MS;
    const end = start + HOUR_MS;
    hourlyPrecip[idx] = precipForecast
      .filter((p) => p.epochMillis >= start && p.epochMillis < end)
      .reduce((acc, p) => acc + p.precipInches, 0);
  }

  const total24h = hourlyPrecip.slice(0, 24).reduce((a, b) => a + b, 0);
  const total48h = hourlyPrecip.reduce((a, b) => a + b, 0);

  // 3. Incremental SCS Excess Runoff per hour
  let cumulativeP = 0;
  let prevCumulativeQ = 0;
  const excessPerHour = new Array<number>(HOURS_FORECAST_WINDOW).fill(0);
  for (let h = 0; h < HOURS_FORECAST_WINDOW; h++) {
    cumulativeP += hourlyPrecip[h];
    const cumQ =
      cumulativeP > initialAbstraction
        ? Math.pow(cumulativeP - initialAbstraction, 2) /
          (cumulativeP - initialAbstraction + retentionS)
        : 0.0;
    excessPerHour[h] = Math.max(0.0, cumQ - prevCumulativeQ);
    prevCumulativeQ = cumQ;
  }
  const excess24h = excessPerHour.slice(0, 24).reduce((a, b) => a + b, 0);

  // 4. Triangular Unit Hydrograph Convolution
  const recessionRatio = 1.67;
  const baseDurationHrs = Math.max(2.0, timeToPeakUnit * (1.0 + recessionRatio));
  const kernelLen = Math.round(clamp(Math.floor(baseDurationHrs) + 2, 3, 36));
  const unitKernel = new Array<number>(kernelLen).fill(0);
  for (let k = 0; k < kernelLen; k++) {
    const t = k + 0.5;
    if (t <= timeToPeakUnit) {
      unitKernel[k] = unitPeakFactor * (t / timeToPeakUnit);
    } else if (t < baseDurationHrs) {
      unitKernel[k] =
        unitPeakFactor *
        (1.0 - (t - timeToPeakUnit) / (baseDurationHrs - timeToPeakUnit));
    } else {
      unitKernel[k] = 0.0;
    }
  }

  const runoffCfs = new Array<number>(HOURS_FORECAST_WINDOW).fill(0);
  for (let h = 0; h < HOURS_FORECAST_WINDOW; h++) {
    const excess = excessPerHour[h];
    if (excess > 0.0) {
      for (let k = 0; k < kernelLen; k++) {
        const targetHour = h + k;
        if (targetHour < HOURS_FORECAST_WINDOW) {
          runoffCfs[targetHour] += excess * unitKernel[k];
        }
      }
    }
  }

  // 5. Stage-Discharge Rating Curve Projection
  const isOutOfBasinGauge = selectedGauge?.basinRelation === 'out-of-basin';
  const hasNwmReach =
    nwmReach != null &&
    (nwmReach.shortRangePoints.length > 0 || nwmReach.analysisPoints.length > 0);
  const useNwmAsPrimary =
    hasNwmReach && (!selectedGauge || isOutOfBasinGauge);

  const baselineStage = useNwmAsPrimary
    ? Math.max(0.8, Math.pow(Math.max(1.0, nwmReach?.currentFlowCfs ?? areaSqMi * 1.4), 0.22))
    : (selectedGauge?.currentStageFt ?? 1.8);
  const baselineFlow = useNwmAsPrimary
    ? Math.max(5.0, nwmReach?.currentFlowCfs ?? areaSqMi * 1.6)
    : Math.max(15.0, selectedGauge?.currentFlowCfs ?? areaSqMi * 1.6);
  const currentRateOfRise = useNwmAsPrimary ? 0.0 : (selectedGauge?.rateOfRiseFtPerHr ?? 0.0);
  const distanceAttenuation = useNwmAsPrimary
    ? 1.0
    : selectedGauge
      ? clamp(1.0 / (1.0 + selectedGauge.distanceKm / 45.0), 0.35, 1.0)
      : 0.75;
  const ratingScale = Math.max(1.6, baselineStage * 0.48);

  const predictedStage = new Array<number>(HOURS_FORECAST_WINDOW).fill(baselineStage);
  let peakStage = baselineStage;
  let peakHourIdx = 0;

  for (let h = 0; h < HOURS_FORECAST_WINDOW; h++) {
    const momentumDelta =
      currentRateOfRise > 0.0
        ? currentRateOfRise * Math.min(h + 1.0, 4.0) * Math.pow(0.85, h * 0.25)
        : currentRateOfRise * Math.min(h + 1.0, 2.0) * 0.35;

    const effectiveDeltaQ = runoffCfs[h] * distanceAttenuation;
    const ratio = (baselineFlow + effectiveDeltaQ) / baselineFlow;
    const runoffStageDelta = ratingScale * (Math.pow(ratio, 0.4) - 1.0);

    const stageAtH = Math.max(0.1, baselineStage + momentumDelta + runoffStageDelta);
    predictedStage[h] = stageAtH;
    if (stageAtH > peakStage) {
      peakStage = stageAtH;
      peakHourIdx = h;
    }
  }

  // 6. Check for authoritative NOAA RFC official forecast series on selected gauge
  const validOfficialForecast = (!useNwmAsPrimary ? (selectedGauge?.officialForecast ?? []) : [])
    .filter((pt) => pt.stageFt != null && pt.epochMillis >= currentHourEpoch - 2 * HOUR_MS)
    .sort((a, b) => a.epochMillis - b.epochMillis);

  const hasOfficialForecast = validOfficialForecast.length > 0;
  const rfcLabel = selectedGauge?.rfcAbbreviation || 'RFC';
  const forecastSource: 'NOAA_RFC' | 'NOAA_NWM' | 'NRCS_TR55' = hasOfficialForecast
    ? 'NOAA_RFC'
    : useNwmAsPrimary
      ? 'NOAA_NWM'
      : 'NRCS_TR55';
  const forecastSourceLabel = hasOfficialForecast
    ? `NOAA ${rfcLabel} Official Forecast`
    : useNwmAsPrimary
      ? `NOAA NWM Reach Flow (${nwmReach?.reachName || `COMID ${nwmReach?.reachId}`}) + TR-55`
      : 'Local NRCS TR-55 Model';

  let officialPeakStageFt: number | null = null;
  let officialPeakTimeIso: string | null = null;
  let officialPeakFlowCfs: number | null = null;
  let officialPeakEpoch: number | null = null;

  if (hasOfficialForecast) {
    for (const pt of validOfficialForecast) {
      const stage = pt.stageFt as number;
      if (officialPeakStageFt == null || stage > officialPeakStageFt) {
        officialPeakStageFt = stage;
        officialPeakTimeIso = pt.timestampIso;
        officialPeakFlowCfs = pt.flowCfs;
        officialPeakEpoch = pt.epochMillis;
      }
    }
  }

  const lastFcstEpoch = hasOfficialForecast
    ? validOfficialForecast[validOfficialForecast.length - 1].epochMillis
    : currentHourEpoch + HOURS_FORECAST_WINDOW * HOUR_MS;
  const forecastHorizonHrs = hasOfficialForecast
    ? Math.round(
        clamp(Math.ceil((lastFcstEpoch - currentHourEpoch) / HOUR_MS), HOURS_FORECAST_WINDOW, 168),
      )
    : HOURS_FORECAST_WINDOW;

  // 7. Build unified timeline (-24h observed + Now + +48h TR-55 + exact RFC forecast points)
  const timeline: HydrologyPoint[] = [];
  const gaugeReadings = selectedGauge?.readings24h ?? [];

  for (let offset = -HOURS_PAST_WINDOW; offset < 0; offset++) {
    const bucketStart = currentHourEpoch + offset * HOUR_MS;
    const bucketEnd = bucketStart + HOUR_MS;
    const matching = gaugeReadings.filter(
      (r) => r.epochMillis >= bucketStart && r.epochMillis < bucketEnd,
    );
    const stageVals = matching.map((r) => r.stageFt).filter((v): v is number => v != null);
    const avgStage =
      stageVals.length > 0
        ? stageVals.reduce((a, b) => a + b, 0) / stageVals.length
        : null;
    const obsPrecip = matching.reduce((acc, r) => acc + (r.precipIn ?? 0), 0);

    timeline.push({
      epochMillis: bucketStart,
      label: formatHourLabel(bucketStart),
      observedStageFt: avgStage,
      officialStageFt: null,
      predictedStageFt: null,
      precipInches: obsPrecip,
      runoffCfs: 0,
    });
  }

  timeline.push({
    epochMillis: currentHourEpoch,
    label: 'Now',
    observedStageFt: baselineStage,
    officialStageFt: hasOfficialForecast ? baselineStage : null,
    predictedStageFt: baselineStage,
    precipInches: hourlyPrecip[0] ?? 0.0,
    runoffCfs: runoffCfs[0] ?? 0.0,
  });

  // Track exact future timestamps so we preserve exact RFC peak without interpolation loss
  const futureMap = new Map<number, HydrologyPoint>();
  for (let h = 1; h < HOURS_FORECAST_WINDOW; h++) {
    const bucketEpoch = currentHourEpoch + h * HOUR_MS;
    futureMap.set(bucketEpoch, {
      epochMillis: bucketEpoch,
      label: formatHourLabel(bucketEpoch),
      observedStageFt: null,
      officialStageFt: null,
      predictedStageFt: predictedStage[h],
      precipInches: hourlyPrecip[h],
      runoffCfs: runoffCfs[h],
    });
  }

  if (hasOfficialForecast) {
    for (const pt of validOfficialForecast) {
      if (pt.epochMillis <= currentHourEpoch) continue;
      // Snap only if within 5 minutes of an existing hourly TR-55 bucket
      let matchedEpoch: number | null = null;
      for (const existingEpoch of futureMap.keys()) {
        if (Math.abs(existingEpoch - pt.epochMillis) <= 5 * 60_000) {
          matchedEpoch = existingEpoch;
          break;
        }
      }
      if (matchedEpoch != null) {
        const existing = futureMap.get(matchedEpoch)!;
        existing.officialStageFt = pt.stageFt;
      } else if (pt.epochMillis <= currentHourEpoch + forecastHorizonHrs * HOUR_MS + HOUR_MS) {
        futureMap.set(pt.epochMillis, {
          epochMillis: pt.epochMillis,
          label: formatHourLabel(pt.epochMillis),
          observedStageFt: null,
          officialStageFt: pt.stageFt,
          predictedStageFt: null,
          precipInches: 0,
          runoffCfs: 0,
        });
      }
    }
  }

  const futureSorted = Array.from(futureMap.values()).sort((a, b) => a.epochMillis - b.epochMillis);
  timeline.push(...futureSorted);

  const tr55PeakStageFt = peakStage;
  const authoritativePeakStageFt =
    hasOfficialForecast && officialPeakStageFt != null ? officialPeakStageFt : tr55PeakStageFt;
  const authoritativeTimeToPeakHrs =
    hasOfficialForecast && officialPeakEpoch != null
      ? Math.max(0, Math.round((officialPeakEpoch - currentHourEpoch) / HOUR_MS))
      : Math.abs(tr55PeakStageFt - baselineStage) < 0.05
        ? 0.0
        : peakHourIdx + 1;

  const thresholds =
    selectedGauge?.thresholds ??
    deriveFallbackThresholds([baselineStage], baselineStage);
  const stageRisk = classifyStageRisk(authoritativePeakStageFt, thresholds);
  const nwsAlertRisk = classifyNwsAlertRisk(activeAlerts);
  const finalRisk =
    RISK_META[nwsAlertRisk].severityOrder > RISK_META[stageRisk].severityOrder
      ? nwsAlertRisk
      : stageRisk;

  // Confidence scoring with explicit deduction trace
  let confidence = 94;
  const confidenceDeductions: Array<{ reason: string; delta: number }> = [];
  const isOutOfBasin = selectedGauge?.basinRelation === 'out-of-basin';
  const isDownstreamSameStream = selectedGauge?.basinRelation === 'downstream-same-stream';
  if (!selectedGauge && !useNwmAsPrimary) {
    confidence -= 32;
    confidenceDeductions.push({ reason: 'No active USGS gauge (ungauged basin)', delta: -32 });
  } else if (useNwmAsPrimary) {
    confidence -= 20;
    confidenceDeductions.push({
      reason: 'Ungauged local creek — modeled via NOAA National Water Model (NWM) reach flow + NRCS TR-55',
      delta: -20,
    });
    if (antecedent) {
      // Bonus/note: live soil moisture & 5-day rain included
      confidence += 2;
    }
  } else if (selectedGauge) {
    if (isOutOfBasin) {
      confidence -= 30;
      confidenceDeductions.push({
        reason: `Selected gauge (${selectedGauge.nwpsLid || selectedGauge.siteCode}) is outside target HUC-12 & connected stream network (different river)`,
        delta: -30,
      });
    } else if (isDownstreamSameStream) {
      confidence -= 8;
      confidenceDeductions.push({
        reason: 'Selected gauge is downstream on the same reach (outlet/backwater reference)',
        delta: -8,
      });
    }
    if (!hasOfficialForecast && selectedGauge.distanceKm > 25.0) {
      confidence -= 12;
      confidenceDeductions.push({ reason: 'Selected gauge > 25 km away', delta: -12 });
    }
    if (!hasOfficialForecast && selectedGauge.distanceKm > 60.0) {
      confidence -= 14;
      confidenceDeductions.push({ reason: 'Selected gauge > 60 km away', delta: -14 });
    }
    if (selectedGauge.thresholds.source.includes('Estimate')) {
      confidence -= 6;
      confidenceDeductions.push({ reason: 'Bankfull threshold estimate (no NWPS rating)', delta: -6 });
    }
    if (hasOfficialForecast && selectedGauge.distanceKm > 40.0) {
      confidence -= 6;
      confidenceDeductions.push({
        reason: `Authoritative RFC forecast routed from gauge ${selectedGauge.distanceKm.toFixed(1)} km away`,
        delta: -6,
      });
    }
  }
  if (watershed.isEstimatedFallback) {
    confidence -= 10;
    confidenceDeductions.push({ reason: 'Synthetic fallback catchment polygon', delta: -10 });
  }
  if (!hasOfficialForecast && !useNwmAsPrimary && precipForecast.length === 0) {
    confidence -= 15;
    confidenceDeductions.push({ reason: 'No QPF forecast series available', delta: -15 });
  }
  confidence = Math.round(clamp(confidence, 35, 98));

  const peakRunoff = Math.max(0, ...runoffCfs);
  const areaScopeText = useSsArea
    ? `StreamStats pour-point basin (${ssBasin.stateCode}, ${areaSqMi.toFixed(2)} sq mi)`
    : useNldiArea
      ? `NLDI reach basin ${runoffAreaLabel} (${areaSqMi.toFixed(2)} sq mi)`
      : `HUC-12 ${watershed.huc12} (${areaSqMi.toFixed(1)} sq mi)`;
  const methodologySummary = hasOfficialForecast
    ? isOutOfBasin
      ? `Out-of-basin reference only: NOAA ${rfcLabel} stageflow at ${selectedGauge?.nwpsLid || selectedGauge?.siteCode} (${selectedGauge?.distanceKm.toFixed(1)} km away, outside HUC-12 ${watershed.huc12}) reflects that river's mainstem crest (peak ${authoritativePeakStageFt.toFixed(2)} ft${officialPeakFlowCfs != null ? `, ${Math.round(officialPeakFlowCfs).toLocaleString()} cfs` : ''}), NOT local creek flooding. Local ${areaScopeText} TR-55 estimate: CN=${cn}, S=${retentionS.toFixed(2)} in, ${Math.round(peakRunoff).toLocaleString()} cfs excess runoff.`
      : `Authoritative forecast: NOAA ${rfcLabel} official stageflow at ${selectedGauge?.nwpsLid || selectedGauge?.siteCode} (peak ${authoritativePeakStageFt.toFixed(2)} ft${officialPeakFlowCfs != null ? `, ${Math.round(officialPeakFlowCfs).toLocaleString()} cfs` : ''}). Local ${areaScopeText} TR-55 reference: CN=${cn}, S=${retentionS.toFixed(2)} in, ${Math.round(peakRunoff).toLocaleString()} cfs excess runoff (local peak ${tr55PeakStageFt.toFixed(2)} ft).`
    : useNwmAsPrimary
      ? `Ungauged local watershed mode: NOAA National Water Model (NWM) reach ${nwmReach?.reachName || nwmReach?.reachId} (current ${Math.round(nwmReach?.currentFlowCfs ?? 0)} cfs, 18h peak ${Math.round(nwmReach?.peakFlowCfs ?? 0)} cfs) paired with NRCS TR-55 (${useAmc && antecedent ? `${antecedent.amcLabel} adjusted ` : ''}CN=${cn}, S=${retentionS.toFixed(2)} in, ${Math.round(peakRunoff).toLocaleString()} cfs QPF runoff over ${areaScopeText}).`
      : selectedGauge
        ? isOutOfBasin
          ? `Out-of-basin routing warning: NRCS TR-55 (CN=${cn}, S=${retentionS.toFixed(2)} in) over ${areaScopeText} (Tc=${tcHours.toFixed(1)} hr) referenced onto out-of-basin USGS ${selectedGauge.siteCode} (${selectedGauge.distanceKm.toFixed(1)} km away, different river).`
          : `NRCS TR-55 (CN=${cn}, S=${retentionS.toFixed(2)} in) over ${areaScopeText} (Tc=${tcHours.toFixed(1)} hr). Routed onto USGS ${selectedGauge.siteCode} (${selectedGauge.distanceKm.toFixed(1)} km) via Q^0.40 stage-discharge relation.`
        : `NRCS TR-55 (CN=${cn}, S=${retentionS.toFixed(2)} in) over ${areaScopeText} (Tc=${tcHours.toFixed(1)} hr). Un-gauged small-watershed synthetic depth profile.`;

  return {
    watershedAreaSqMi: areaSqMi,
    curveNumber: baseCn,
    effectiveCurveNumber: cn,
    amcClass: antecedent?.amcClass,
    nwmCurrentFlowCfs: nwmReach?.currentFlowCfs ?? null,
    nwmPeakFlowCfs: nwmReach?.peakFlowCfs ?? null,
    nwmPeakTimeIso: nwmReach?.peakTimeIso ?? null,
    runoffAreaSource,
    runoffAreaLabel,
    channelDistanceKm: options?.channelDistanceKm ?? null,
    channelDistanceSource: options?.channelDistanceSource,
    timeOfConcentrationHrs: tcHours,
    totalForecastPrecip24hIn: total24h,
    totalForecastPrecip48hIn: total48h,
    excessRunoff24hIn: excess24h,
    peakRunoffCfs: peakRunoff,
    baselineStageFt: baselineStage,
    projectedPeakStageFt: authoritativePeakStageFt,
    tr55PeakStageFt,
    officialPeakStageFt,
    officialPeakTimeIso,
    officialPeakFlowCfs,
    forecastSource,
    forecastSourceLabel,
    forecastHorizonHrs,
    timeToPeakHrs: authoritativeTimeToPeakHrs,
    projectedRiskLevel: finalRisk,
    confidenceScorePct: confidence,
    methodologySummary,
    timeline,
    intermediates: {
      retentionSIn: retentionS,
      initialAbstractionIn: initialAbstraction,
      lagHours,
      timeToPeakUnitHrs: timeToPeakUnit,
      unitPeakFactorCfsPerIn: unitPeakFactor,
      baseDurationHrs,
      kernelLengthHrs: kernelLen,
      baselineFlowCfs: baselineFlow,
      distanceAttenuation,
      ratingScale,
      stageRisk,
      nwsAlertRisk,
      confidenceDeductions,
    },
  };
}

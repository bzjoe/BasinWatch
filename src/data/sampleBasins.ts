/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  GaugeReading,
  HourlyPrecipForecast,
  LatLon,
  RiverGauge,
  RunoffProfile,
  WatershedBoundary,
  WatershedSnapshot,
  WeatherAlertItem,
} from '../types/hydrology';
import {
  buildFallbackCatchmentRing,
  buildSearchBBox,
} from '../lib/geoUtils';
import {
  calculateHydrology,
  classifyStageRisk,
  computeRateOfRiseFtPerHr,
  deriveFallbackThresholds,
  haversineKm,
} from '../lib/hydrologyEngine';

const HOUR_MS = 3_600_000;

interface BasinPresetDefinition {
  id: string;
  label: string;
  shortLabel: string;
  region: string;
  location: LatLon;
  watershed: WatershedBoundary;
  nwsOffice: string;
  nwsGridpoint: string;
  alerts: WeatherAlertItem[];
  precipPattern: number[];
  rawGauges: Array<{
    siteCode: string;
    name: string;
    lat: number;
    lon: number;
    baseStage: number;
    riseAmp: number;
    baseFlow: number;
    thresholds: {
      actionFt: number | null;
      minorFt: number | null;
      moderateFt: number | null;
      majorFt: number | null;
      source: string;
    } | null;
  }>;
  deltaDeg: number;
}

function buildPolygonCentroid(rings: LatLon[][], fallback: LatLon): LatLon {
  const flat = rings.flat();
  if (flat.length === 0) return fallback;
  const lat = flat.reduce((a, p) => a + p.lat, 0) / flat.length;
  const lon = flat.reduce((a, p) => a + p.lon, 0) / flat.length;
  return { lat, lon };
}

function build24hReadings(
  baseStage: number,
  riseAmp: number,
  baseFlow: number,
  nowHourEpoch: number,
): GaugeReading[] {
  const readings: GaugeReading[] = [];
  for (let offset = -24; offset <= 0; offset++) {
    const epoch = nowHourEpoch + offset * HOUR_MS;
    const progress = (offset + 24) / 24;
    const stageWave = Math.sin(progress * Math.PI * 0.85) * riseAmp * 0.45 + progress * riseAmp * 0.55;
    const stage = Math.max(0.4, Number((baseStage + stageWave).toFixed(2)));
    const flow = Math.max(10, Math.round(baseFlow * Math.pow(stage / Math.max(0.5, baseStage), 1.9)));
    const precip =
      offset >= -6 ? Number((Math.max(0, 0.04 + Math.sin(offset + 7) * 0.05)).toFixed(3)) : 0;
    readings.push({
      timestampIso: new Date(epoch).toISOString(),
      epochMillis: epoch,
      stageFt: stage,
      flowCfs: flow,
      precipIn: precip,
    });
  }
  return readings;
}

function buildPrecipSeries(pattern: number[], nowHourEpoch: number): HourlyPrecipForecast[] {
  return pattern.map((inches, idx) => {
    const epoch = nowHourEpoch + idx * HOUR_MS;
    return {
      epochMillis: epoch,
      isoTime: new Date(epoch).toISOString(),
      precipInches: inches,
      probabilityPct: inches > 0.15 ? 90 : inches > 0.04 ? 65 : inches > 0 ? 35 : 10,
    };
  });
}

// Realistic HUC-12 polygon outline for Little Falls Branch / Potomac River sub-basin (MD/DC)
const POTOMAC_HUC12_RING: LatLon[] = [
  { lat: 38.9985, lon: -77.1522 },
  { lat: 39.0054, lon: -77.1318 },
  { lat: 39.0012, lon: -77.1055 },
  { lat: 38.9884, lon: -77.0862 },
  { lat: 38.9715, lon: -77.0785 },
  { lat: 38.9532, lon: -77.0844 },
  { lat: 38.9408, lon: -77.1011 },
  { lat: 38.9362, lon: -77.1225 },
  { lat: 38.9424, lon: -77.1458 },
  { lat: 38.9571, lon: -77.1631 },
  { lat: 38.9766, lon: -77.1665 },
  { lat: 38.9901, lon: -77.1604 },
];

// Agricultural valley HUC-12 outline (Shenandoah / Cedar Creek area, VA)
const SHENANDOAH_HUC12_RING: LatLon[] = [
  { lat: 39.092, lon: -78.415 },
  { lat: 39.118, lon: -78.372 },
  { lat: 39.112, lon: -78.316 },
  { lat: 39.086, lon: -78.279 },
  { lat: 39.048, lon: -78.268 },
  { lat: 39.018, lon: -78.296 },
  { lat: 39.005, lon: -78.338 },
  { lat: 39.014, lon: -78.382 },
  { lat: 39.039, lon: -78.419 },
  { lat: 39.068, lon: -78.428 },
];

const URBAN_QPF_48H = [
  0.08, 0.14, 0.22, 0.34, 0.42, 0.38, 0.28, 0.18, 0.11, 0.06, 0.03, 0.02,
  0.01, 0, 0, 0, 0.02, 0.05, 0.09, 0.12, 0.08, 0.04, 0.01, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
];

const VALLEY_QPF_48H = [
  0.02, 0.04, 0.08, 0.15, 0.22, 0.26, 0.19, 0.14, 0.08, 0.05, 0.02, 0,
  0, 0, 0, 0, 0, 0, 0.04, 0.06, 0.04, 0.01, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
];

const HEADWATER_QPF_48H = [
  0.12, 0.20, 0.28, 0.32, 0.26, 0.18, 0.12, 0.08, 0.04, 0.02, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
];

export const BASIN_PRESETS: BasinPresetDefinition[] = [
  {
    id: 'potomac-little-falls',
    label: 'Little Falls Branch — Potomac (MD/DC)',
    shortLabel: 'Potomac / MD-DC',
    region: 'Mid-Atlantic Urban',
    location: { lat: 38.9698, lon: -77.1228 },
    watershed: {
      huc12: '020700100104',
      name: 'Little Falls Branch-Potomac River',
      huc8: '02070010',
      huc8Name: 'Middle Potomac-Anacostia-Occoquan',
      states: 'MD,DC,VA',
      areaSqKm: 62.4,
      areaAcres: 15419.4,
      areaSqMi: 62.4 * 0.386102,
      rings: [POTOMAC_HUC12_RING],
      rawVertexCount: 412,
      centroid: buildPolygonCentroid([POTOMAC_HUC12_RING], { lat: 38.9698, lon: -77.1228 }),
      isEstimatedFallback: false,
    },
    nwsOffice: 'LWX',
    nwsGridpoint: 'LWX (95,73)',
    deltaDeg: 0.45,
    alerts: [
      {
        id: 'urn:oid:2.49.0.1.840.0.sample-lwx-01',
        event: 'Flood Watch',
        severity: 'Moderate',
        headline: 'Flood Watch issued for portions of central Maryland and DC (Sample)',
        description:
          'Offline Phase 1 sample bulletin illustrating how NOAA NWS Flood Watch events escalate BasinWatch risk classification from NORMAL to ACTION when stage thresholds remain below Action.',
        effectiveIso: new Date(Date.now() - 2 * HOUR_MS).toISOString(),
        expiresIso: new Date(Date.now() + 14 * HOUR_MS).toISOString(),
        senderName: 'NOAA NWS Baltimore/Washington (LWX) — Offline Sample',
      },
    ],
    precipPattern: URBAN_QPF_48H,
    rawGauges: [
      {
        siteCode: '01646500',
        name: 'POTOMAC RIVER NEAR WASH, DC LITTLE FALLS PUMP STA',
        lat: 38.9498,
        lon: -77.1275,
        baseStage: 5.4,
        riseAmp: 1.65,
        baseFlow: 11200,
        thresholds: {
          actionFt: 8.0,
          minorFt: 10.0,
          moderateFt: 12.0,
          majorFt: 14.0,
          source: 'NOAA NWPS Official Flood Stage',
        },
      },
      {
        siteCode: '01648000',
        name: 'ROCK CREEK AT SHERRILL DRIVE WASHINGTON, DC',
        lat: 38.9726,
        lon: -77.0391,
        baseStage: 3.1,
        riseAmp: 1.9,
        baseFlow: 320,
        thresholds: {
          actionFt: 5.2,
          minorFt: 6.5,
          moderateFt: 8.5,
          majorFt: 11.0,
          source: 'NOAA NWPS Official Flood Stage',
        },
      },
      {
        siteCode: '01649500',
        name: 'NORTHEAST BRANCH ANACOSTIA RIVER AT RIVERDALE, MD',
        lat: 38.9604,
        lon: -76.9255,
        baseStage: 2.6,
        riseAmp: 1.15,
        baseFlow: 245,
        thresholds: null, // Demonstrates Hydraulic Bankfull Estimate fallback
      },
    ],
  },
  {
    id: 'shenandoah-cedar-creek',
    label: 'Cedar Creek — Shenandoah Valley (VA)',
    shortLabel: 'Cedar Creek / VA',
    region: 'Agricultural Valley',
    location: { lat: 39.0615, lon: -78.3485 },
    watershed: {
      huc12: '020700060602',
      name: 'Lower Cedar Creek',
      huc8: '02070006',
      huc8Name: 'North Fork Shenandoah',
      states: 'VA',
      areaSqKm: 138.6,
      areaAcres: 34248.8,
      areaSqMi: 138.6 * 0.386102,
      rings: [SHENANDOAH_HUC12_RING],
      rawVertexCount: 628,
      centroid: buildPolygonCentroid([SHENANDOAH_HUC12_RING], { lat: 39.0615, lon: -78.3485 }),
      isEstimatedFallback: false,
    },
    nwsOffice: 'LWX',
    nwsGridpoint: 'LWX (52,78)',
    deltaDeg: 0.45,
    alerts: [],
    precipPattern: VALLEY_QPF_48H,
    rawGauges: [
      {
        siteCode: '01634500',
        name: 'CEDAR CREEK NEAR WINCHESTER, VA',
        lat: 39.0812,
        lon: -78.3281,
        baseStage: 3.4,
        riseAmp: 0.85,
        baseFlow: 195,
        thresholds: {
          actionFt: 6.0,
          minorFt: 9.0,
          moderateFt: 12.0,
          majorFt: 15.0,
          source: 'NOAA NWPS Official Flood Stage',
        },
      },
      {
        siteCode: '01634000',
        name: 'NORTH FORK SHENANDOAH RIVER NEAR STRASBURG, VA',
        lat: 38.9765,
        lon: -78.3364,
        baseStage: 4.1,
        riseAmp: 0.72,
        baseFlow: 860,
        thresholds: {
          actionFt: 10.0,
          minorFt: 15.0,
          moderateFt: 18.0,
          majorFt: 22.0,
          source: 'NOAA NWPS Official Flood Stage',
        },
      },
    ],
  },
  {
    id: 'ungauged-micro-catchment',
    label: 'Synthetic Headwater Fallback (CO)',
    shortLabel: 'Fallback Demo / CO',
    region: 'Fallback Geometry Demo',
    location: { lat: 39.6425, lon: -105.7845 },
    watershed: {
      huc12: 'MICRO-39.64_-105.78',
      name: 'Local Micro-Catchment (Synthetic Fallback)',
      huc8: 'UNASSIGNED',
      huc8Name: 'Regional Drainage',
      states: '--',
      areaSqKm: 38.5,
      areaAcres: 9513.6,
      areaSqMi: 14.8,
      rings: [buildFallbackCatchmentRing(39.6425, -105.7845)],
      rawVertexCount: 12,
      centroid: { lat: 39.6425, lon: -105.7845 },
      isEstimatedFallback: true,
    },
    nwsOffice: 'BOU',
    nwsGridpoint: 'BOU (38,61)',
    deltaDeg: 0.95, // Demonstrates expanded bbox
    alerts: [],
    precipPattern: HEADWATER_QPF_48H,
    rawGauges: [], // Demonstrates ungauged synthetic depth profile + confidence deductions
  },
];

export function buildSnapshotFromPreset(
  presetId: string,
  profile: RunoffProfile,
  selectedGaugeId: string | null = null,
  customTarget?: LatLon,
): WatershedSnapshot {
  const preset = BASIN_PRESETS.find((p) => p.id === presetId) ?? BASIN_PRESETS[0];
  const nowMillis = Date.now();
  const nowHourEpoch = Math.floor(nowMillis / HOUR_MS) * HOUR_MS;
  const target = customTarget ?? preset.location;

  const gauges: RiverGauge[] = preset.rawGauges
    .map((g) => {
      const readings = build24hReadings(g.baseStage, g.riseAmp, g.baseFlow, nowHourEpoch);
      const stagePairs: Array<[number, number]> = readings
        .filter((r) => r.stageFt != null)
        .map((r) => [r.epochMillis, r.stageFt as number]);
      const currentStage = stagePairs.length > 0 ? stagePairs[stagePairs.length - 1][1] : null;
      const lastFlow = readings[readings.length - 1]?.flowCfs ?? null;
      const thresholds =
        g.thresholds ??
        deriveFallbackThresholds(
          stagePairs.map((p) => p[1]),
          currentStage,
        );
      return {
        siteCode: g.siteCode,
        name: g.name,
        lat: g.lat,
        lon: g.lon,
        distanceKm: haversineKm(target.lat, target.lon, g.lat, g.lon),
        currentStageFt: currentStage,
        currentFlowCfs: lastFlow,
        rateOfRiseFtPerHr: computeRateOfRiseFtPerHr(stagePairs),
        lastObservationIso: readings[readings.length - 1]?.timestampIso ?? '',
        readings24h: readings,
        thresholds,
        currentRisk: classifyStageRisk(currentStage, thresholds),
      };
    })
    .sort((a, b) => a.distanceKm - b.distanceKm);

  const activeGauge =
    (selectedGaugeId ? gauges.find((g) => g.siteCode === selectedGaugeId) : null) ??
    gauges[0] ??
    null;

  const precipForecast = buildPrecipSeries(preset.precipPattern, nowHourEpoch);
  const calculation = calculateHydrology(
    preset.watershed,
    activeGauge,
    precipForecast,
    preset.alerts,
    profile.curveNumber,
    nowMillis,
  );

  return {
    presetId: preset.id,
    dataMode: 'offline-sample',
    location: target,
    locationAccuracyMeters: null,
    locationSourceLabel: customTarget
      ? 'Map / Coordinate Inspected (Offline Baseline)'
      : `Phase 1 Offline Baseline · ${preset.shortLabel}`,
    capturedAtIso: new Date(nowMillis).toISOString(),
    watershed: preset.watershed,
    nwsOffice: preset.nwsOffice,
    nwsGridpoint: preset.nwsGridpoint,
    precipSourceLabel: 'Phase 1 Sample QPF (NOAA NWS format)',
    activeNwsAlerts: preset.alerts,
    nearbyGauges: gauges,
    selectedGaugeId: activeGauge?.siteCode ?? null,
    precipForecast,
    searchBBox: buildSearchBBox(target.lat, target.lon, preset.deltaDeg),
    calculation,
  };
}

/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface LatLon {
  lat: number;
  lon: number;
}

export enum FloodRiskLevel {
  NORMAL = 'NORMAL',
  ACTION = 'ACTION',
  MINOR = 'MINOR',
  MODERATE = 'MODERATE',
  MAJOR = 'MAJOR',
}

export interface RiskMeta {
  level: FloodRiskLevel;
  label: string;
  shortBadge: string;
  glyph: string;
  severityOrder: number;
  colorHex: string;
  description: string;
}

export const RISK_META: Record<FloodRiskLevel, RiskMeta> = {
  [FloodRiskLevel.NORMAL]: {
    level: FloodRiskLevel.NORMAL,
    label: 'Normal Flow',
    shortBadge: 'NORMAL',
    glyph: '●',
    severityOrder: 0,
    colorHex: '#1B8A5A',
    description: 'Observed and projected stage remain safely within bankfull channel limits.',
  },
  [FloodRiskLevel.ACTION]: {
    level: FloodRiskLevel.ACTION,
    label: 'Action Stage',
    shortBadge: 'ACTION',
    glyph: '▲',
    severityOrder: 1,
    colorHex: '#D97706',
    description: 'Water approaches bankfull; begin monitoring runoff trends and local drains.',
  },
  [FloodRiskLevel.MINOR]: {
    level: FloodRiskLevel.MINOR,
    label: 'Minor Flood',
    shortBadge: 'MINOR',
    glyph: '▲',
    severityOrder: 2,
    colorHex: '#EA580C',
    description: 'Minimal or nuisance flooding of low-lying roads, parks, and streambanks.',
  },
  [FloodRiskLevel.MODERATE]: {
    level: FloodRiskLevel.MODERATE,
    label: 'Moderate Flood',
    shortBadge: 'MODERATE',
    glyph: '■',
    severityOrder: 3,
    colorHex: '#DC2626',
    description: 'Inundation of structures and roads expected; evacuations may be needed.',
  },
  [FloodRiskLevel.MAJOR]: {
    level: FloodRiskLevel.MAJOR,
    label: 'Major Flood',
    shortBadge: 'MAJOR',
    glyph: '✖',
    severityOrder: 4,
    colorHex: '#9333EA',
    description: 'Extensive life-threatening flooding; follow emergency management directives.',
  },
};

export interface RunoffProfile {
  id: 'URBAN_IMPERVIOUS' | 'SUBURBAN_MIXED' | 'AGRICULTURAL' | 'FORESTED_NATURAL';
  label: string;
  shortLabel: string;
  curveNumber: number;
  description: string;
}

export const RUNOFF_PROFILES: RunoffProfile[] = [
  {
    id: 'URBAN_IMPERVIOUS',
    label: 'Urban / High Impervious',
    shortLabel: 'Urban',
    curveNumber: 88,
    description: 'Dense pavement, rooftops, and storm sewers producing rapid peak runoff.',
  },
  {
    id: 'SUBURBAN_MIXED',
    label: 'Suburban Mixed',
    shortLabel: 'Suburban',
    curveNumber: 78,
    description: 'Residential lots, lawns, and collector streets with moderate infiltration.',
  },
  {
    id: 'AGRICULTURAL',
    label: 'Agricultural / Pasture',
    shortLabel: 'Agricultural',
    curveNumber: 72,
    description: 'Row crops, open pasture, and permeable soils with slower concentration.',
  },
  {
    id: 'FORESTED_NATURAL',
    label: 'Forested / Natural',
    shortLabel: 'Forested',
    curveNumber: 62,
    description: 'Heavy canopy, duff layer, and high soil retention dampening runoff peaks.',
  },
];

export interface FloodThresholds {
  actionFt: number | null;
  minorFt: number | null;
  moderateFt: number | null;
  majorFt: number | null;
  source: string;
}

export interface GaugeReading {
  timestampIso: string;
  epochMillis: number;
  stageFt: number | null;
  flowCfs: number | null;
  precipIn: number | null;
}

export interface ForecastPoint {
  timestampIso: string;
  epochMillis: number;
  stageFt: number | null;
  flowCfs: number | null;
}

export interface RiverGauge {
  siteCode: string;
  nwpsLid?: string;
  rfcAbbreviation?: string;
  name: string;
  lat: number;
  lon: number;
  distanceKm: number;
  currentStageFt: number | null;
  currentFlowCfs: number | null;
  rateOfRiseFtPerHr: number;
  lastObservationIso: string;
  readings24h: GaugeReading[];
  forecastIssuedIso?: string;
  officialForecast?: ForecastPoint[];
  isUpstream?: boolean;
  upstreamRelation?: 'mainstem' | 'tributary';
  isDownstreamSameStream?: boolean;
  isInBasin?: boolean;
  basinRelation?: 'in-basin' | 'upstream-network' | 'downstream-same-stream' | 'out-of-basin';
  thresholds: FloodThresholds;
  currentRisk: FloodRiskLevel;
}

export interface InBasinInactiveSite {
  siteCode: string;
  name: string;
  lat: number;
  lon: number;
  distanceKm: number;
  drainageAreaSqMi: number | null;
  status: 'event-only' | 'historic' | 'no-stage' | 'inactive';
  statusLabel: string;
  parameterCodes: string[];
  beginDate?: string;
  endDate?: string;
}

export interface UpstreamFlowlineFeature {
  comid: string;
  coords: LatLon[];
  networkType?: 'mainstem' | 'tributary';
}

export interface NldiBasinPolygon {
  comid: string;
  areaSqKm: number;
  areaAcres: number;
  areaSqMi: number;
  rings: LatLon[][];
  centroid: LatLon;
}

export interface NwmFlowPoint {
  timestampIso: string;
  epochMillis: number;
  flowCfs: number;
}

export interface NwmReachForecast {
  reachId: string;
  reachName: string;
  lat: number;
  lon: number;
  referenceTimeIso?: string;
  analysisPoints: NwmFlowPoint[];
  shortRangePoints: NwmFlowPoint[];
  currentFlowCfs: number | null;
  peakFlowCfs: number | null;
  peakTimeIso: string | null;
}

export interface AntecedentConditions {
  past24hPrecipIn: number;
  past5dPrecipIn: number;
  surfaceSoilMoisture: number | null; // volumetric water content m^3/m^3 (0-1cm)
  rootZoneSoilMoisture: number | null; // volumetric water content m^3/m^3 (9-27cm)
  elevationM: number | null;
  amcClass: 'AMC_I' | 'AMC_II' | 'AMC_III';
  amcLabel: string;
  amcReason: string;
  sourceLabel: string;
}

export interface Huc8Boundary {
  huc8: string;
  name: string;
  areaSqKm?: number;
  areaAcres?: number;
  rings: LatLon[][];
}

export interface WatershedBoundary {
  huc12: string;
  name: string;
  huc8: string;
  huc8Name: string;
  states: string;
  areaSqKm: number;
  areaAcres: number;
  areaSqMi: number;
  rings: LatLon[][];
  fullRings?: LatLon[][];
  rawVertexCount: number;
  huc8Boundary?: Huc8Boundary;
  centroid: LatLon;
  isEstimatedFallback: boolean;
}

export interface HourlyPrecipForecast {
  epochMillis: number;
  isoTime: string;
  precipInches: number;
  probabilityPct: number | null;
}

export interface WeatherAlertItem {
  id: string;
  event: string;
  severity: string;
  headline: string;
  description: string;
  effectiveIso: string;
  expiresIso: string;
  senderName: string;
}

export interface HydrologyPoint {
  epochMillis: number;
  label: string;
  observedStageFt: number | null;
  officialStageFt?: number | null;
  predictedStageFt: number | null;
  precipInches: number;
  runoffCfs: number;
}

export interface HydrologyIntermediates {
  retentionSIn: number;
  initialAbstractionIn: number;
  lagHours: number;
  timeToPeakUnitHrs: number;
  unitPeakFactorCfsPerIn: number;
  baseDurationHrs: number;
  kernelLengthHrs: number;
  baselineFlowCfs: number;
  distanceAttenuation: number;
  ratingScale: number;
  stageRisk: FloodRiskLevel;
  nwsAlertRisk: FloodRiskLevel;
  confidenceDeductions: Array<{ reason: string; delta: number }>;
}

export interface HydrologyCalculation {
  watershedAreaSqMi: number;
  curveNumber: number;
  timeOfConcentrationHrs: number;
  totalForecastPrecip24hIn: number;
  totalForecastPrecip48hIn: number;
  excessRunoff24hIn: number;
  peakRunoffCfs: number;
  baselineStageFt: number;
  projectedPeakStageFt: number;
  tr55PeakStageFt: number;
  officialPeakStageFt: number | null;
  officialPeakTimeIso: string | null;
  officialPeakFlowCfs: number | null;
  forecastSource: 'NOAA_RFC' | 'NOAA_NWM' | 'NRCS_TR55';
  forecastSourceLabel: string;
  effectiveCurveNumber?: number;
  amcClass?: 'AMC_I' | 'AMC_II' | 'AMC_III';
  nwmCurrentFlowCfs?: number | null;
  nwmPeakFlowCfs?: number | null;
  nwmPeakTimeIso?: string | null;
  runoffAreaSource?: 'STREAMSTATS_POURPOINT' | 'NLDI_REACH_BASIN' | 'HUC12';
  runoffAreaLabel?: string;
  channelDistanceKm?: number | null;
  channelDistanceSource?: 'nldi-flowline' | 'haversine-1.25x';
  forecastHorizonHrs: number;
  timeToPeakHrs: number;
  projectedRiskLevel: FloodRiskLevel;
  confidenceScorePct: number;
  methodologySummary: string;
  timeline: HydrologyPoint[];
  intermediates: HydrologyIntermediates;
}

export interface SearchBBox {
  minLon: number;
  minLat: number;
  maxLon: number;
  maxLat: number;
  deltaDeg: number;
  expanded: boolean;
}

export type CatFimCategory = 'action' | 'minor' | 'moderate' | 'major' | 'record';
export type CatFimDisplayFilter = 'forecast' | 'all' | CatFimCategory;

export interface CatFimPolygonFeature {
  category: CatFimCategory;
  stageFt: number | null;
  ahpsLid: string;
  fimVersion: string;
  modelVersion: string;
  stageSource: string;
  geometry: {
    type: 'Polygon' | 'MultiPolygon';
    coordinates: unknown;
  };
}

export interface StreamStatsBasin {
  stateCode: string;
  areaSqKm: number;
  areaAcres: number;
  areaSqMi: number;
  shapeLengthM: number | null;
  rings: LatLon[][];
  centroid: LatLon;
  rawVertexCount: number;
}

export interface StreamStatsResult {
  status: 'ok' | 'unsnapped' | 'unavailable-state' | 'error';
  stateCode: string | null;
  triedStates: string[];
  areaSqMiRaw: number | null;
  areaSqMRaw: number | null;
  message: string;
  basin: StreamStatsBasin | null;
  streamGridMapUrl: string | null;
  streamGridLayerId: number | null;
  streamGridMinScale: number | null;
}

export interface GageStatItem {
  groupCode: string;
  groupName: string;
  code: string;
  name: string;
  value: number;
  unit: string;
  yearsOfRecord: number | null;
  comments: string | null;
  citationTitle: string | null;
  citationUrl: string | null;
  isPreferred: boolean;
}

export interface GageStatsSummary {
  siteCode: string;
  stationName: string;
  isRegulated: boolean | null;
  contdaSqMi: number | null;
  totalStatsCount: number;
  stats: GageStatItem[];
  sourceUrl: string;
}

export interface CatFimBundle {
  ahpsLid: string;
  mapped: boolean;
  status: string;
  fimVersion: string | null;
  modelVersion: string | null;
  zeroDatumFt: number | null;
  verticalDatum: string | null;
  polygons: CatFimPolygonFeature[];
}

export interface QueryProvenanceRecord {
  id: string;
  serviceKey:
    | 'wbd-huc12'
    | 'wbd-huc8'
    | 'nwis-iv'
    | 'usgs-ogc'
    | 'nwps-gauges'
    | 'nwps-detail'
    | 'nwps-stageflow'
    | 'nws-alerts'
    | 'nws-points'
    | 'nws-grid'
    | 'open-meteo-qpf'
    | 'nldi-comid'
    | 'nldi-basin'
    | 'nldi-flowlines'
    | 'nldi-upstream-sites'
    | 'nwm-streamflow'
    | 'open-meteo-amc'
    | 'usgs-inbasin-sites'
    | 'catfim-site'
    | 'catfim-polygons'
    | 'ss-delineate'
    | 'ss-streamgrid'
    | 'ss-gagestats';
  serviceLabel: string;
  provider: string;
  url: string;
  status: 'ok' | 'fallback' | 'empty' | 'error';
  httpStatus: number | null;
  durationMs: number;
  recordCount: number;
  note: string;
  timestampIso: string;
}

export interface WatershedSnapshot {
  presetId: string;
  dataMode: 'offline-sample' | 'live-federal';
  location: LatLon;
  locationAccuracyMeters: number | null;
  locationSourceLabel: string;
  capturedAtIso: string;
  watershed: WatershedBoundary;
  nwsOffice: string | null;
  nwsGridpoint: string | null;
  precipSourceLabel: string;
  activeNwsAlerts: WeatherAlertItem[];
  nearbyGauges: RiverGauge[];
  selectedGaugeId: string | null;
  precipForecast: HourlyPrecipForecast[];
  searchBBox: SearchBBox;
  calculation: HydrologyCalculation;
  upstreamFlowlines?: UpstreamFlowlineFeature[];
  upstreamComid?: string | null;
  upstreamOriginLabel?: string | null;
  upstreamSiteIds?: string[];
  downstreamSiteIds?: string[];
  nldiBasin?: NldiBasinPolygon | null;
  streamStats?: StreamStatsResult | null;
  gageStats?: GageStatsSummary | null;
  nwmReach?: NwmReachForecast | null;
  antecedent?: AntecedentConditions | null;
  inBasinInactiveSites?: InBasinInactiveSite[];
  catfim?: CatFimBundle | null;
  queryLog?: QueryProvenanceRecord[];
}

export type PortalView = 'portal' | 'catalog' | 'methodology' | 'audit' | 'alerts';
export type TrayTab = 'hydrograph' | 'gauges' | 'alerts' | 'provenance' | 'exports';

export interface LayerState {
  visible: boolean;
  opacity: number;
}

export type OverlayLayerId =
  | 'basemap'
  | 'streamGrid'
  | 'huc8'
  | 'bbox'
  | 'huc12'
  | 'nldiBasin'
  | 'streamStatsBasin'
  | 'catfim'
  | 'flowlines'
  | 'routing'
  | 'gauges'
  | 'target';

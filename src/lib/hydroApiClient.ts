/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  AntecedentConditions,
  CatFimBundle,
  CatFimCategory,
  CatFimPolygonFeature,
  FloodThresholds,
  ForecastPoint,
  GaugeReading,
  HourlyPrecipForecast,
  Huc8Boundary,
  InBasinInactiveSite,
  LatLon,
  NldiBasinPolygon,
  NwmFlowPoint,
  NwmReachForecast,
  QueryProvenanceRecord,
  RiverGauge,
  RunoffProfile,
  SearchBBox,
  UpstreamFlowlineFeature,
  WatershedBoundary,
  WatershedSnapshot,
  WeatherAlertItem,
} from '../types/hydrology';
import {
  fetchGageStatsForStation,
  fetchStreamStatsDelineation,
} from './streamStatsClient';
import {
  buildFallbackCatchmentRing,
  buildSearchBBox,
  computeChannelDistanceKm,
  computeRingsAreaSqKm,
  computeRingsBBox,
  isPointInRings,
} from './geoUtils';
import {
  calculateHydrology,
  classifyStageRisk,
  computeRateOfRiseFtPerHr,
  deriveFallbackThresholds,
  haversineKm,
} from './hydrologyEngine';

interface FetchResult {
  ok: boolean;
  status: number | null;
  durationMs: number;
  json: Record<string, unknown> | null;
  error?: string;
}

interface NwsPrecipBundle {
  office: string | null;
  gridpoint: string | null;
  hourlyForecast: HourlyPrecipForecast[];
  sourceLabel: string;
}

const REQUEST_TIMEOUT_MS = 18_000;

let logSeq = 0;
function makeLogEntry(
  partial: Omit<QueryProvenanceRecord, 'id' | 'timestampIso'>,
): QueryProvenanceRecord {
  logSeq += 1;
  return {
    ...partial,
    id: `q-${Date.now()}-${logSeq}`,
    timestampIso: new Date().toISOString(),
  };
}

function combineSignals(
  external: AbortSignal | undefined,
  timeoutMs: number,
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException('Timeout', 'AbortError')), timeoutMs);
  const onAbort = () => controller.abort(external?.reason);
  if (external) {
    if (external.aborted) {
      clearTimeout(timer);
      controller.abort(external.reason);
    } else {
      external.addEventListener('abort', onAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (external) external.removeEventListener('abort', onAbort);
    },
  };
}

async function fetchJsonWithTiming(
  url: string,
  options: { nwsAccept?: boolean; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<FetchResult> {
  const started = performance.now();
  const { signal, cleanup } = combineSignals(
    options.signal,
    options.timeoutMs ?? REQUEST_TIMEOUT_MS,
  );
  try {
    const headers: Record<string, string> = options.nwsAccept
      ? { Accept: 'application/geo+json, application/json' }
      : { Accept: 'application/json' };
    const resp = await fetch(url, { method: 'GET', headers, signal });
    const durationMs = Math.round(performance.now() - started);
    if (!resp.ok) {
      return {
        ok: false,
        status: resp.status,
        durationMs,
        json: null,
        error: `HTTP ${resp.status} ${resp.statusText || ''}`.trim(),
      };
    }
    const json = (await resp.json()) as Record<string, unknown>;
    return { ok: true, status: resp.status, durationMs, json };
  } catch (err) {
    const durationMs = Math.round(performance.now() - started);
    const isAbort = err instanceof DOMException && err.name === 'AbortError';
    return {
      ok: false,
      status: null,
      durationMs,
      json: null,
      error: isAbort
        ? options.signal?.aborted
          ? 'Cancelled'
          : 'Request timed out'
        : err instanceof Error
          ? err.message
          : 'Network / CORS error',
    };
  } finally {
    cleanup();
  }
}

function asArray(val: unknown): unknown[] {
  return Array.isArray(val) ? val : [];
}

function asObject(val: unknown): Record<string, unknown> | null {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null;
}

function strVal(obj: Record<string, unknown>, ...keys: string[]): string {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'string' && v.trim().length > 0) return v.trim();
  }
  return '';
}

function numVal(obj: Record<string, unknown>, ...keys: string[]): number | null {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && v.trim() !== '') {
      const n = Number(v);
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
}

function parseValidStage(raw: unknown): number | null {
  const obj = asObject(raw);
  if (!obj) return null;
  const stage = numVal(obj, 'stage');
  return stage != null && stage > -900 ? stage : null;
}

function parseIsoTimestamp(raw: string): number | null {
  if (!raw || !raw.trim()) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

function parseIsoDurationHours(dur: string): number {
  let totalHours = 0;
  const dayMatch = dur.match(/(\d+)D/);
  if (dayMatch) totalHours += Number(dayMatch[1]) * 24;
  const hrMatch = dur.match(/T.*?(\d+)H/);
  if (hrMatch) totalHours += Number(hrMatch[1]);
  return Math.max(1, totalHours);
}

/**
 * Expands ISO-8601 validTime intervals like "2026-12-05T00:00:00+00:00/PT6H"
 * into hourly epoch timestamps (1:1 port of Android HydroApiClient.expandIsoInterval).
 */
function expandIsoInterval(validTime: string): number[] {
  const parts = validTime.split('/');
  if (parts.length === 0) return [];
  const startEpoch = parseIsoTimestamp(parts[0]);
  if (startEpoch == null) return [];
  const durationHours = parts.length >= 2 ? parseIsoDurationHours(parts[1]) : 1;
  const clamped = Math.max(1, Math.min(24, durationHours));
  const out: number[] = [];
  for (let h = 0; h < clamped; h++) {
    out.push(startEpoch + h * 3_600_000);
  }
  return out;
}

function buildFallbackWatershed(lat: number, lon: number): WatershedBoundary {
  const ring = buildFallbackCatchmentRing(lat, lon);
  return {
    huc12: `MICRO-${lat.toFixed(2)}_${lon.toFixed(2)}`,
    name: 'Local Micro-Catchment (Fallback)',
    huc8: 'UNASSIGNED',
    huc8Name: 'Regional Drainage',
    states: '--',
    areaSqKm: 38.5,
    areaAcres: 9514,
    areaSqMi: 14.86,
    rings: [ring],
    rawVertexCount: ring.length,
    centroid: { lat, lon },
    isEstimatedFallback: true,
  };
}

async function queryWbdHuc12(
  lat: number,
  lon: number,
  log: QueryProvenanceRecord[],
  signal?: AbortSignal,
): Promise<WatershedBoundary | null> {
  const url =
    'https://hydro.nationalmap.gov/arcgis/rest/services/wbd/MapServer/6/query' +
    `?geometry=${lon},${lat}&geometryType=esriGeometryPoint&inSR=4326` +
    '&spatialRel=esriSpatialRelIntersects' +
    '&outFields=huc12,name,areasqkm,areaacres,states&returnGeometry=true&maxAllowableOffset=0.0002&outSR=4326&f=json';

  let res = await fetchJsonWithTiming(url, { signal, timeoutMs: 24_000 });
  if ((!res.ok || !res.json) && !signal?.aborted) {
    // One clean retry in case of transient WBD hiccup
    res = await fetchJsonWithTiming(url, { signal, timeoutMs: 24_000 });
  }
  if (!res.ok || !res.json) {
    log.push(
      makeLogEntry({
        serviceKey: 'wbd-huc12',
        serviceLabel: 'WBD HUC-12 Polygon',
        provider: 'USGS National Map',
        url,
        status: 'error',
        httpStatus: res.status,
        durationMs: res.durationMs,
        recordCount: 0,
        note: res.error ?? 'Failed to fetch HUC-12 polygon; using synthetic fallback.',
      }),
    );
    return null;
  }

  const features = asArray(res.json.features);
  if (features.length === 0) {
    log.push(
      makeLogEntry({
        serviceKey: 'wbd-huc12',
        serviceLabel: 'WBD HUC-12 Polygon',
        provider: 'USGS National Map',
        url,
        status: 'fallback',
        httpStatus: res.status,
        durationMs: res.durationMs,
        recordCount: 0,
        note: 'Outside USGS WBD HUC-12 coverage; synthetic ~3.5 km micro-catchment used.',
      }),
    );
    return null;
  }

  const first = asObject(features[0]);
  const attrs = first ? asObject(first.attributes) : null;
  if (!first || !attrs) return null;

  const huc12 = strVal(attrs, 'huc12', 'HUC12') || 'LOCAL-HUC12';
  const name = strVal(attrs, 'name', 'NAME') || 'Local Sub-Watershed';
  const areaSqKm = numVal(attrs, 'areasqkm', 'AREASQKM') ?? 28.0;
  const areaAcres = numVal(attrs, 'areaacres', 'AREAACRES') ?? Math.round(areaSqKm * 247.105);
  const states = strVal(attrs, 'states', 'STATES') || 'US';

  const rings: LatLon[][] = [];
  const fullRings: LatLon[][] = [];
  let rawVertexCount = 0;
  const geom = asObject(first.geometry);
  const ringsRaw = asArray(geom?.rings);
  for (const r of ringsRaw) {
    const ringArr = asArray(r);
    rawVertexCount += ringArr.length;
    const step = Math.max(1, Math.floor(ringArr.length / 160));
    const pts: LatLon[] = [];
    const rawPts: LatLon[] = [];
    for (let j = 0; j < ringArr.length; j++) {
      const pair = asArray(ringArr[j]);
      if (pair.length >= 2 && typeof pair[0] === 'number' && typeof pair[1] === 'number') {
        const pt = { lat: pair[1], lon: pair[0] };
        rawPts.push(pt);
        if (j % step === 0) pts.push(pt);
      }
    }
    if (pts.length >= 3) rings.push(pts);
    if (rawPts.length >= 3) fullRings.push(rawPts);
  }

  const allPts = rings.flat();
  const centroid: LatLon =
    allPts.length > 0
      ? {
          lat: allPts.reduce((acc, p) => acc + p.lat, 0) / allPts.length,
          lon: allPts.reduce((acc, p) => acc + p.lon, 0) / allPts.length,
        }
      : { lat, lon };

  const renderedCount = rings.reduce((acc, r) => acc + r.length, 0);
  log.push(
    makeLogEntry({
      serviceKey: 'wbd-huc12',
      serviceLabel: 'WBD HUC-12 Polygon',
      provider: 'USGS National Map',
      url,
      status: rings.length > 0 ? 'ok' : 'fallback',
      httpStatus: res.status,
      durationMs: res.durationMs,
      recordCount: features.length,
      note: `HUC-12 ${huc12} · ${areaSqKm.toFixed(1)} km² · ${renderedCount}/${rawVertexCount} vertices (full retained)`,
    }),
  );

  return {
    huc12,
    name,
    huc8: huc12.slice(0, 8),
    huc8Name: 'Sub-Basin',
    states,
    areaSqKm,
    areaAcres: Math.round(areaAcres),
    areaSqMi: areaSqKm * 0.386102,
    rings,
    fullRings: fullRings.length > 0 ? fullRings : undefined,
    rawVertexCount,
    centroid,
    isEstimatedFallback: rings.length === 0,
  };
}

async function queryWbdHuc8(
  lat: number,
  lon: number,
  log: QueryProvenanceRecord[],
  signal?: AbortSignal,
): Promise<Huc8Boundary | null> {
  const url =
    'https://hydro.nationalmap.gov/arcgis/rest/services/wbd/MapServer/4/query' +
    `?geometry=${lon},${lat}&geometryType=esriGeometryPoint&inSR=4326` +
    '&spatialRel=esriSpatialRelIntersects&outFields=huc8,name,areasqkm,areaacres' +
    '&returnGeometry=true&maxAllowableOffset=0.003&outSR=4326&f=json';

  const res = await fetchJsonWithTiming(url, { signal });
  if (!res.ok || !res.json) {
    log.push(
      makeLogEntry({
        serviceKey: 'wbd-huc8',
        serviceLabel: 'WBD HUC-8 Sub-Basin',
        provider: 'USGS National Map',
        url,
        status: 'error',
        httpStatus: res.status,
        durationMs: res.durationMs,
        recordCount: 0,
        note: res.error ?? 'HUC-8 lookup failed.',
      }),
    );
    return null;
  }

  const features = asArray(res.json.features);
  const first = features.length > 0 ? asObject(features[0]) : null;
  const attrs = first ? asObject(first.attributes) : null;
  const huc8 = attrs ? strVal(attrs, 'huc8', 'HUC8') : '';
  const name = attrs ? strVal(attrs, 'name', 'NAME') : '';
  const areaSqKm = attrs ? numVal(attrs, 'areasqkm', 'AREASQKM') ?? undefined : undefined;
  const areaAcres = attrs ? numVal(attrs, 'areaacres', 'AREAACRES') ?? undefined : undefined;

  const rings: LatLon[][] = [];
  const geomRings = asArray(asObject(first?.geometry)?.rings);
  for (const r of geomRings) {
    const arr = asArray(r);
    const pts: LatLon[] = [];
    for (const rawPair of arr) {
      const pair = asArray(rawPair);
      if (pair.length >= 2 && typeof pair[0] === 'number' && typeof pair[1] === 'number') {
        pts.push({ lat: pair[1], lon: pair[0] });
      }
    }
    if (pts.length >= 3) rings.push(pts);
  }

  const vertCount = rings.reduce((acc, r) => acc + r.length, 0);
  log.push(
    makeLogEntry({
      serviceKey: 'wbd-huc8',
      serviceLabel: 'WBD HUC-8 Sub-Basin',
      provider: 'USGS National Map',
      url,
      status: huc8 ? 'ok' : 'empty',
      httpStatus: res.status,
      durationMs: res.durationMs,
      recordCount: huc8 ? features.length : 0,
      note: huc8
        ? `${huc8} · ${name || 'Unnamed Sub-Basin'}${vertCount > 0 ? ` · ${vertCount} vertices` : ''}`
        : 'No intersecting HUC-8 record',
    }),
  );

  return huc8 ? { huc8, name, areaSqKm, areaAcres, rings } : null;
}

async function fetchWatershedBoundary(
  lat: number,
  lon: number,
  log: QueryProvenanceRecord[],
  signal?: AbortSignal,
): Promise<WatershedBoundary> {
  const [huc12, huc8] = await Promise.all([
    queryWbdHuc12(lat, lon, log, signal),
    queryWbdHuc8(lat, lon, log, signal),
  ]);

  if (huc12) {
    return {
      ...huc12,
      huc8: huc8?.huc8 ?? huc12.huc12.slice(0, 8),
      huc8Name: huc8?.name || `Sub-Basin ${huc12.huc12.slice(0, 8)}`,
      huc8Boundary: huc8 && huc8.rings.length > 0 ? huc8 : undefined,
    };
  }
  const fallback = buildFallbackWatershed(lat, lon);
  if (huc8) {
    return {
      ...fallback,
      huc8: huc8.huc8,
      huc8Name: huc8.name || fallback.huc8Name,
      huc8Boundary: huc8.rings.length > 0 ? huc8 : undefined,
    };
  }
  return fallback;
}

interface NwpsBboxEntry {
  lid: string;
  rfcAbbreviation?: string;
  name: string;
  lat: number;
  lon: number;
  stageFt: number | null;
  flowCfs: number | null;
  lastIso: string;
  primaryUnit: string;
  secondaryUnit: string;
  distanceKm: number;
}

function normalizeFlowToCfs(raw: number | null, unit: string): number | null {
  if (raw == null || raw <= -900) return null;
  return unit.toLowerCase() === 'kcfs' ? raw * 1000 : raw;
}

function normalizeStage(raw: number | null): number | null {
  if (raw == null || raw <= -900) return null;
  return raw;
}

async function queryNoaaNwpsBboxList(
  lat: number,
  lon: number,
  bbox: SearchBBox,
  log: QueryProvenanceRecord[],
  signal?: AbortSignal,
): Promise<NwpsBboxEntry[]> {
  const url =
    `https://api.water.noaa.gov/nwps/v1/gauges?bbox.xmin=${bbox.minLon.toFixed(6)}` +
    `&bbox.ymin=${bbox.minLat.toFixed(6)}&bbox.xmax=${bbox.maxLon.toFixed(6)}` +
    `&bbox.ymax=${bbox.maxLat.toFixed(6)}&srid=EPSG_4326`;

  const res = await fetchJsonWithTiming(url, { signal });
  if (!res.ok || !res.json) {
    log.push(
      makeLogEntry({
        serviceKey: 'nwps-gauges',
        serviceLabel: `NWPS Gauges (±${bbox.deltaDeg.toFixed(2)}°)`,
        provider: 'NOAA Water Prediction',
        url,
        status: 'error',
        httpStatus: res.status,
        durationMs: res.durationMs,
        recordCount: 0,
        note: res.error ?? 'NWPS bbox endpoint unavailable.',
      }),
    );
    return [];
  }

  const rawGauges = asArray(res.json.gauges);
  const parsed: NwpsBboxEntry[] = [];
  for (const rawG of rawGauges) {
    const g = asObject(rawG);
    if (!g) continue;
    const lid = strVal(g, 'lid');
    const name = strVal(g, 'name') || lid;
    const gLat = numVal(g, 'latitude');
    const gLon = numVal(g, 'longitude');
    if (!lid || gLat == null || gLon == null) continue;

    const obs = asObject(asObject(g.status)?.observed);
    const rfcObj = asObject(g.rfc);
    const rfcAbbreviation = rfcObj ? strVal(rfcObj, 'abbreviation') || undefined : undefined;
    const primaryUnit = obs ? strVal(obs, 'primaryUnit', 'primaryUnits') : 'ft';
    const secondaryUnit = obs ? strVal(obs, 'secondaryUnit', 'secondaryUnits') : 'kcfs';
    const stageFt = obs ? normalizeStage(numVal(obs, 'primary')) : null;
    const flowCfs = obs ? normalizeFlowToCfs(numVal(obs, 'secondary'), secondaryUnit) : null;
    const lastIso = obs ? strVal(obs, 'validTime') : '';

    if (stageFt == null && flowCfs == null) continue;
    parsed.push({
      lid,
      rfcAbbreviation,
      name,
      lat: gLat,
      lon: gLon,
      stageFt,
      flowCfs,
      lastIso: lastIso.startsWith('0001-') ? '' : lastIso,
      primaryUnit,
      secondaryUnit,
      distanceKm: haversineKm(lat, lon, gLat, gLon),
    });
  }

  parsed.sort((a, b) => a.distanceKm - b.distanceKm);

  log.push(
    makeLogEntry({
      serviceKey: 'nwps-gauges',
      serviceLabel: `NWPS Gauges (±${bbox.deltaDeg.toFixed(2)}°)`,
      provider: 'NOAA Water Prediction',
      url,
      status: parsed.length > 0 ? 'ok' : 'empty',
      httpStatus: res.status,
      durationMs: res.durationMs,
      recordCount: parsed.length,
      note:
        parsed.length > 0
          ? `${parsed.length} active gauges with live obs (${rawGauges.length} total in bbox)`
          : bbox.expanded
            ? 'No active NWPS gauges inside expanded ±0.95° bbox'
            : 'No active NWPS gauges inside ±0.45° bbox; expanding to ±0.95°',
    }),
  );

  return parsed;
}

async function queryNwpsDetail(
  lid: string,
  log: QueryProvenanceRecord[],
  signal?: AbortSignal,
): Promise<{ usgsId: string | null; thresholds: FloodThresholds | null }> {
  const url = `https://api.water.noaa.gov/nwps/v1/gauges/${encodeURIComponent(lid)}`;
  const res = await fetchJsonWithTiming(url, { signal });
  if (!res.ok || !res.json) {
    log.push(
      makeLogEntry({
        serviceKey: 'nwps-detail',
        serviceLabel: `NWPS Detail (${lid})`,
        provider: 'NOAA Water Prediction',
        url,
        status: 'error',
        httpStatus: res.status,
        durationMs: res.durationMs,
        recordCount: 0,
        note: res.error ?? 'Could not retrieve flood-stage metadata.',
      }),
    );
    return { usgsId: null, thresholds: null };
  }

  const usgsId = strVal(res.json, 'usgsId') || null;
  const categories = asObject(asObject(res.json.flood)?.categories);
  const action = categories ? parseValidStage(categories.action) : null;
  const minor = categories ? parseValidStage(categories.minor) : null;
  const moderate = categories ? parseValidStage(categories.moderate) : null;
  const major = categories ? parseValidStage(categories.major) : null;
  const hasAny = action != null || minor != null || moderate != null || major != null;
  const thresholds: FloodThresholds | null = hasAny
    ? {
        actionFt: action,
        minorFt: minor,
        moderateFt: moderate,
        majorFt: major,
        source: 'NOAA NWPS Official Flood Stage',
      }
    : null;

  log.push(
    makeLogEntry({
      serviceKey: 'nwps-detail',
      serviceLabel: `NWPS Detail (${lid})`,
      provider: 'NOAA Water Prediction',
      url,
      status: hasAny ? 'ok' : 'empty',
      httpStatus: res.status,
      durationMs: res.durationMs,
      recordCount: hasAny ? 1 : 0,
      note: hasAny
        ? `${usgsId ? `USGS ${usgsId} · ` : ''}ACT ${action ?? '—'} / MIN ${minor ?? '—'} / MOD ${moderate ?? '—'} / MAJ ${major ?? '—'} ft`
        : `${usgsId ? `USGS ${usgsId} · ` : ''}No published flood categories (bankfull estimate used)`,
    }),
  );

  return { usgsId, thresholds };
}

export async function fetchNwpsStageflowForGauge(
  lid: string,
  secondaryUnitHint: string = 'kcfs',
  log?: QueryProvenanceRecord[],
  signal?: AbortSignal,
): Promise<{
  readings24h: GaugeReading[];
  rateOfRiseFtPerHr: number;
  officialForecast: ForecastPoint[];
  forecastIssuedIso?: string;
  logEntry: QueryProvenanceRecord;
}> {
  const url = `https://api.water.noaa.gov/nwps/v1/gauges/${encodeURIComponent(lid)}/stageflow`;
  const res = await fetchJsonWithTiming(url, { signal });
  if (!res.ok || !res.json) {
    const entry = makeLogEntry({
      serviceKey: 'nwps-stageflow',
      serviceLabel: `NWPS Stageflow (${lid})`,
      provider: 'NOAA Water Prediction',
      url,
      status: 'error',
      httpStatus: res.status,
      durationMs: res.durationMs,
      recordCount: 0,
      note: res.error ?? 'Could not fetch observed/forecast stageflow series.',
    });
    if (log) log.push(entry);
    return { readings24h: [], rateOfRiseFtPerHr: 0, officialForecast: [], logEntry: entry };
  }

  const obsObj = asObject(res.json.observed);
  const obsSecUnit =
    (obsObj ? strVal(obsObj, 'secondaryUnits', 'secondaryUnit') : '') || secondaryUnitHint;
  const rawData = asArray(obsObj?.data);
  const cutoff = Date.now() - 26 * 3_600_000;

  const readings24h: GaugeReading[] = [];
  const stagePairs: Array<[number, number]> = [];
  for (const raw of rawData) {
    const pt = asObject(raw);
    if (!pt) continue;
    const validTime = strVal(pt, 'validTime');
    const epoch = parseIsoTimestamp(validTime);
    if (epoch == null || epoch < cutoff) continue;
    const stageFt = normalizeStage(numVal(pt, 'primary'));
    const flowCfs = normalizeFlowToCfs(numVal(pt, 'secondary'), obsSecUnit);
    if (stageFt == null && flowCfs == null) continue;
    readings24h.push({
      timestampIso: validTime,
      epochMillis: epoch,
      stageFt,
      flowCfs,
      precipIn: null,
    });
    if (stageFt != null) stagePairs.push([epoch, stageFt]);
  }

  readings24h.sort((a, b) => a.epochMillis - b.epochMillis);
  const rateOfRiseFtPerHr = computeRateOfRiseFtPerHr(stagePairs);

  // Parse authoritative NOAA RFC official forecast series (when published for this gauge)
  const fcstObj = asObject(res.json.forecast);
  const fcstSecUnit =
    (fcstObj ? strVal(fcstObj, 'secondaryUnits', 'secondaryUnit') : '') || obsSecUnit;
  const rawIssued = fcstObj ? strVal(fcstObj, 'issuedTime') : '';
  const forecastIssuedIso = rawIssued && !rawIssued.startsWith('0001-') ? rawIssued : undefined;
  const rawFcstData = asArray(fcstObj?.data);

  const officialForecast: ForecastPoint[] = [];
  let fcstPeakStage: number | null = null;
  for (const raw of rawFcstData) {
    const pt = asObject(raw);
    if (!pt) continue;
    const validTime = strVal(pt, 'validTime');
    const epoch = parseIsoTimestamp(validTime);
    if (epoch == null) continue;
    const stageFt = normalizeStage(numVal(pt, 'primary'));
    const flowCfs = normalizeFlowToCfs(numVal(pt, 'secondary'), fcstSecUnit);
    if (stageFt == null && flowCfs == null) continue;
    officialForecast.push({
      timestampIso: validTime,
      epochMillis: epoch,
      stageFt,
      flowCfs,
    });
    if (stageFt != null && (fcstPeakStage == null || stageFt > fcstPeakStage)) {
      fcstPeakStage = stageFt;
    }
  }
  officialForecast.sort((a, b) => a.epochMillis - b.epochMillis);

  const obsNote =
    readings24h.length > 0
      ? `${readings24h.length} obs (24h, dH/dt ${rateOfRiseFtPerHr >= 0 ? '+' : ''}${rateOfRiseFtPerHr.toFixed(2)} ft/hr)`
      : '0 obs in past 24h';
  const fcstNote =
    officialForecast.length > 0
      ? `${officialForecast.length} RFC fcst pts${fcstPeakStage != null ? ` (peak ${fcstPeakStage.toFixed(2)} ft)` : ''}`
      : 'No RFC forecast published';

  const entry = makeLogEntry({
    serviceKey: 'nwps-stageflow',
    serviceLabel: `NWPS Stageflow (${lid})`,
    provider: 'NOAA Water Prediction',
    url,
    status: readings24h.length > 0 || officialForecast.length > 0 ? 'ok' : 'empty',
    httpStatus: res.status,
    durationMs: res.durationMs,
    recordCount: readings24h.length + officialForecast.length,
    note: `${obsNote} · ${fcstNote}`,
  });
  if (log) log.push(entry);

  return { readings24h, rateOfRiseFtPerHr, officialForecast, forecastIssuedIso, logEntry: entry };
}

async function queryUsgsOgcLatestStage(
  lat: number,
  lon: number,
  bbox: SearchBBox,
  log: QueryProvenanceRecord[],
  signal?: AbortSignal,
): Promise<RiverGauge[]> {
  const bboxParam = `${bbox.minLon.toFixed(6)},${bbox.minLat.toFixed(6)},${bbox.maxLon.toFixed(6)},${bbox.maxLat.toFixed(6)}`;
  const url =
    `https://api.waterdata.usgs.gov/ogcapi/v0/collections/latest-continuous/items` +
    `?f=json&bbox=${bboxParam}&parameter_code=00065&limit=50`;

  const res = await fetchJsonWithTiming(url, { signal });
  if (!res.ok || !res.json) {
    log.push(
      makeLogEntry({
        serviceKey: 'usgs-ogc',
        serviceLabel: `USGS OGC Latest Stage (±${bbox.deltaDeg.toFixed(2)}°)`,
        provider: 'USGS Water Data OGC',
        url,
        status: 'error',
        httpStatus: res.status,
        durationMs: res.durationMs,
        recordCount: 0,
        note: res.error ?? 'USGS OGC latest-continuous endpoint unavailable.',
      }),
    );
    return [];
  }

  const features = asArray(res.json.features);
  const out: RiverGauge[] = [];
  const seenIds = new Set<string>();
  for (const rawF of features) {
    const f = asObject(rawF);
    if (!f) continue;
    const props = asObject(f.properties);
    const geom = asObject(f.geometry);
    const coords = asArray(geom?.coordinates);
    if (!props || coords.length < 2) continue;

    const rawLocId = strVal(props, 'monitoring_location_id');
    const siteCode = rawLocId.replace(/^USGS-/, '');
    if (!siteCode || seenIds.has(siteCode)) continue;
    const gLon = typeof coords[0] === 'number' ? coords[0] : null;
    const gLat = typeof coords[1] === 'number' ? coords[1] : null;
    const stageFt = normalizeStage(numVal(props, 'value'));
    const obsTime = strVal(props, 'time');
    const epoch = parseIsoTimestamp(obsTime);
    if (gLat == null || gLon == null || stageFt == null || epoch == null) continue;

    seenIds.add(siteCode);
    const thresholds = deriveFallbackThresholds([stageFt], stageFt);
    out.push({
      siteCode,
      name: `USGS Station ${siteCode}`,
      lat: gLat,
      lon: gLon,
      distanceKm: haversineKm(lat, lon, gLat, gLon),
      currentStageFt: stageFt,
      currentFlowCfs: null,
      rateOfRiseFtPerHr: 0,
      lastObservationIso: obsTime,
      readings24h: [
        {
          timestampIso: obsTime,
          epochMillis: epoch,
          stageFt,
          flowCfs: null,
          precipIn: null,
        },
      ],
      thresholds,
      currentRisk: classifyStageRisk(stageFt, thresholds),
    });
  }

  log.push(
    makeLogEntry({
      serviceKey: 'usgs-ogc',
      serviceLabel: `USGS OGC Latest Stage (±${bbox.deltaDeg.toFixed(2)}°)`,
      provider: 'USGS Water Data OGC',
      url,
      status: out.length > 0 ? 'ok' : 'empty',
      httpStatus: res.status,
      durationMs: res.durationMs,
      recordCount: out.length,
      note:
        out.length > 0
          ? `${out.length} live USGS gage-height stations returned`
          : 'No USGS OGC stage stations returned in bbox',
    }),
  );

  return out.sort((a, b) => a.distanceKm - b.distanceKm);
}

async function queryGaugesForBbox(
  lat: number,
  lon: number,
  bbox: SearchBBox,
  log: QueryProvenanceRecord[],
  signal?: AbortSignal,
): Promise<RiverGauge[]> {
  // Query fast, CORS-enabled NOAA NWPS v1 and USGS Water Data OGC API in parallel
  const [nwpsList, usgsOgcGauges] = await Promise.all([
    queryNoaaNwpsBboxList(lat, lon, bbox, log, signal),
    queryUsgsOgcLatestStage(lat, lon, bbox, log, signal),
  ]);

  const topNwps = nwpsList.slice(0, 12);
  // Fetch official flood categories + usgsId for nearest 8 NWPS gauges
  const detailResults = await Promise.all(
    topNwps.map((entry, idx) =>
      idx < 8 ? queryNwpsDetail(entry.lid, log, signal) : Promise.resolve({ usgsId: null, thresholds: null }),
    ),
  );

  // Fetch real 24h observed stageflow curve for nearest 2 NWPS gauges
  const stageflowResults = await Promise.all(
    topNwps.map((entry, idx) =>
      idx < 2
        ? fetchNwpsStageflowForGauge(entry.lid, entry.secondaryUnit, log, signal)
        : Promise.resolve(null),
    ),
  );

  const coveredUsgsIds = new Set<string>();
  const combined: RiverGauge[] = topNwps.map((entry, idx) => {
    const detail = detailResults[idx];
    const sf = stageflowResults[idx];
    const siteCode = detail.usgsId || entry.lid;
    if (detail.usgsId) coveredUsgsIds.add(detail.usgsId);

    const observedStages = sf
      ? sf.readings24h.map((r) => r.stageFt).filter((v): v is number => v != null)
      : entry.stageFt != null
        ? [entry.stageFt]
        : [];
    const currentStageFt =
      sf && sf.readings24h.length > 0
        ? sf.readings24h[sf.readings24h.length - 1].stageFt ?? entry.stageFt
        : entry.stageFt;
    const currentFlowCfs =
      sf && sf.readings24h.length > 0
        ? sf.readings24h[sf.readings24h.length - 1].flowCfs ?? entry.flowCfs
        : entry.flowCfs;
    const lastObservationIso =
      sf && sf.readings24h.length > 0
        ? sf.readings24h[sf.readings24h.length - 1].timestampIso || entry.lastIso
        : entry.lastIso;

    const readings24h: GaugeReading[] =
      sf && sf.readings24h.length > 0
        ? sf.readings24h
        : entry.lastIso
          ? [
              {
                timestampIso: entry.lastIso,
                epochMillis: parseIsoTimestamp(entry.lastIso) ?? Date.now(),
                stageFt: currentStageFt,
                flowCfs: currentFlowCfs,
                precipIn: null,
              },
            ]
          : [];

    const thresholds =
      detail.thresholds ?? deriveFallbackThresholds(observedStages, currentStageFt);
    const rateOfRiseFtPerHr = sf ? sf.rateOfRiseFtPerHr : 0;

    return {
      siteCode,
      nwpsLid: entry.lid,
      rfcAbbreviation: entry.rfcAbbreviation,
      name: entry.name,
      lat: entry.lat,
      lon: entry.lon,
      distanceKm: entry.distanceKm,
      currentStageFt,
      currentFlowCfs,
      rateOfRiseFtPerHr,
      lastObservationIso,
      readings24h,
      forecastIssuedIso: sf?.forecastIssuedIso,
      officialForecast:
        sf && sf.officialForecast.length > 0 ? sf.officialForecast : undefined,
      thresholds,
      currentRisk: classifyStageRisk(currentStageFt, thresholds),
    };
  });

  // Append any additional USGS OGC gauges not already represented by NWPS
  for (const g of usgsOgcGauges) {
    if (combined.length >= 15) break;
    if (!coveredUsgsIds.has(g.siteCode)) {
      combined.push(g);
    }
  }

  return combined.sort((a, b) => a.distanceKm - b.distanceKm).slice(0, 15);
}

async function fetchNearbyGauges(
  lat: number,
  lon: number,
  log: QueryProvenanceRecord[],
  signal?: AbortSignal,
): Promise<{ gauges: RiverGauge[]; searchBBox: SearchBBox }> {
  const primaryBox = buildSearchBBox(lat, lon, 0.45);
  const primary = await queryGaugesForBbox(lat, lon, primaryBox, log, signal);
  if (primary.length > 0) {
    return { gauges: primary, searchBBox: primaryBox };
  }

  const expandedBox = buildSearchBBox(lat, lon, 0.95);
  const expanded = await queryGaugesForBbox(lat, lon, expandedBox, log, signal);
  return { gauges: expanded, searchBBox: expandedBox };
}

async function fetchActiveNwsAlerts(
  lat: number,
  lon: number,
  log: QueryProvenanceRecord[],
  signal?: AbortSignal,
): Promise<WeatherAlertItem[]> {
  const url = `https://api.weather.gov/alerts/active?point=${lat.toFixed(6)},${lon.toFixed(6)}`;
  const res = await fetchJsonWithTiming(url, { nwsAccept: true, signal });
  if (!res.ok || !res.json) {
    log.push(
      makeLogEntry({
        serviceKey: 'nws-alerts',
        serviceLabel: 'Active NWS Bulletins',
        provider: 'NOAA NWS',
        url,
        status: 'error',
        httpStatus: res.status,
        durationMs: res.durationMs,
        recordCount: 0,
        note: res.error ?? 'Failed to fetch active NWS alerts.',
      }),
    );
    return [];
  }

  const features = asArray(res.json.features);
  const list: WeatherAlertItem[] = [];
  for (let i = 0; i < features.length; i++) {
    const props = asObject(asObject(features[i])?.properties);
    if (!props) continue;
    const event = strVal(props, 'event');
    const lower = event.toLowerCase();
    if (
      lower.includes('flood') ||
      lower.includes('rain') ||
      lower.includes('storm') ||
      lower.includes('hurricane') ||
      lower.includes('hydro')
    ) {
      list.push({
        id: strVal(props, 'id') || `nws-${i}`,
        event,
        severity: strVal(props, 'severity') || 'Moderate',
        headline: strVal(props, 'headline') || event,
        description: strVal(props, 'description'),
        effectiveIso: strVal(props, 'effective'),
        expiresIso: strVal(props, 'expires'),
        senderName: strVal(props, 'senderName') || 'NOAA National Weather Service',
      });
    }
  }

  log.push(
    makeLogEntry({
      serviceKey: 'nws-alerts',
      serviceLabel: 'Active NWS Bulletins',
      provider: 'NOAA NWS',
      url,
      status: list.length > 0 ? 'ok' : 'empty',
      httpStatus: res.status,
      durationMs: res.durationMs,
      recordCount: list.length,
      note: `${list.length} hydrologic/storm bulletins (${features.length} total active)`,
    }),
  );

  return list;
}

async function queryNwsPrecip(
  lat: number,
  lon: number,
  log: QueryProvenanceRecord[],
  signal?: AbortSignal,
): Promise<NwsPrecipBundle | null> {
  const pointUrl = `https://api.weather.gov/points/${lat.toFixed(6)},${lon.toFixed(6)}`;
  const pointRes = await fetchJsonWithTiming(pointUrl, { nwsAccept: true, signal });
  if (!pointRes.ok || !pointRes.json) {
    log.push(
      makeLogEntry({
        serviceKey: 'nws-points',
        serviceLabel: 'NWS Point Metadata',
        provider: 'NOAA NWS',
        url: pointUrl,
        status: 'error',
        httpStatus: pointRes.status,
        durationMs: pointRes.durationMs,
        recordCount: 0,
        note: pointRes.error ?? 'Outside NWS grid coverage; falling back to Open-Meteo.',
      }),
    );
    return null;
  }

  const props = asObject(pointRes.json.properties);
  if (!props) return null;

  const office = strVal(props, 'cwa', 'gridId') || null;
  const gridX = numVal(props, 'gridX');
  const gridY = numVal(props, 'gridY');
  const gridLabel =
    office && gridX != null && gridY != null ? `${office} (${gridX},${gridY})` : office;
  const gridDataUrl = strVal(props, 'forecastGridData');

  log.push(
    makeLogEntry({
      serviceKey: 'nws-points',
      serviceLabel: 'NWS Point Metadata',
      provider: 'NOAA NWS',
      url: pointUrl,
      status: gridDataUrl ? 'ok' : 'empty',
      httpStatus: pointRes.status,
      durationMs: pointRes.durationMs,
      recordCount: gridDataUrl ? 1 : 0,
      note: gridLabel ? `WFO ${gridLabel}` : 'Resolved point metadata without grid URL',
    }),
  );

  if (!gridDataUrl) return { office, gridpoint: gridLabel, hourlyForecast: [], sourceLabel: 'NOAA NWS' };

  const gridRes = await fetchJsonWithTiming(gridDataUrl, { nwsAccept: true, signal });
  if (!gridRes.ok || !gridRes.json) {
    log.push(
      makeLogEntry({
        serviceKey: 'nws-grid',
        serviceLabel: 'NWS Gridpoint QPF',
        provider: 'NOAA NWS',
        url: gridDataUrl,
        status: 'error',
        httpStatus: gridRes.status,
        durationMs: gridRes.durationMs,
        recordCount: 0,
        note: gridRes.error ?? 'Gridpoint QPF failed; falling back to Open-Meteo.',
      }),
    );
    return null;
  }

  const gridProps = asObject(gridRes.json.properties);
  const qpfValues = asArray(asObject(gridProps?.quantitativePrecipitation)?.values);
  const popValues = asArray(asObject(gridProps?.probabilityOfPrecipitation)?.values);

  const popByHour = new Map<number, number>();
  for (const raw of popValues) {
    const item = asObject(raw);
    if (!item) continue;
    const validTime = strVal(item, 'validTime');
    const prob = numVal(item, 'value');
    if (prob == null) continue;
    for (const epoch of expandIsoInterval(validTime)) {
      popByHour.set(epoch, Math.round(prob));
    }
  }

  const hourly: HourlyPrecipForecast[] = [];
  for (const raw of qpfValues) {
    const item = asObject(raw);
    if (!item) continue;
    const validTime = strVal(item, 'validTime');
    const mmTotal = numVal(item, 'value');
    if (mmTotal == null) continue;
    const hours = expandIsoInterval(validTime);
    if (hours.length === 0) continue;
    const inchesPerHour = Math.max(0, mmTotal / 25.4 / hours.length);
    for (const epoch of hours) {
      hourly.push({
        epochMillis: epoch,
        isoTime: new Date(epoch).toISOString().replace(/\.\d{3}Z$/, 'Z'),
        precipInches: inchesPerHour,
        probabilityPct: popByHour.get(epoch) ?? null,
      });
    }
  }

  const sorted = hourly.sort((a, b) => a.epochMillis - b.epochMillis).slice(0, 72);
  log.push(
    makeLogEntry({
      serviceKey: 'nws-grid',
      serviceLabel: 'NWS Gridpoint QPF',
      provider: 'NOAA NWS',
      url: gridDataUrl,
      status: sorted.length > 0 ? 'ok' : 'empty',
      httpStatus: gridRes.status,
      durationMs: gridRes.durationMs,
      recordCount: sorted.length,
      note:
        sorted.length > 0
          ? `${sorted.length} hourly QPF buckets expanded (mm → in)`
          : 'No QPF intervals returned; falling back to Open-Meteo.',
    }),
  );

  return {
    office,
    gridpoint: gridLabel,
    hourlyForecast: sorted,
    sourceLabel: 'NOAA NWS Gridpoint QPF',
  };
}

async function queryOpenMeteoPrecip(
  lat: number,
  lon: number,
  log: QueryProvenanceRecord[],
  signal?: AbortSignal,
): Promise<HourlyPrecipForecast[]> {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(6)}&longitude=${lon.toFixed(6)}` +
    '&hourly=precipitation,precipitation_probability&forecast_days=2&precipitation_unit=inch&timezone=UTC';

  const res = await fetchJsonWithTiming(url, { signal });
  if (!res.ok || !res.json) {
    log.push(
      makeLogEntry({
        serviceKey: 'open-meteo-qpf',
        serviceLabel: 'Open-Meteo QPF Fallback',
        provider: 'Open-Meteo',
        url,
        status: 'error',
        httpStatus: res.status,
        durationMs: res.durationMs,
        recordCount: 0,
        note: res.error ?? 'Fallback QPF unavailable.',
      }),
    );
    return [];
  }

  const hourly = asObject(res.json.hourly);
  const times = asArray(hourly?.time);
  const precips = asArray(hourly?.precipitation);
  const probs = asArray(hourly?.precipitation_probability);
  const out: HourlyPrecipForecast[] = [];
  const count = Math.min(times.length, precips.length);

  for (let i = 0; i < count; i++) {
    const rawT = typeof times[i] === 'string' ? (times[i] as string) : '';
    const tStr = rawT.endsWith('Z') ? rawT : `${rawT}:00Z`;
    const epoch = parseIsoTimestamp(tStr);
    if (epoch == null) continue;
    const pIn = typeof precips[i] === 'number' ? Math.max(0, precips[i] as number) : 0;
    const prob = typeof probs[i] === 'number' ? Math.round(probs[i] as number) : null;
    out.push({
      epochMillis: epoch,
      isoTime: tStr,
      precipInches: pIn,
      probabilityPct: prob,
    });
  }

  log.push(
    makeLogEntry({
      serviceKey: 'open-meteo-qpf',
      serviceLabel: 'Open-Meteo QPF Fallback',
      provider: 'Open-Meteo',
      url,
      status: out.length > 0 ? 'fallback' : 'empty',
      httpStatus: res.status,
      durationMs: res.durationMs,
      recordCount: out.length,
      note:
        out.length > 0
          ? `${out.length} hourly fallback buckets loaded (in)`
          : 'No Open-Meteo hourly precipitation values returned',
    }),
  );

  return out;
}

async function fetchPrecipForecast(
  lat: number,
  lon: number,
  log: QueryProvenanceRecord[],
  signal?: AbortSignal,
): Promise<NwsPrecipBundle> {
  const nws = await queryNwsPrecip(lat, lon, log, signal);
  if (nws && nws.hourlyForecast.length > 0) {
    return nws;
  }
  const openMeteo = await queryOpenMeteoPrecip(lat, lon, log, signal);
  return {
    office: nws?.office ?? null,
    gridpoint: nws?.gridpoint ?? null,
    hourlyForecast: openMeteo,
    sourceLabel: openMeteo.length > 0 ? 'Open-Meteo QPF Fallback' : 'QPF Unavailable',
  };
}

function parseNldiFlowlines(
  json: Record<string, unknown>,
  networkType: 'mainstem' | 'tributary',
): UpstreamFlowlineFeature[] {
  const features = asArray(json.features);
  const out: UpstreamFlowlineFeature[] = [];
  for (const rawF of features) {
    const f = asObject(rawF);
    if (!f) continue;
    const geom = asObject(f.geometry);
    const props = asObject(f.properties);
    const comid = props ? String(props.nhdplus_comid ?? props.comid ?? '') : '';
    const geomType = geom ? strVal(geom, 'type') : '';
    const rawCoords = asArray(geom?.coordinates);

    if (geomType === 'LineString') {
      const coords: LatLon[] = [];
      for (const pairRaw of rawCoords) {
        const pair = asArray(pairRaw);
        if (pair.length >= 2 && typeof pair[0] === 'number' && typeof pair[1] === 'number') {
          coords.push({ lat: pair[1], lon: pair[0] });
        }
      }
      if (coords.length >= 2) out.push({ comid, coords, networkType });
    } else if (geomType === 'MultiLineString') {
      for (const lineRaw of rawCoords) {
        const line = asArray(lineRaw);
        const coords: LatLon[] = [];
        for (const pairRaw of line) {
          const pair = asArray(pairRaw);
          if (pair.length >= 2 && typeof pair[0] === 'number' && typeof pair[1] === 'number') {
            coords.push({ lat: pair[1], lon: pair[0] });
          }
        }
        if (coords.length >= 2) out.push({ comid, coords, networkType });
      }
    }
  }
  return out;
}

function parseNldiSiteIds(json: Record<string, unknown>): string[] {
  const features = asArray(json.features);
  const ids: string[] = [];
  for (const rawF of features) {
    const props = asObject(asObject(rawF)?.properties);
    if (!props) continue;
    const rawId = strVal(props, 'identifier');
    const siteCode = rawId.replace(/^USGS-/, '').trim();
    if (siteCode) ids.push(siteCode);
  }
  return ids;
}

export interface NldiUpstreamBundle {
  comid: string | null;
  originLabel: string | null;
  flowlines: UpstreamFlowlineFeature[];
  upstreamMainstemIds: string[];
  upstreamTributaryIds: string[];
  downstreamIds: string[];
  logEntries: QueryProvenanceRecord[];
}

export function tagGaugesWithUpstream(
  gauges: RiverGauge[],
  anchorSiteCode: string | null,
  mainstemIds: string[],
  tributaryIds: string[],
  downstreamIds: string[] = [],
  watershedRings?: LatLon[][],
  isFallbackWatershed: boolean = false,
): RiverGauge[] {
  const umSet = new Set(mainstemIds);
  const utSet = new Set(tributaryIds);
  const dmSet = new Set(downstreamIds);
  const canCheckInBasin =
    !isFallbackWatershed && Array.isArray(watershedRings) && watershedRings.length > 0;

  return gauges.map((g) => {
    const isInBasin = canCheckInBasin
      ? isPointInRings(g.lat, g.lon, watershedRings)
      : false;
    const isMainstemUp = umSet.has(g.siteCode);
    const isTribUp = !isMainstemUp && utSet.has(g.siteCode);
    const isUpstream =
      (anchorSiteCode && g.siteCode === anchorSiteCode && !isMainstemUp && !isTribUp)
        ? false
        : isMainstemUp || isTribUp;
    const isDownstreamSameStream = !isUpstream && dmSet.has(g.siteCode);

    let basinRelation: RiverGauge['basinRelation'];
    if (canCheckInBasin) {
      if (isInBasin) basinRelation = 'in-basin';
      else if (isUpstream) basinRelation = 'upstream-network';
      else if (isDownstreamSameStream) basinRelation = 'downstream-same-stream';
      else basinRelation = 'out-of-basin';
    } else if (isUpstream) {
      basinRelation = 'upstream-network';
    } else if (isDownstreamSameStream) {
      basinRelation = 'downstream-same-stream';
    }

    return {
      ...g,
      isInBasin,
      isUpstream,
      upstreamRelation: isMainstemUp ? 'mainstem' : isTribUp ? 'tributary' : undefined,
      isDownstreamSameStream,
      basinRelation,
    };
  });
}

export function pickDefaultGauge(gauges: RiverGauge[]): RiverGauge | null {
  if (gauges.length === 0) return null;
  const inBasin = gauges.find((g) => g.basinRelation === 'in-basin');
  if (inBasin) return inBasin;
  const upstream = gauges.find((g) => g.basinRelation === 'upstream-network');
  if (upstream) return upstream;
  const downstream = gauges.find((g) => g.basinRelation === 'downstream-same-stream');
  if (downstream) return downstream;
  return gauges[0];
}

function parseNldiBasinPolygon(
  comid: string,
  json: Record<string, unknown>,
): NldiBasinPolygon | null {
  const features = asArray(json.features);
  const first = features.length > 0 ? asObject(features[0]) : null;
  const geom = asObject(first?.geometry);
  if (!geom) return null;
  const gType = strVal(geom, 'type');
  const rawCoords = asArray(geom.coordinates);
  const rings: LatLon[][] = [];

  const extractRing = (rawRing: unknown) => {
    const arr = asArray(rawRing);
    const pts: LatLon[] = [];
    for (const pairRaw of arr) {
      const pair = asArray(pairRaw);
      if (pair.length >= 2 && typeof pair[0] === 'number' && typeof pair[1] === 'number') {
        pts.push({ lat: pair[1], lon: pair[0] });
      }
    }
    if (pts.length >= 3) rings.push(pts);
  };

  if (gType === 'Polygon') {
    if (rawCoords.length > 0) extractRing(rawCoords[0]);
  } else if (gType === 'MultiPolygon') {
    for (const polyRaw of rawCoords) {
      const poly = asArray(polyRaw);
      if (poly.length > 0) extractRing(poly[0]);
    }
  }

  if (rings.length === 0) return null;
  const areaSqKm = Math.max(0.1, computeRingsAreaSqKm(rings));
  const allPts = rings.flat();
  const centroid: LatLon = {
    lat: allPts.reduce((acc, p) => acc + p.lat, 0) / allPts.length,
    lon: allPts.reduce((acc, p) => acc + p.lon, 0) / allPts.length,
  };

  return {
    comid,
    areaSqKm,
    areaAcres: Math.round(areaSqKm * 247.105),
    areaSqMi: areaSqKm * 0.386102,
    rings,
    centroid,
  };
}

/**
 * Fetches official NOAA National Water Model (NWM) streamflow for ANY NHDPlus reach COMID,
 * including completely ungauged creeks.
 */
async function fetchNwmReachStreamflow(
  comid: string,
  log: QueryProvenanceRecord[],
  signal?: AbortSignal,
): Promise<NwmReachForecast | null> {
  const safeComid = comid.replace(/[^\d]/g, '');
  if (!safeComid) return null;

  const aaUrl = `https://api.water.noaa.gov/nwps/v1/reaches/${safeComid}/streamflow?series=analysis_assimilation`;
  const srUrl = `https://api.water.noaa.gov/nwps/v1/reaches/${safeComid}/streamflow?series=short_range`;

  const [aaRes, srRes] = await Promise.all([
    fetchJsonWithTiming(aaUrl, { signal, timeoutMs: 12_000 }),
    fetchJsonWithTiming(srUrl, { signal, timeoutMs: 12_000 }),
  ]);

  const parseSeries = (obj: Record<string, unknown> | null): NwmFlowPoint[] => {
    const rawData = asArray(asObject(obj?.series)?.data);
    const out: NwmFlowPoint[] = [];
    for (const rawPt of rawData) {
      const pt = asObject(rawPt);
      if (!pt) continue;
      const validTime = strVal(pt, 'validTime');
      const epoch = parseIsoTimestamp(validTime);
      const flow = numVal(pt, 'flow');
      if (epoch == null || flow == null || flow < 0) continue;
      out.push({ timestampIso: validTime, epochMillis: epoch, flowCfs: flow });
    }
    out.sort((a, b) => a.epochMillis - b.epochMillis);
    return out;
  };

  const baseJson = srRes.json ?? aaRes.json;
  if (!baseJson) {
    log.push(
      makeLogEntry({
        serviceKey: 'nwm-streamflow',
        serviceLabel: `NOAA NWM Reach Flow (COMID ${safeComid})`,
        provider: 'NOAA National Water Center',
        url: srUrl,
        status: 'error',
        httpStatus: srRes.status ?? aaRes.status,
        durationMs: Math.max(aaRes.durationMs, srRes.durationMs),
        recordCount: 0,
        note: srRes.error ?? aaRes.error ?? 'NWM reach forecast unavailable.',
      }),
    );
    return null;
  }

  const reachObj = asObject(baseJson.reach);
  const analysisPoints = aaRes.json ? parseSeries(asObject(aaRes.json.analysisAssimilation)) : [];
  const shortRangePoints = srRes.json ? parseSeries(asObject(srRes.json.shortRange)) : [];
  const referenceTimeIso = srRes.json
    ? strVal(asObject(asObject(srRes.json.shortRange)?.series) ?? {}, 'referenceTime') || undefined
    : undefined;

  const currentFlowCfs =
    analysisPoints.length > 0
      ? analysisPoints[analysisPoints.length - 1].flowCfs
      : shortRangePoints.length > 0
        ? shortRangePoints[0].flowCfs
        : null;

  let peakFlowCfs: number | null = null;
  let peakTimeIso: string | null = null;
  for (const pt of shortRangePoints) {
    if (peakFlowCfs == null || pt.flowCfs > peakFlowCfs) {
      peakFlowCfs = pt.flowCfs;
      peakTimeIso = pt.timestampIso;
    }
  }

  const reachName = (reachObj ? strVal(reachObj, 'name') : '') || `Reach ${safeComid}`;
  const totalPts = analysisPoints.length + shortRangePoints.length;

  log.push(
    makeLogEntry({
      serviceKey: 'nwm-streamflow',
      serviceLabel: `NOAA NWM Reach Flow (${reachName})`,
      provider: 'NOAA National Water Center',
      url: srUrl,
      status: totalPts > 0 ? 'ok' : 'empty',
      httpStatus: srRes.status ?? aaRes.status,
      durationMs: Math.max(aaRes.durationMs, srRes.durationMs),
      recordCount: totalPts,
      note:
        totalPts > 0
          ? `${analysisPoints.length} analysis + ${shortRangePoints.length} short-range hrs · now ${currentFlowCfs != null ? Math.round(currentFlowCfs) : '?'} cfs, peak ${peakFlowCfs != null ? Math.round(peakFlowCfs) : '?'} cfs`
          : 'No NWM streamflow values returned for this COMID.',
    }),
  );

  return {
    reachId: safeComid,
    reachName,
    lat: (reachObj ? numVal(reachObj, 'latitude') : null) ?? 0,
    lon: (reachObj ? numVal(reachObj, 'longitude') : null) ?? 0,
    referenceTimeIso,
    analysisPoints,
    shortRangePoints,
    currentFlowCfs,
    peakFlowCfs,
    peakTimeIso,
  };
}

/**
 * Fetches real antecedent 5-day rainfall & soil moisture (Open-Meteo) to derive
 * standard NRCS Antecedent Moisture Condition (AMC I Dry / II Normal / III Wet).
 */
async function fetchAntecedentConditions(
  lat: number,
  lon: number,
  log: QueryProvenanceRecord[],
  signal?: AbortSignal,
): Promise<AntecedentConditions | null> {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(6)}&longitude=${lon.toFixed(6)}` +
    '&hourly=precipitation,soil_moisture_0_to_1cm,soil_moisture_9_to_27cm' +
    '&past_days=5&forecast_days=1&precipitation_unit=inch&timezone=UTC';

  const res = await fetchJsonWithTiming(url, { signal, timeoutMs: 10_000 });
  if (!res.ok || !res.json) {
    log.push(
      makeLogEntry({
        serviceKey: 'open-meteo-amc',
        serviceLabel: 'Antecedent Rain & Soil Moisture',
        provider: 'Open-Meteo',
        url,
        status: 'error',
        httpStatus: res.status,
        durationMs: res.durationMs,
        recordCount: 0,
        note: res.error ?? 'Antecedent soil moisture unavailable.',
      }),
    );
    return null;
  }

  const hourly = asObject(res.json.hourly);
  const times = asArray(hourly?.time);
  const precips = asArray(hourly?.precipitation);
  const smSurf = asArray(hourly?.soil_moisture_0_to_1cm);
  const smRoot = asArray(hourly?.soil_moisture_9_to_27cm);
  const nowMs = Date.now();
  const fiveDaysAgoMs = nowMs - 5 * 24 * 3_600_000;
  const dayAgoMs = nowMs - 24 * 3_600_000;

  let past5dPrecipIn = 0;
  let past24hPrecipIn = 0;
  let latestSurf: number | null = null;
  let latestRoot: number | null = null;

  for (let i = 0; i < times.length; i++) {
    const rawT = typeof times[i] === 'string' ? (times[i] as string) : '';
    const epoch = parseIsoTimestamp(rawT.endsWith('Z') ? rawT : `${rawT}:00Z`);
    if (epoch == null || epoch > nowMs) continue;
    const p = typeof precips[i] === 'number' ? Math.max(0, precips[i] as number) : 0;
    if (epoch >= fiveDaysAgoMs) past5dPrecipIn += p;
    if (epoch >= dayAgoMs) past24hPrecipIn += p;
    if (typeof smSurf[i] === 'number' && Number.isFinite(smSurf[i] as number)) {
      latestSurf = smSurf[i] as number;
    }
    if (typeof smRoot[i] === 'number' && Number.isFinite(smRoot[i] as number)) {
      latestRoot = smRoot[i] as number;
    }
  }

  // Classify standard NRCS AMC from 5-day rain (dormant/winter threshold) or soil moisture saturation
  let amcClass: AntecedentConditions['amcClass'] = 'AMC_II';
  let amcLabel = 'AMC II (Normal)';
  let amcReason = 'Moderate antecedent soil moisture';

  const wetByRain = past5dPrecipIn >= 1.1;
  const dryByRain = past5dPrecipIn < 0.5;
  const wetBySoil = (latestSurf != null && latestSurf >= 0.34) || (latestRoot != null && latestRoot >= 0.36);
  const dryBySoil = latestSurf != null && latestSurf < 0.14 && (latestRoot == null || latestRoot < 0.20);

  if (wetByRain || wetBySoil) {
    amcClass = 'AMC_III';
    amcLabel = 'AMC III (Wet / Saturated)';
    amcReason = wetByRain
      ? `${past5dPrecipIn.toFixed(2)} in rain in past 5 days`
      : `High soil moisture (${Math.round((latestSurf ?? latestRoot ?? 0) * 100)}% VWC)`;
  } else if (dryByRain && dryBySoil) {
    amcClass = 'AMC_I';
    amcLabel = 'AMC I (Dry)';
    amcReason = `${past5dPrecipIn.toFixed(2)} in 5d rain & low soil moisture (${Math.round((latestSurf ?? 0) * 100)}%)`;
  } else {
    amcReason = `${past5dPrecipIn.toFixed(2)} in 5d rain · ${latestSurf != null ? `${Math.round(latestSurf * 100)}%` : 'n/a'} surface moisture`;
  }

  const elevationM = numVal(res.json, 'elevation');

  log.push(
    makeLogEntry({
      serviceKey: 'open-meteo-amc',
      serviceLabel: 'Antecedent Rain & Soil Moisture',
      provider: 'Open-Meteo',
      url,
      status: 'ok',
      httpStatus: res.status,
      durationMs: res.durationMs,
      recordCount: 1,
      note: `${amcLabel} · 5d rain ${past5dPrecipIn.toFixed(2)} in · 0–1cm VWC ${latestSurf != null ? `${Math.round(latestSurf * 100)}%` : '—'} · 9–27cm VWC ${latestRoot != null ? `${Math.round(latestRoot * 100)}%` : '—'}`,
    }),
  );

  return {
    past24hPrecipIn,
    past5dPrecipIn,
    surfaceSoilMoisture: latestSurf,
    rootZoneSoilMoisture: latestRoot,
    elevationM,
    amcClass,
    amcLabel,
    amcReason,
    sourceLabel: 'Open-Meteo ERA5/HRRR Soil & 5d Rain',
  };
}

export interface NldiUpstreamBundleExtended extends NldiUpstreamBundle {
  basin: NldiBasinPolygon | null;
}

/**
 * Fetches upstream mainstem + tributary flowlines, upstream/downstream NWIS gauge IDs,
 * and the real topographic contributing drainage basin polygon from USGS NLDI (NHDPlus).
 */
export async function fetchNldiUpstreamForTarget(params: {
  location: LatLon;
  anchorGauge?: RiverGauge | null;
  useGaugeOrigin?: boolean;
  signal?: AbortSignal;
}): Promise<NldiUpstreamBundleExtended> {
  const { location, anchorGauge, useGaugeOrigin = false, signal } = params;
  const logEntries: QueryProvenanceRecord[] = [];
  const shouldUseGauge =
    useGaugeOrigin &&
    anchorGauge != null &&
    /^\d+$/.test(anchorGauge.siteCode) &&
    anchorGauge.distanceKm <= 35;

  let baseNavUrl = '';
  let comid: string | null = null;
  let originLabel: string | null = null;

  if (shouldUseGauge && anchorGauge) {
    baseNavUrl = `https://api.water.usgs.gov/nldi/linked-data/nwissite/USGS-${encodeURIComponent(anchorGauge.siteCode)}/navigation`;
    originLabel = `USGS ${anchorGauge.siteCode}`;
  } else {
    const posUrl = `https://api.water.usgs.gov/nldi/linked-data/comid/position?coords=POINT(${location.lon.toFixed(6)}%20${location.lat.toFixed(6)})`;
    const posRes = await fetchJsonWithTiming(posUrl, { signal });
    const first = posRes.json ? asObject(asArray(posRes.json.features)[0]) : null;
    const props = first ? asObject(first.properties) : null;
    comid = props ? String(props.comid ?? props.identifier ?? '') || null : null;

    logEntries.push(
      makeLogEntry({
        serviceKey: 'nldi-comid',
        serviceLabel: 'NLDI NHDPlus COMID (Target)',
        provider: 'USGS NLDI',
        url: posUrl,
        status: comid ? 'ok' : posRes.ok ? 'empty' : 'error',
        httpStatus: posRes.status,
        durationMs: posRes.durationMs,
        recordCount: comid ? 1 : 0,
        note: comid
          ? `Target basin reach COMID ${comid}`
          : posRes.error ?? 'No NHDPlus flowline reach near target',
      }),
    );

    if (!comid) {
      return {
        comid: null,
        originLabel: null,
        flowlines: [],
        upstreamMainstemIds: [],
        upstreamTributaryIds: [],
        downstreamIds: [],
        basin: null,
        logEntries,
      };
    }
    baseNavUrl = `https://api.water.usgs.gov/nldi/linked-data/comid/${encodeURIComponent(comid)}/navigation`;
    originLabel = `Target COMID ${comid}`;
  }

  const umFlowUrl = `${baseNavUrl}/UM/flowlines?distance=80`;
  const utFlowUrl = `${baseNavUrl}/UT/flowlines?distance=50`;
  const umSitesUrl = `${baseNavUrl}/UM/nwissite?distance=80`;
  const utSitesUrl = `${baseNavUrl}/UT/nwissite?distance=50`;
  const dmSitesUrl = `${baseNavUrl}/DM/nwissite?distance=20`;
  const basinUrl = comid
    ? `https://api.water.usgs.gov/nldi/linked-data/comid/${encodeURIComponent(comid)}/basin?f=json`
    : '';

  const [umFlowRes, utFlowRes, umSitesRes, utSitesRes, dmSitesRes, basinRes] = await Promise.all([
    fetchJsonWithTiming(umFlowUrl, { signal }),
    fetchJsonWithTiming(utFlowUrl, { signal }),
    fetchJsonWithTiming(umSitesUrl, { signal }),
    fetchJsonWithTiming(utSitesUrl, { signal }),
    fetchJsonWithTiming(dmSitesUrl, { signal }),
    basinUrl ? fetchJsonWithTiming(basinUrl, { signal }) : Promise.resolve(null),
  ]);

  const basin =
    comid && basinRes?.ok && basinRes.json ? parseNldiBasinPolygon(comid, basinRes.json) : null;

  if (basinUrl && basinRes) {
    logEntries.push(
      makeLogEntry({
        serviceKey: 'nldi-basin',
        serviceLabel: `NLDI Contributing Basin (COMID ${comid})`,
        provider: 'USGS NLDI',
        url: basinUrl,
        status: basin ? 'ok' : basinRes.ok ? 'empty' : 'error',
        httpStatus: basinRes.status,
        durationMs: basinRes.durationMs,
        recordCount: basin ? 1 : 0,
        note: basin
          ? `${basin.areaSqMi.toFixed(1)} sq mi (${basin.areaSqKm.toFixed(1)} km²) true upstream basin polygon`
          : basinRes.error ?? 'No contributing basin polygon returned',
      }),
    );
  }

  const umFlowlines =
    umFlowRes.ok && umFlowRes.json ? parseNldiFlowlines(umFlowRes.json, 'mainstem') : [];
  const utFlowlinesRaw =
    utFlowRes.ok && utFlowRes.json ? parseNldiFlowlines(utFlowRes.json, 'tributary') : [];

  // Deduplicate tributary segments that overlap mainstem COMIDs
  const mainstemComids = new Set(umFlowlines.map((s) => s.comid).filter(Boolean));
  const utFlowlines = utFlowlinesRaw
    .filter((s) => !s.comid || !mainstemComids.has(s.comid))
    .slice(0, 120);
  const flowlines = [...umFlowlines, ...utFlowlines];

  const upstreamMainstemIds =
    umSitesRes.ok && umSitesRes.json ? parseNldiSiteIds(umSitesRes.json) : [];
  const upstreamTributaryIds =
    utSitesRes.ok && utSitesRes.json ? parseNldiSiteIds(utSitesRes.json) : [];
  const downstreamIds =
    dmSitesRes.ok && dmSitesRes.json ? parseNldiSiteIds(dmSitesRes.json) : [];

  logEntries.push(
    makeLogEntry({
      serviceKey: 'nldi-flowlines',
      serviceLabel: `NLDI Flowlines (${originLabel})`,
      provider: 'USGS NLDI',
      url: umFlowUrl,
      status: flowlines.length > 0 ? 'ok' : umFlowRes.ok ? 'empty' : 'error',
      httpStatus: umFlowRes.status,
      durationMs: Math.max(umFlowRes.durationMs, utFlowRes.durationMs),
      recordCount: flowlines.length,
      note:
        flowlines.length > 0
          ? `${umFlowlines.length} mainstem (UM 80km) + ${utFlowlines.length} tributary (UT 50km) segments`
          : umFlowRes.error ?? 'No upstream flowline segments returned',
    }),
  );

  const uniqueUp = new Set([...upstreamMainstemIds, ...upstreamTributaryIds]);
  logEntries.push(
    makeLogEntry({
      serviceKey: 'nldi-upstream-sites',
      serviceLabel: `NLDI Network Gauges (${originLabel})`,
      provider: 'USGS NLDI',
      url: umSitesUrl,
      status:
        uniqueUp.size > 0 || downstreamIds.length > 0
          ? 'ok'
          : umSitesRes.ok
            ? 'empty'
            : 'error',
      httpStatus: umSitesRes.status,
      durationMs: Math.max(umSitesRes.durationMs, utSitesRes.durationMs, dmSitesRes.durationMs),
      recordCount: uniqueUp.size + downstreamIds.length,
      note: `${upstreamMainstemIds.length} UM · ${upstreamTributaryIds.length} UT · ${downstreamIds.length} DM NWIS sites`,
    }),
  );

  return {
    comid,
    originLabel,
    flowlines,
    upstreamMainstemIds,
    upstreamTributaryIds,
    downstreamIds,
    basin,
    logEntries,
  };
}

/**
 * Discovers real USGS stream monitoring stations inside the active HUC-12 polygon
 * that are absent from live 00065 stage feeds (e.g., crest-stage/event-only or historic gauges).
 */
async function fetchInBasinInactiveSites(
  watershed: WatershedBoundary,
  targetLocation: LatLon,
  liveSiteCodes: Set<string>,
  log: QueryProvenanceRecord[],
  signal?: AbortSignal,
): Promise<InBasinInactiveSite[]> {
  if (watershed.isEstimatedFallback) return [];
  const activeRings =
    watershed.fullRings && watershed.fullRings.length > 0 ? watershed.fullRings : watershed.rings;
  const tightBox = computeRingsBBox(activeRings, 0.004);
  if (!tightBox) return [];

  const bboxParam = `${tightBox.minLon.toFixed(6)},${tightBox.minLat.toFixed(6)},${tightBox.maxLon.toFixed(6)},${tightBox.maxLat.toFixed(6)}`;
  const url =
    `https://api.waterdata.usgs.gov/ogcapi/v0/collections/monitoring-locations/items` +
    `?f=json&bbox=${bboxParam}&site_type_code=ST&limit=100`;

  const res = await fetchJsonWithTiming(url, { signal });
  if (!res.ok || !res.json) {
    log.push(
      makeLogEntry({
        serviceKey: 'usgs-inbasin-sites',
        serviceLabel: `In-Basin USGS Stream Sites (${watershed.huc12})`,
        provider: 'USGS Water Data OGC',
        url,
        status: 'error',
        httpStatus: res.status,
        durationMs: res.durationMs,
        recordCount: 0,
        note: res.error ?? 'Could not query in-basin USGS monitoring locations.',
      }),
    );
    return [];
  }

  const features = asArray(res.json.features);
  const candidates: Array<{
    siteCode: string;
    rawId: string;
    name: string;
    lat: number;
    lon: number;
    drainageAreaSqMi: number | null;
  }> = [];

  for (const rawF of features) {
    const f = asObject(rawF);
    const props = asObject(f?.properties);
    const geom = asObject(f?.geometry);
    const coords = asArray(geom?.coordinates);
    if (!props || coords.length < 2) continue;

    const rawId = strVal(props, 'id', 'monitoring_location_id');
    const siteCode = rawId.replace(/^USGS-/, '').trim();
    if (!siteCode || liveSiteCodes.has(siteCode)) continue;

    const gLon = typeof coords[0] === 'number' ? coords[0] : null;
    const gLat = typeof coords[1] === 'number' ? coords[1] : null;
    if (gLat == null || gLon == null) continue;
    if (!isPointInRings(gLat, gLon, activeRings)) continue;

    candidates.push({
      siteCode,
      rawId: rawId || `USGS-${siteCode}`,
      name: strVal(props, 'monitoring_location_name') || `USGS ${siteCode}`,
      lat: gLat,
      lon: gLon,
      drainageAreaSqMi: numVal(props, 'drainage_area'),
    });
  }

  if (candidates.length === 0) {
    log.push(
      makeLogEntry({
        serviceKey: 'usgs-inbasin-sites',
        serviceLabel: `In-Basin USGS Stream Sites (${watershed.huc12})`,
        provider: 'USGS Water Data OGC',
        url,
        status: 'empty',
        httpStatus: res.status,
        durationMs: res.durationMs,
        recordCount: 0,
        note: 'No additional non-live USGS stream sites found inside HUC-12 polygon',
      }),
    );
    return [];
  }

  const currentYear = new Date().getUTCFullYear();
  const topCandidates = candidates.slice(0, 6);
  const enriched = await Promise.all(
    topCandidates.map(async (c): Promise<InBasinInactiveSite> => {
      const metaUrl =
        `https://api.waterdata.usgs.gov/ogcapi/v0/collections/time-series-metadata/items` +
        `?f=json&monitoring_location_id=${encodeURIComponent(c.rawId)}&limit=12`;
      const metaRes = await fetchJsonWithTiming(metaUrl, { signal });
      const metaFeats = metaRes.ok && metaRes.json ? asArray(metaRes.json.features) : [];

      const paramSet = new Set<string>();
      let hasEventOnly = false;
      let hasContinuous = false;
      let minBegin = '';
      let maxEnd = '';

      for (const mf of metaFeats) {
        const p = asObject(asObject(mf)?.properties);
        if (!p) continue;
        const pCode = strVal(p, 'parameter_code');
        if (pCode) paramSet.add(pCode);
        const comp = strVal(p, 'computation_identifier').toLowerCase();
        if (comp.includes('event') || comp.includes('max at')) hasEventOnly = true;
        if (comp.includes('instantaneous') || comp.includes('mean')) hasContinuous = true;
        const begin = strVal(p, 'begin').slice(0, 10);
        const end = strVal(p, 'end').slice(0, 10);
        if (begin && (!minBegin || begin < minBegin)) minBegin = begin;
        if (end && (!maxEnd || end > maxEnd)) maxEnd = end;
      }

      const endYear = maxEnd ? Number(maxEnd.slice(0, 4)) : NaN;
      let status: InBasinInactiveSite['status'] = 'inactive';
      let statusLabel = 'No live 00065 stage telemetry';

      if (metaFeats.length > 0 && hasEventOnly && !hasContinuous) {
        status = 'event-only';
        statusLabel = `Crest-stage / event only${maxEnd ? ` (thru ${maxEnd})` : ''}`;
      } else if (Number.isFinite(endYear) && endYear < currentYear - 1) {
        status = 'historic';
        statusLabel = `Historic / discontinued (${minBegin ? minBegin.slice(0, 4) + '–' : 'ended '}${maxEnd.slice(0, 4)})`;
      } else if (paramSet.has('00060') && !paramSet.has('00065')) {
        status = 'no-stage';
        statusLabel = `Discharge only (no stage)${maxEnd ? ` · thru ${maxEnd}` : ''}`;
      } else if (maxEnd) {
        statusLabel = `No live stage (last ${maxEnd})`;
      }

      return {
        siteCode: c.siteCode,
        name: c.name,
        lat: c.lat,
        lon: c.lon,
        distanceKm: haversineKm(targetLocation.lat, targetLocation.lon, c.lat, c.lon),
        drainageAreaSqMi: c.drainageAreaSqMi,
        status,
        statusLabel,
        parameterCodes: Array.from(paramSet),
        beginDate: minBegin || undefined,
        endDate: maxEnd || undefined,
      };
    }),
  );

  enriched.sort((a, b) => a.distanceKm - b.distanceKm);

  log.push(
    makeLogEntry({
      serviceKey: 'usgs-inbasin-sites',
      serviceLabel: `In-Basin USGS Stream Sites (${watershed.huc12})`,
      provider: 'USGS Water Data OGC',
      url,
      status: 'ok',
      httpStatus: res.status,
      durationMs: res.durationMs,
      recordCount: enriched.length,
      note: `${enriched.length} non-live stream site(s) inside HUC-12: ${enriched.map((s) => `${s.siteCode} (${s.status})`).join(', ')}`,
    }),
  );

  return enriched;
}

const CATFIM_BASE =
  'https://maps.water.noaa.gov/server/rest/services/fim_libs/static_stage_based_catfim/FeatureServer';

const CATFIM_THRESHOLD_LAYERS: Array<{ id: number; category: CatFimCategory }> = [
  { id: 3, category: 'action' },
  { id: 6, category: 'minor' },
  { id: 9, category: 'moderate' },
  { id: 12, category: 'major' },
  { id: 13, category: 'record' },
];

/**
 * Fetches official NOAA/NWS Static Stage-Based CatFIM (HAND) inundation mapping
 * metadata and threshold polygons (±5 mi upstream/downstream) for an NWPS gauge.
 */
export async function fetchCatFimForGauge(
  lid: string,
  signal?: AbortSignal,
): Promise<{ bundle: CatFimBundle; logEntries: QueryProvenanceRecord[] }> {
  const safeLid = lid.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const logEntries: QueryProvenanceRecord[] = [];
  if (!safeLid) {
    return {
      bundle: {
        ahpsLid: '',
        mapped: false,
        status: 'Invalid NWS LID',
        fimVersion: null,
        modelVersion: null,
        zeroDatumFt: null,
        verticalDatum: null,
        polygons: [],
      },
      logEntries,
    };
  }

  const siteUrl =
    `${CATFIM_BASE}/0/query?where=UPPER(ahps_lid)%3D%27${encodeURIComponent(safeLid)}%27` +
    `&outFields=ahps_lid,name,mapped,status,nws_data_zero_datum,nws_data_vertical_datum_name,fim_version,model_version` +
    `&returnGeometry=false&f=json`;

  const siteRes = await fetchJsonWithTiming(siteUrl, { signal });
  if (!siteRes.ok || !siteRes.json) {
    logEntries.push(
      makeLogEntry({
        serviceKey: 'catfim-site',
        serviceLabel: `NOAA CatFIM Status (${safeLid})`,
        provider: 'NOAA National Water Center',
        url: siteUrl,
        status: 'error',
        httpStatus: siteRes.status,
        durationMs: siteRes.durationMs,
        recordCount: 0,
        note: siteRes.error ?? 'Could not reach NOAA CatFIM FeatureServer.',
      }),
    );
    return {
      bundle: {
        ahpsLid: safeLid,
        mapped: false,
        status: 'CatFIM service unavailable',
        fimVersion: null,
        modelVersion: null,
        zeroDatumFt: null,
        verticalDatum: null,
        polygons: [],
      },
      logEntries,
    };
  }

  const firstFeat = asObject(asArray(siteRes.json.features)[0]);
  const attrs = asObject(firstFeat?.attributes);
  if (!attrs) {
    logEntries.push(
      makeLogEntry({
        serviceKey: 'catfim-site',
        serviceLabel: `NOAA CatFIM Status (${safeLid})`,
        provider: 'NOAA National Water Center',
        url: siteUrl,
        status: 'empty',
        httpStatus: siteRes.status,
        durationMs: siteRes.durationMs,
        recordCount: 0,
        note: `${safeLid} is not present in NOAA Static Stage-Based CatFIM.`,
      }),
    );
    return {
      bundle: {
        ahpsLid: safeLid,
        mapped: false,
        status: 'Not in NOAA CatFIM catalog',
        fimVersion: null,
        modelVersion: null,
        zeroDatumFt: null,
        verticalDatum: null,
        polygons: [],
      },
      logEntries,
    };
  }

  const mappedFlag = strVal(attrs, 'mapped').toLowerCase() === 'yes';
  const statusText = strVal(attrs, 'status') || (mappedFlag ? 'Mapped' : 'Not mapped');
  const fimVersion = strVal(attrs, 'fim_version') || null;
  const modelVersion = strVal(attrs, 'model_version') || null;
  const rawZeroDatum = strVal(attrs, 'nws_data_zero_datum');
  const parsedDatum = rawZeroDatum ? Number(rawZeroDatum) : NaN;
  const zeroDatumFt = Number.isFinite(parsedDatum) ? parsedDatum : null;
  const verticalDatum = strVal(attrs, 'nws_data_vertical_datum_name') || null;

  logEntries.push(
    makeLogEntry({
      serviceKey: 'catfim-site',
      serviceLabel: `NOAA CatFIM Status (${safeLid})`,
      provider: 'NOAA National Water Center',
      url: siteUrl,
      status: mappedFlag ? 'ok' : 'empty',
      httpStatus: siteRes.status,
      durationMs: siteRes.durationMs,
      recordCount: 1,
      note: mappedFlag
        ? `Mapped (FIM v${fimVersion ?? '?'}, HAND ${modelVersion ?? '?'})${zeroDatumFt != null ? ` · zero datum ${zeroDatumFt} ft ${verticalDatum ?? ''}`.trimEnd() : ''}`
        : `Unmapped: ${statusText}`,
    }),
  );

  if (!mappedFlag) {
    return {
      bundle: {
        ahpsLid: safeLid,
        mapped: false,
        status: statusText,
        fimVersion,
        modelVersion,
        zeroDatumFt,
        verticalDatum,
        polygons: [],
      },
      logEntries,
    };
  }

  const t0 = performance.now();
  const polyResults = await Promise.all(
    CATFIM_THRESHOLD_LAYERS.map(async (lyr) => {
      const url =
        `${CATFIM_BASE}/${lyr.id}/query?where=UPPER(ahps_lid)%3D%27${encodeURIComponent(safeLid)}%27` +
        `&outFields=ahps_lid,magnitude,stage,stage_src,fim_version,model_version` +
        `&maxAllowableOffset=0.0001&outSR=4326&f=geojson`;
      const res = await fetchJsonWithTiming(url, { signal });
      return { lyr, url, res };
    }),
  );
  const totalMs = Math.round(performance.now() - t0);

  const polygons: CatFimPolygonFeature[] = [];
  const categoriesFound: string[] = [];

  for (const { lyr, res } of polyResults) {
    if (!res.ok || !res.json) continue;
    const features = asArray(res.json.features);
    for (const rawF of features) {
      const f = asObject(rawF);
      const geom = asObject(f?.geometry);
      const props = asObject(f?.properties);
      const gType = geom ? strVal(geom, 'type') : '';
      if ((gType !== 'Polygon' && gType !== 'MultiPolygon') || !geom?.coordinates) continue;

      const stageFt = props ? numVal(props, 'stage') : null;
      polygons.push({
        category: lyr.category,
        stageFt,
        ahpsLid: safeLid,
        fimVersion: (props ? strVal(props, 'fim_version') : '') || fimVersion || '',
        modelVersion: (props ? strVal(props, 'model_version') : '') || modelVersion || '',
        stageSource: (props ? strVal(props, 'stage_src') : '') || 'NWS-NRLDB',
        geometry: {
          type: gType,
          coordinates: geom.coordinates,
        },
      });
      if (!categoriesFound.includes(lyr.category)) {
        categoriesFound.push(lyr.category);
      }
    }
  }

  logEntries.push(
    makeLogEntry({
      serviceKey: 'catfim-polygons',
      serviceLabel: `NOAA CatFIM Polygons (${safeLid})`,
      provider: 'NOAA National Water Center',
      url: `${CATFIM_BASE}/3/query?where=UPPER(ahps_lid)%3D%27${encodeURIComponent(safeLid)}%27&maxAllowableOffset=0.0001&outSR=4326&f=geojson`,
      status: polygons.length > 0 ? 'ok' : 'empty',
      httpStatus: 200,
      durationMs: totalMs,
      recordCount: polygons.length,
      note:
        polygons.length > 0
          ? `${polygons.length} threshold extent polygons (${categoriesFound.join(', ')}) · ±5 mi of gage`
          : 'Site flagged mapped, but no threshold polygons returned.',
    }),
  );

  return {
    bundle: {
      ahpsLid: safeLid,
      mapped: mappedFlag,
      status: statusText,
      fimVersion,
      modelVersion,
      zeroDatumFt,
      verticalDatum,
      polygons,
    },
    logEntries,
  };
}

/**
 * Fetches live watershed boundary, USGS NWIS/OGC gauges, NOAA NWPS flood stages & RFC forecasts,
 * NOAA NWS active bulletins, hourly QPF, HUC-8 geometry, USGS NLDI upstream flowlines, and NOAA CatFIM.
 */
export async function loadLiveWatershedSnapshot(params: {
  location: LatLon;
  locationSourceLabel: string;
  runoffProfile: RunoffProfile;
  preferredGaugeId?: string | null;
  signal?: AbortSignal;
}): Promise<{ snapshot: WatershedSnapshot; queryLog: QueryProvenanceRecord[] }> {
  const { location, locationSourceLabel, runoffProfile, preferredGaugeId, signal } = params;
  const queryLog: QueryProvenanceRecord[] = [];

  const [wbdWatershed, gaugeBundle, alerts, precipBundle, antecedent, nldi] = await Promise.all([
    fetchWatershedBoundary(location.lat, location.lon, queryLog, signal),
    fetchNearbyGauges(location.lat, location.lon, queryLog, signal),
    fetchActiveNwsAlerts(location.lat, location.lon, queryLog, signal),
    fetchPrecipForecast(location.lat, location.lon, queryLog, signal),
    fetchAntecedentConditions(location.lat, location.lon, queryLog, signal),
    fetchNldiUpstreamForTarget({
      location,
      useGaugeOrigin: false,
      signal,
    }),
  ]);
  queryLog.push(...nldi.logEntries);

  // If WBD HUC-12 failed/timed out, promote the REAL USGS NLDI contributing drainage basin polygon
  // instead of ever drawing a synthetic orange circle!
  const nwmReach = nldi.comid
    ? await fetchNwmReachStreamflow(nldi.comid, queryLog, signal)
    : null;

  const watershed: WatershedBoundary =
    wbdWatershed.isEstimatedFallback && nldi.basin
      ? {
          huc12: `NHD-${nldi.basin.comid}`,
          name: nwmReach?.reachName
            ? `${nwmReach.reachName} Contributing Basin`
            : `NHDPlus Contributing Basin (${nldi.basin.comid})`,
          huc8: wbdWatershed.huc8,
          huc8Name: wbdWatershed.huc8Name,
          huc8Boundary: wbdWatershed.huc8Boundary,
          states: wbdWatershed.states,
          areaSqKm: nldi.basin.areaSqKm,
          areaAcres: nldi.basin.areaAcres,
          areaSqMi: nldi.basin.areaSqMi,
          rings: nldi.basin.rings,
          fullRings: nldi.basin.rings,
          rawVertexCount: nldi.basin.rings.reduce((acc, r) => acc + r.length, 0),
          centroid: nldi.basin.centroid,
          isEstimatedFallback: false,
        }
      : wbdWatershed;

  const liveSiteCodes = new Set(gaugeBundle.gauges.map((g) => g.siteCode));
  const inBasinInactiveSites = await fetchInBasinInactiveSites(
    watershed,
    location,
    liveSiteCodes,
    queryLog,
    signal,
  );

  const activeRings =
    watershed.fullRings && watershed.fullRings.length > 0 ? watershed.fullRings : watershed.rings;
  const taggedGauges = tagGaugesWithUpstream(
    gaugeBundle.gauges,
    null,
    nldi.upstreamMainstemIds,
    nldi.upstreamTributaryIds,
    nldi.downstreamIds,
    activeRings,
    watershed.isEstimatedFallback,
  );

  const selectedGauge =
    (preferredGaugeId
      ? taggedGauges.find((g) => g.siteCode === preferredGaugeId)
      : undefined) ??
    pickDefaultGauge(taggedGauges);

  // Fetch NOAA CatFIM, USGS StreamStats pour-point delineation, and GageStats 2.0 in parallel
  const [catfimResult, streamStatsRes, gageStatsRes] = await Promise.all([
    selectedGauge?.nwpsLid
      ? fetchCatFimForGauge(selectedGauge.nwpsLid, signal)
      : Promise.resolve(null),
    fetchStreamStatsDelineation(location, watershed.states, signal),
    selectedGauge?.siteCode
      ? fetchGageStatsForStation(selectedGauge.siteCode, signal)
      : Promise.resolve(null),
  ]);
  if (catfimResult) queryLog.push(...catfimResult.logEntries);
  queryLog.push(...streamStatsRes.logEntries);
  if (gageStatsRes) queryLog.push(gageStatsRes.logEntry);

  const nowMillis = Date.now();
  const tracedChannelKm =
    selectedGauge && selectedGauge.basinRelation !== 'out-of-basin'
      ? computeChannelDistanceKm(
          location,
          { lat: selectedGauge.lat, lon: selectedGauge.lon },
          nldi.flowlines,
        )
      : null;
  const calculation = calculateHydrology(
    watershed,
    selectedGauge,
    precipBundle.hourlyForecast,
    alerts,
    runoffProfile.curveNumber,
    nowMillis,
    {
      antecedent,
      nwmReach,
      nldiBasin: nldi.basin,
      streamStatsBasin: streamStatsRes.result.basin,
      useAmcAdjustment: true,
      channelDistanceKm: tracedChannelKm,
      channelDistanceSource: tracedChannelKm != null ? 'nldi-flowline' : 'haversine-1.25x',
    },
  );

  const upstreamSiteIds = Array.from(
    new Set([...nldi.upstreamMainstemIds, ...nldi.upstreamTributaryIds]),
  );

  const snapshot: WatershedSnapshot = {
    presetId: 'live-query',
    dataMode: 'live-federal',
    location,
    locationAccuracyMeters: null,
    locationSourceLabel,
    capturedAtIso: new Date(nowMillis).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    watershed,
    nwsOffice: precipBundle.office,
    nwsGridpoint: precipBundle.gridpoint,
    precipSourceLabel: precipBundle.sourceLabel,
    activeNwsAlerts: alerts,
    nearbyGauges: taggedGauges,
    selectedGaugeId: selectedGauge?.siteCode ?? null,
    precipForecast: precipBundle.hourlyForecast,
    searchBBox: gaugeBundle.searchBBox,
    calculation,
    upstreamFlowlines: nldi.flowlines.length > 0 ? nldi.flowlines : undefined,
    upstreamComid: nldi.comid,
    upstreamOriginLabel: nldi.originLabel,
    upstreamSiteIds: upstreamSiteIds.length > 0 ? upstreamSiteIds : undefined,
    downstreamSiteIds: nldi.downstreamIds.length > 0 ? nldi.downstreamIds : undefined,
    nldiBasin: nldi.basin,
    streamStats: streamStatsRes.result,
    gageStats: gageStatsRes?.summary ?? null,
    nwmReach,
    antecedent,
    inBasinInactiveSites: inBasinInactiveSites.length > 0 ? inBasinInactiveSites : undefined,
    catfim: catfimResult?.bundle ?? null,
    queryLog,
  };

  return { snapshot, queryLog };
}

/**
 * Re-runs deterministic hydrology modeling locally when the user switches
 * gauges, Curve Number profiles, or AMC adjustment—no additional federal API calls needed.
 */
export function recalculateWatershedSnapshot(
  snapshot: WatershedSnapshot,
  preferredGaugeId: string | null,
  runoffProfile: RunoffProfile,
  useAmcAdjustment: boolean = true,
): WatershedSnapshot {
  const selected =
    (preferredGaugeId
      ? snapshot.nearbyGauges.find((g) => g.siteCode === preferredGaugeId)
      : undefined) ??
    pickDefaultGauge(snapshot.nearbyGauges);

  const tracedChannelKm =
    selected && selected.basinRelation !== 'out-of-basin'
      ? computeChannelDistanceKm(
          snapshot.location,
          { lat: selected.lat, lon: selected.lon },
          snapshot.upstreamFlowlines,
        )
      : null;

  const calculation = calculateHydrology(
    snapshot.watershed,
    selected,
    snapshot.precipForecast,
    snapshot.activeNwsAlerts,
    runoffProfile.curveNumber,
    Date.now(),
    {
      antecedent: snapshot.antecedent ?? null,
      nwmReach: snapshot.nwmReach ?? null,
      nldiBasin: snapshot.nldiBasin ?? null,
      streamStatsBasin: snapshot.streamStats?.basin ?? null,
      useAmcAdjustment,
      channelDistanceKm: tracedChannelKm,
      channelDistanceSource: tracedChannelKm != null ? 'nldi-flowline' : 'haversine-1.25x',
    },
  );

  return {
    ...snapshot,
    selectedGaugeId: selected?.siteCode ?? null,
    calculation,
  };
}

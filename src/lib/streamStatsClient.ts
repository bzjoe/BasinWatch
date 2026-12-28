/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  GageStatItem,
  GageStatsSummary,
  LatLon,
  QueryProvenanceRecord,
  StreamStatsBasin,
  StreamStatsResult,
} from '../types/hydrology';

const SSDELINEATE_BASE = 'https://streamstats.usgs.gov/ss-delineate/v1/delineate/sshydro';
const STREAMSTATS_MAP_BASE = 'https://gis.streamstats.usgs.gov/arcgis/rest/services/stateServices';
const GAGESTATS_BASE = 'https://streamstats.usgs.gov/gagestatsservices/stations';

// Threshold below which a returned StreamStats polygon is treated as an unsnapped
// single-cell/micro-grid artifact (~130,000 m² ≈ 0.05 sq mi) rather than a real basin.
const MIN_VALID_BASIN_SQ_MI = 0.05;
const SQ_M_PER_SQ_MI = 2_589_988.11;
const SQ_M_PER_ACRE = 4_046.8564;

// Temporary maintenance states published in streamstats.usgs.gov/ss/appConfig.js
const MAINTENANCE_STATES = new Set(['KY', 'TX']);

const streamGridMetaCache = new Map<
  string,
  { mapUrl: string; layerId: number; minScale: number } | null
>();

let traceCounter = 0;

function makeTrace(
  params: Omit<QueryProvenanceRecord, 'id' | 'timestampIso'>,
): QueryProvenanceRecord {
  traceCounter += 1;
  return {
    ...params,
    id: `ss-${Date.now()}-${traceCounter}`,
    timestampIso: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
  };
}

function asObj(val: unknown): Record<string, unknown> | null {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null;
}

function asArr(val: unknown): unknown[] {
  return Array.isArray(val) ? val : [];
}

function numVal(obj: Record<string, unknown> | null, key: string): number | null {
  if (!obj) return null;
  const v = obj[key];
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function strVal(obj: Record<string, unknown> | null, key: string): string {
  if (!obj) return '';
  const v = obj[key];
  return typeof v === 'string' ? v.trim() : '';
}

function combineTimeoutSignal(parent: AbortSignal | undefined, timeoutMs: number): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
  const onParentAbort = () => controller.abort(parent?.reason);
  if (parent) {
    if (parent.aborted) {
      controller.abort(parent.reason);
    } else {
      parent.addEventListener('abort', onParentAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (parent) parent.removeEventListener('abort', onParentAbort);
    },
  };
}

function extractPolygonRings(geometry: Record<string, unknown> | null): LatLon[][] {
  if (!geometry) return [];
  const gType = strVal(geometry, 'type');
  const raw = geometry.coordinates;
  const toRing = (coords: unknown): LatLon[] => {
    const out: LatLon[] = [];
    for (const pair of asArr(coords)) {
      if (Array.isArray(pair) && pair.length >= 2) {
        const lon = Number(pair[0]);
        const lat = Number(pair[1]);
        if (Number.isFinite(lat) && Number.isFinite(lon)) {
          out.push({ lat, lon });
        }
      }
    }
    return out;
  };
  if (gType === 'Polygon') {
    return asArr(raw).map(toRing).filter((r) => r.length >= 4);
  }
  if (gType === 'MultiPolygon') {
    // Keep outer rings of all parts (ordered largest-first when possible)
    const all: LatLon[][] = [];
    for (const poly of asArr(raw)) {
      const rings = asArr(poly).map(toRing).filter((r) => r.length >= 4);
      if (rings.length > 0) all.push(rings[0]);
    }
    return all;
  }
  return [];
}

function computeCentroid(rings: LatLon[][]): LatLon {
  const ring = rings[0] ?? [];
  if (ring.length === 0) return { lat: 0, lon: 0 };
  let sumLat = 0;
  let sumLon = 0;
  for (const pt of ring) {
    sumLat += pt.lat;
    sumLon += pt.lon;
  }
  return { lat: sumLat / ring.length, lon: sumLon / ring.length };
}

function estimateAreaSqMeters(rings: LatLon[][]): number {
  const ring = rings[0] ?? [];
  if (ring.length < 4) return 0;
  const avgLatRad =
    (ring.reduce((acc, p) => acc + p.lat, 0) / ring.length) * (Math.PI / 180);
  const metersPerDegLat = 111_132.92;
  const metersPerDegLon = 111_319.49 * Math.cos(avgLatRad);
  let area2 = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const x1 = ring[i].lon * metersPerDegLon;
    const y1 = ring[i].lat * metersPerDegLat;
    const x2 = ring[i + 1].lon * metersPerDegLon;
    const y2 = ring[i + 1].lat * metersPerDegLat;
    area2 += x1 * y2 - x2 * y1;
  }
  return Math.abs(area2) * 0.5;
}

/**
 * Looks up the exact raster StreamGrid layer ID for a state MapServer
 * (e.g., WV = 158, OH = 113) so OpenLayers can render it dynamically.
 */
export async function resolveStreamGridMeta(
  stateCode: string,
  parentSignal?: AbortSignal,
): Promise<{
  meta: { mapUrl: string; layerId: number; minScale: number } | null;
  logEntry: QueryProvenanceRecord | null;
}> {
  const lower = stateCode.trim().toLowerCase();
  const upper = lower.toUpperCase();
  if (!/^[a-z]{2}$/.test(lower)) {
    return { meta: null, logEntry: null };
  }
  if (streamGridMetaCache.has(lower)) {
    return { meta: streamGridMetaCache.get(lower) ?? null, logEntry: null };
  }

  const mapUrl = `${STREAMSTATS_MAP_BASE}/${lower}/MapServer`;
  const metaUrl = `${mapUrl}?f=json`;
  const start = performance.now();
  const { signal, cleanup } = combineTimeoutSignal(parentSignal, 10_000);
  try {
    const res = await fetch(metaUrl, { signal, headers: { Accept: 'application/json' } });
    const durationMs = Math.round(performance.now() - start);
    if (!res.ok) {
      streamGridMetaCache.set(lower, null);
      return {
        meta: null,
        logEntry: makeTrace({
          serviceKey: 'ss-streamgrid',
          serviceLabel: `StreamStats StreamGrid (${upper})`,
          provider: 'USGS StreamStats GIS',
          url: metaUrl,
          status: res.status === 404 ? 'empty' : 'error',
          httpStatus: res.status,
          durationMs,
          recordCount: 0,
          note: `State MapServer unavailable (HTTP ${res.status}).`,
        }),
      };
    }
    const json = asObj(await res.json());
    const layers = asArr(json?.layers);
    let found: { mapUrl: string; layerId: number; minScale: number } | null = null;
    for (const item of layers) {
      const lyr = asObj(item);
      const name = strVal(lyr, 'name').toLowerCase();
      if (name === 'streamgrid' || name.includes('streamgrid')) {
        const id = numVal(lyr, 'id');
        if (id != null) {
          found = {
            mapUrl,
            layerId: id,
            minScale: numVal(lyr, 'minScale') ?? 36112,
          };
          break;
        }
      }
    }
    streamGridMetaCache.set(lower, found);
    return {
      meta: found,
      logEntry: makeTrace({
        serviceKey: 'ss-streamgrid',
        serviceLabel: `StreamStats StreamGrid (${upper})`,
        provider: 'USGS StreamStats GIS',
        url: metaUrl,
        status: found ? 'ok' : 'empty',
        httpStatus: res.status,
        durationMs,
        recordCount: found ? 1 : 0,
        note: found
          ? `Layer ${found.layerId} (StreamGrid raster, visible at ~z14+ / minScale ${found.minScale})`
          : 'No StreamGrid raster layer listed in state MapServer.',
      }),
    };
  } catch (err) {
    const durationMs = Math.round(performance.now() - start);
    if (parentSignal?.aborted) throw err;
    return {
      meta: null,
      logEntry: makeTrace({
        serviceKey: 'ss-streamgrid',
        serviceLabel: `StreamStats StreamGrid (${upper})`,
        provider: 'USGS StreamStats GIS',
        url: metaUrl,
        status: 'error',
        httpStatus: null,
        durationMs,
        recordCount: 0,
        note: 'Timed out or unreachable while checking StreamGrid MapServer.',
      }),
    };
  } finally {
    cleanup();
  }
}

function parseCandidateStates(statesStr: string): string[] {
  const tokens = (statesStr || '')
    .split(/[^a-zA-Z]+/)
    .map((s) => s.trim().toUpperCase())
    .filter((s) => /^[A-Z]{2}$/.test(s));
  return Array.from(new Set(tokens));
}

/**
 * Calls USGS StreamStats SSDelineate v1 (CORS *) across candidate states from HUC-12 `states`.
 * Rejects tiny unsnapped micro-polygons (< 0.05 sq mi) so NLDI/HUC-12 stay safely in control.
 */
export async function fetchStreamStatsDelineation(
  location: LatLon,
  statesStr: string,
  parentSignal?: AbortSignal,
): Promise<{ result: StreamStatsResult; logEntries: QueryProvenanceRecord[] }> {
  const logEntries: QueryProvenanceRecord[] = [];
  const candidates = parseCandidateStates(statesStr);

  if (candidates.length === 0) {
    return {
      result: {
        status: 'unavailable-state',
        stateCode: null,
        triedStates: [],
        areaSqMiRaw: null,
        areaSqMRaw: null,
        message: 'State abbreviation unavailable from watershed metadata.',
        basin: null,
        streamGridMapUrl: null,
        streamGridLayerId: null,
        streamGridMinScale: null,
      },
      logEntries,
    };
  }

  let bestUnsnapped: {
    stateCode: string;
    areaSqM: number;
    areaSqMi: number;
  } | null = null;
  let lastErrorNote = '';
  const triedStates: string[] = [];

  for (const state of candidates) {
    triedStates.push(state);
    const url = `${SSDELINEATE_BASE}/${state}?lat=${location.lat.toFixed(6)}&lon=${location.lon.toFixed(6)}`;
    const start = performance.now();
    const { signal, cleanup } = combineTimeoutSignal(parentSignal, 20_000);

    try {
      const res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
      const durationMs = Math.round(performance.now() - start);
      if (!res.ok) {
        const maintenanceTag = MAINTENANCE_STATES.has(state) ? ' (state listed in USGS maintenance)' : '';
        lastErrorNote = `HTTP ${res.status} for ${state}${maintenanceTag}`;
        logEntries.push(
          makeTrace({
            serviceKey: 'ss-delineate',
            serviceLabel: `StreamStats SSDelineate (${state})`,
            provider: 'USGS StreamStats v4.41',
            url,
            status: res.status === 404 ? 'empty' : 'error',
            httpStatus: res.status,
            durationMs,
            recordCount: 0,
            note:
              res.status === 404
                ? `Point outside ${state} processing unit${maintenanceTag}.`
                : `SSDelineate failed (${lastErrorNote}).`,
          }),
        );
        continue;
      }

      const json = asObj(await res.json());
      const fcGroups = asArr(asObj(asObj(json?.bcrequest)?.wsresp)?.featurecollection);
      let wsFeature: Record<string, unknown> | null = null;
      for (const group of fcGroups) {
        for (const item of asArr(group)) {
          const obj = asObj(item);
          if (strVal(obj, 'name').toLowerCase() === 'globalwatershed') {
            wsFeature = asObj(asArr(asObj(obj?.feature)?.features)[0]);
            break;
          }
        }
        if (wsFeature) break;
      }

      const rings = extractPolygonRings(asObj(wsFeature?.geometry));
      const props = asObj(wsFeature?.properties);
      const shapeAreaM = numVal(props, 'Shape_Area') ?? estimateAreaSqMeters(rings);
      const shapeLenM = numVal(props, 'Shape_Leng');
      const areaSqMi = shapeAreaM / SQ_M_PER_SQ_MI;

      if (rings.length === 0 || shapeAreaM <= 0) {
        logEntries.push(
          makeTrace({
            serviceKey: 'ss-delineate',
            serviceLabel: `StreamStats SSDelineate (${state})`,
            provider: 'USGS StreamStats v4.41',
            url,
            status: 'empty',
            httpStatus: res.status,
            durationMs,
            recordCount: 0,
            note: `No watershed polygon returned for ${state}.`,
          }),
        );
        continue;
      }

      if (areaSqMi < MIN_VALID_BASIN_SQ_MI) {
        if (!bestUnsnapped || shapeAreaM > bestUnsnapped.areaSqM) {
          bestUnsnapped = { stateCode: state, areaSqM: shapeAreaM, areaSqMi };
        }
        logEntries.push(
          makeTrace({
            serviceKey: 'ss-delineate',
            serviceLabel: `StreamStats SSDelineate (${state})`,
            provider: 'USGS StreamStats v4.41',
            url,
            status: 'fallback',
            httpStatus: res.status,
            durationMs,
            recordCount: 1,
            note: `Off stream grid: ${Math.round(shapeAreaM).toLocaleString()} m² (${areaSqMi.toFixed(4)} sq mi < 0.05 sq mi threshold) — snap pin to StreamGrid.`,
          }),
        );
        continue;
      }

      const basin: StreamStatsBasin = {
        stateCode: state,
        areaSqKm: shapeAreaM / 1_000_000,
        areaAcres: Math.round(shapeAreaM / SQ_M_PER_ACRE),
        areaSqMi,
        shapeLengthM: shapeLenM,
        rings,
        centroid: computeCentroid(rings),
        rawVertexCount: rings.reduce((acc, r) => acc + r.length, 0),
      };

      logEntries.push(
        makeTrace({
          serviceKey: 'ss-delineate',
          serviceLabel: `StreamStats SSDelineate (${state})`,
          provider: 'USGS StreamStats v4.41',
          url,
          status: 'ok',
          httpStatus: res.status,
          durationMs,
          recordCount: 1,
          note: `Valid pour-point basin: ${areaSqMi.toFixed(2)} sq mi (${basin.rawVertexCount} vertices).`,
        }),
      );

      const grid = await resolveStreamGridMeta(state, parentSignal);
      if (grid.logEntry) logEntries.push(grid.logEntry);

      return {
        result: {
          status: 'ok',
          stateCode: state,
          triedStates,
          areaSqMiRaw: areaSqMi,
          areaSqMRaw: shapeAreaM,
          message: `StreamStats pour-point basin delineated (${areaSqMi.toFixed(2)} sq mi, ${state}).`,
          basin,
          streamGridMapUrl: grid.meta?.mapUrl ?? null,
          streamGridLayerId: grid.meta?.layerId ?? null,
          streamGridMinScale: grid.meta?.minScale ?? null,
        },
        logEntries,
      };
    } catch (err) {
      const durationMs = Math.round(performance.now() - start);
      if (parentSignal?.aborted) throw err;
      lastErrorNote = `Timeout/network error for ${state}`;
      logEntries.push(
        makeTrace({
          serviceKey: 'ss-delineate',
          serviceLabel: `StreamStats SSDelineate (${state})`,
          provider: 'USGS StreamStats v4.41',
          url,
          status: 'error',
          httpStatus: null,
          durationMs,
          recordCount: 0,
          note: `${lastErrorNote} — keeping NLDI/HUC-12 baseline.`,
        }),
      );
    } finally {
      cleanup();
    }
  }

  // Always resolve StreamGrid raster metadata for the primary available state so the
  // user can click "Snap to StreamGrid →" even when their initial pin was off-grid!
  const gridState = bestUnsnapped?.stateCode ?? candidates[0];
  let gridMeta: { mapUrl: string; layerId: number; minScale: number } | null = null;
  for (const st of Array.from(new Set([gridState, ...candidates]))) {
    const grid = await resolveStreamGridMeta(st, parentSignal);
    if (grid.logEntry) logEntries.push(grid.logEntry);
    if (grid.meta) {
      gridMeta = grid.meta;
      break;
    }
  }

  if (bestUnsnapped) {
    return {
      result: {
        status: 'unsnapped',
        stateCode: bestUnsnapped.stateCode,
        triedStates,
        areaSqMiRaw: bestUnsnapped.areaSqMi,
        areaSqMRaw: bestUnsnapped.areaSqM,
        message: `Pin is off the StreamStats stream grid (${Math.round(bestUnsnapped.areaSqM).toLocaleString()} m² returned). Snap to a blue StreamGrid cell to refine drainage area.`,
        basin: null,
        streamGridMapUrl: gridMeta?.mapUrl ?? null,
        streamGridLayerId: gridMeta?.layerId ?? null,
        streamGridMinScale: gridMeta?.minScale ?? null,
      },
      logEntries,
    };
  }

  return {
    result: {
      status: candidates.some((c) => MAINTENANCE_STATES.has(c)) ? 'unavailable-state' : 'error',
      stateCode: candidates[0] ?? null,
      triedStates,
      areaSqMiRaw: null,
      areaSqMRaw: null,
      message: lastErrorNote || 'StreamStats delineation unavailable for this location.',
      basin: null,
      streamGridMapUrl: gridMeta?.mapUrl ?? null,
      streamGridLayerId: gridMeta?.layerId ?? null,
      streamGridMinScale: gridMeta?.minScale ?? null,
    },
    logEntries,
  };
}

/**
 * Fetches official USGS GageStats 2.0 historical streamflow statistics and
 * contributing drainage area (CONTDA) for a USGS streamgage site code.
 */
export async function fetchGageStatsForStation(
  siteCode: string,
  parentSignal?: AbortSignal,
): Promise<{ summary: GageStatsSummary | null; logEntry: QueryProvenanceRecord }> {
  const cleanCode = siteCode.trim();
  const url = `${GAGESTATS_BASE}/${encodeURIComponent(cleanCode)}`;
  const start = performance.now();
  const { signal, cleanup } = combineTimeoutSignal(parentSignal, 12_000);
  try {
    const res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
    const durationMs = Math.round(performance.now() - start);
    if (!res.ok) {
      return {
        summary: null,
        logEntry: makeTrace({
          serviceKey: 'ss-gagestats',
          serviceLabel: `USGS GageStats (${cleanCode})`,
          provider: 'USGS StreamStats GageStats v2.0',
          url,
          status: res.status === 404 ? 'empty' : 'error',
          httpStatus: res.status,
          durationMs,
          recordCount: 0,
          note:
            res.status === 404
              ? `Station ${cleanCode} has no published GageStats record.`
              : `GageStats request failed (HTTP ${res.status}).`,
        }),
      };
    }

    const json = asObj(await res.json());
    const stationName = strVal(json, 'name') || cleanCode;
    const isRegulated = typeof json?.isRegulated === 'boolean' ? json.isRegulated : null;

    let contdaSqMi: number | null = null;
    for (const rawChar of asArr(json?.characteristics)) {
      const c = asObj(rawChar);
      const vt = asObj(c?.variableType);
      const code = strVal(vt, 'code').toUpperCase();
      if (code === 'CONTDA' || code === 'DRNAREA') {
        const val = numVal(c, 'value');
        if (val != null) {
          contdaSqMi = val;
          if (code === 'CONTDA') break;
        }
      }
    }

    const parsedStats: GageStatItem[] = [];
    for (const rawStat of asArr(json?.statistics)) {
      const s = asObj(rawStat);
      const value = numVal(s, 'value');
      if (value == null) continue;
      const gt = asObj(s?.statisticGroupType);
      const rt = asObj(s?.regressionType);
      const ut = asObj(s?.unitType);
      const cit = asObj(s?.citation);
      parsedStats.push({
        groupCode: strVal(gt, 'code') || 'STAT',
        groupName: strVal(gt, 'name') || 'Streamflow Statistic',
        code: strVal(rt, 'code') || 'VAL',
        name: strVal(rt, 'name') || strVal(rt, 'code') || 'Statistic',
        value,
        unit: strVal(ut, 'abbreviation') || strVal(ut, 'name') || '',
        yearsOfRecord: numVal(s, 'yearsofRecord') ?? numVal(s, 'yearsOfRecord'),
        comments: strVal(s, 'comments') || null,
        citationTitle: strVal(cit, 'title') || null,
        citationUrl: strVal(cit, 'citationURL') || null,
        isPreferred: Boolean(s?.isPreferred),
      });
    }

    // Prioritize preferred flood-frequency (PFS) and flow-duration (FDS) stats first
    const groupPriority: Record<string, number> = {
      PFS: 1,
      FDS: 2,
      BFI: 3,
      LFS: 4,
    };
    const sorted = parsedStats.sort((a, b) => {
      if (a.isPreferred !== b.isPreferred) return a.isPreferred ? -1 : 1;
      const pa = groupPriority[a.groupCode] ?? 9;
      const pb = groupPriority[b.groupCode] ?? 9;
      if (pa !== pb) return pa - pb;
      return b.value - a.value;
    });

    const summary: GageStatsSummary = {
      siteCode: cleanCode,
      stationName,
      isRegulated,
      contdaSqMi,
      totalStatsCount: sorted.length,
      stats: sorted,
      sourceUrl: url,
    };

    return {
      summary,
      logEntry: makeTrace({
        serviceKey: 'ss-gagestats',
        serviceLabel: `USGS GageStats (${cleanCode})`,
        provider: 'USGS StreamStats GageStats v2.0',
        url,
        status: sorted.length > 0 || contdaSqMi != null ? 'ok' : 'empty',
        httpStatus: res.status,
        durationMs,
        recordCount: sorted.length,
        note: `${sorted.length} published statistic(s)${contdaSqMi != null ? ` · CONTDA ${contdaSqMi.toLocaleString()} sq mi` : ''}${isRegulated === true ? ' · regulated' : ''}.`,
      }),
    };
  } catch (err) {
    const durationMs = Math.round(performance.now() - start);
    if (parentSignal?.aborted) throw err;
    return {
      summary: null,
      logEntry: makeTrace({
        serviceKey: 'ss-gagestats',
        serviceLabel: `USGS GageStats (${cleanCode})`,
        provider: 'USGS StreamStats GageStats v2.0',
        url,
        status: 'error',
        httpStatus: null,
        durationMs,
        recordCount: 0,
        note: 'Timed out or unreachable while fetching GageStats.',
      }),
    };
  } finally {
    cleanup();
  }
}

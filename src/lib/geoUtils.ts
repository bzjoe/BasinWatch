/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import GeoJSON from 'ol/format/GeoJSON';
import { Polygon } from 'ol/geom';
import { getArea } from 'ol/sphere';
import {
  CatFimBundle,
  CatFimCategory,
  LatLon,
  RiverGauge,
  SearchBBox,
  UpstreamFlowlineFeature,
  WatershedSnapshot,
} from '../types/hydrology';
import { buildExportMetadata } from './naming';

/**
 * Computes spherical geodesic area in square kilometers for EPSG:4326 polygon rings.
 */
export function computeRingsAreaSqKm(rings: LatLon[][]): number {
  let totalSqM = 0;
  for (const ring of rings) {
    if (ring.length < 3) continue;
    const coords = ring
      .filter((p) => Number.isFinite(p.lon) && Number.isFinite(p.lat))
      .map((p) => [p.lon, p.lat]);
    if (coords.length < 3) continue;
    const first = coords[0];
    const last = coords[coords.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      coords.push([first[0], first[1]]);
    }
    try {
      const poly = new Polygon([coords]);
      totalSqM += Math.abs(getArea(poly, { projection: 'EPSG:4326' }));
    } catch {
      // Ignore malformed ring
    }
  }
  return totalSqM / 1_000_000;
}

function haversineDistKm(a: LatLon, b: LatLon): number {
  const R = 6371.0;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const sinDLat = Math.sin(dLat / 2);
  const sinDLon = Math.sin(dLon / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLon * sinDLon;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}

/**
 * Computes actual river-channel distance (km) along traced NLDI/NHDPlus flowline
 * segments between two points. Returns null if either point is too far (>2.5 km)
 * from the traced network or disconnected.
 */
export function computeChannelDistanceKm(
  target: LatLon,
  gauge: LatLon,
  flowlines?: UpstreamFlowlineFeature[],
  maxSnapKm: number = 1.0,
): number | null {
  if (!flowlines || flowlines.length === 0) return null;
  const directKm = haversineDistKm(target, gauge);

  const nodeCoords = new Map<string, LatLon>();
  const adj = new Map<string, Array<{ to: string; w: number }>>();

  const addEdge = (a: LatLon, b: LatLon) => {
    const ka = `${a.lat.toFixed(5)},${a.lon.toFixed(5)}`;
    const kb = `${b.lat.toFixed(5)},${b.lon.toFixed(5)}`;
    if (ka === kb) return;
    if (!nodeCoords.has(ka)) nodeCoords.set(ka, a);
    if (!nodeCoords.has(kb)) nodeCoords.set(kb, b);
    const w = haversineDistKm(a, b);
    if (!adj.has(ka)) adj.set(ka, []);
    if (!adj.has(kb)) adj.set(kb, []);
    adj.get(ka)!.push({ to: kb, w });
    adj.get(kb)!.push({ to: ka, w });
  };

  for (const seg of flowlines) {
    for (let i = 1; i < seg.coords.length; i++) {
      addEdge(seg.coords[i - 1], seg.coords[i]);
    }
  }
  if (nodeCoords.size < 2) return null;

  let startKey: string | null = null;
  let startSnap = Infinity;
  let endKey: string | null = null;
  let endSnap = Infinity;

  for (const [k, pt] of nodeCoords.entries()) {
    const dt = haversineDistKm(target, pt);
    if (dt < startSnap) {
      startSnap = dt;
      startKey = k;
    }
    const dg = haversineDistKm(gauge, pt);
    if (dg < endSnap) {
      endSnap = dg;
      endKey = k;
    }
  }

  if (!startKey || !endKey || startSnap > maxSnapKm || endSnap > maxSnapKm) {
    return null;
  }
  if (startKey === endKey) return 0;

  // Lightweight Dijkstra over flowline vertices
  const dist = new Map<string, number>();
  const visited = new Set<string>();
  const queue: Array<{ key: string; d: number }> = [{ key: startKey, d: 0 }];
  dist.set(startKey, 0);

  while (queue.length > 0) {
    let bestIdx = 0;
    for (let i = 1; i < queue.length; i++) {
      if (queue[i].d < queue[bestIdx].d) bestIdx = i;
    }
    const cur = queue.splice(bestIdx, 1)[0];
    if (visited.has(cur.key)) continue;
    visited.add(cur.key);
    if (cur.key === endKey) {
      if (directKm > 0.5 && cur.d < directKm * 0.98) return null;
      return Number(cur.d.toFixed(3));
    }

    const neighbors = adj.get(cur.key);
    if (!neighbors) continue;
    for (const e of neighbors) {
      if (visited.has(e.to)) continue;
      const nd = cur.d + e.w;
      const prev = dist.get(e.to);
      if (prev == null || nd < prev) {
        dist.set(e.to, nd);
        queue.push({ key: e.to, d: nd });
      }
    }
  }

  return null;
}

/**
 * Deterministic point-in-polygon test in EPSG:4326 against HUC-12 rings.
 * Returns true if (lat, lon) lies inside any outer ring polygon.
 */
export function isPointInRings(lat: number, lon: number, rings: LatLon[][]): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || rings.length === 0) return false;
  for (const ring of rings) {
    if (ring.length < 3) continue;
    const coords = ring
      .filter((p) => Number.isFinite(p.lon) && Number.isFinite(p.lat))
      .map((p) => [p.lon, p.lat]);
    if (coords.length < 3) continue;
    const first = coords[0];
    const last = coords[coords.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      coords.push([first[0], first[1]]);
    }
    try {
      const poly = new Polygon([coords]);
      if (poly.intersectsCoordinate([lon, lat])) return true;
    } catch {
      // Skip malformed ring
    }
  }
  return false;
}

/**
 * Computes tight geographic bounding box [minLon, minLat, maxLon, maxLat] for polygon rings.
 */
export function computeRingsBBox(
  rings: LatLon[][],
  padDeg: number = 0.005,
): { minLon: number; minLat: number; maxLon: number; maxLat: number } | null {
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  let count = 0;
  for (const ring of rings) {
    for (const p of ring) {
      if (!Number.isFinite(p.lon) || !Number.isFinite(p.lat)) continue;
      if (p.lon < minLon) minLon = p.lon;
      if (p.lon > maxLon) maxLon = p.lon;
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      count += 1;
    }
  }
  if (count === 0) return null;
  return {
    minLon: Math.max(-179.9, minLon - padDeg),
    minLat: Math.max(-89.0, minLat - padDeg),
    maxLon: Math.min(179.9, maxLon + padDeg),
    maxLat: Math.min(89.0, maxLat + padDeg),
  };
}

export function buildSearchBBox(lat: number, lon: number, deltaDeg: number = 0.45): SearchBBox {
  return {
    minLat: Math.max(-89.0, Math.min(89.0, lat - deltaDeg)),
    maxLat: Math.max(-89.0, Math.min(89.0, lat + deltaDeg)),
    minLon: Math.max(-179.9, Math.min(179.9, lon - deltaDeg)),
    maxLon: Math.max(-179.9, Math.min(179.9, lon + deltaDeg)),
    deltaDeg,
    expanded: deltaDeg > 0.5,
  };
}

export function buildFallbackCatchmentRing(lat: number, lon: number): LatLon[] {
  const radiusDegLat = 0.032; // ~3.5 km radius (~38.5 sq km)
  const radiusDegLon = radiusDegLat / Math.max(0.25, Math.cos((lat * Math.PI) / 180));
  const ring: LatLon[] = [];
  for (let i = 0; i < 12; i++) {
    const angle = (2.0 * Math.PI * i) / 12.0;
    ring.push({
      lat: lat + radiusDegLat * Math.sin(angle),
      lon: lon + radiusDegLon * Math.cos(angle),
    });
  }
  return ring;
}

/**
 * Computes Android-compatible SHA-256 hex digest over the canonical pipe-delimited payload.
 */
export function buildAuditPayloadString(
  snapshot: WatershedSnapshot,
  selectedGauge: RiverGauge | null,
): string {
  const stageStr =
    selectedGauge?.currentStageFt != null ? selectedGauge.currentStageFt.toFixed(2) : 'NA';
  return [
    snapshot.capturedAtIso,
    snapshot.location.lat.toFixed(6),
    snapshot.location.lon.toFixed(6),
    snapshot.watershed.huc12,
    selectedGauge?.siteCode ?? 'UNGAUGED',
    stageStr,
    snapshot.calculation.totalForecastPrecip24hIn.toFixed(2),
    snapshot.calculation.projectedPeakStageFt.toFixed(2),
    String(snapshot.calculation.curveNumber),
    snapshot.calculation.projectedRiskLevel,
  ].join('|');
}

export async function sha256Hex(input: string): Promise<string> {
  const encoded = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

export function buildVerificationCode(
  capturedAtIso: string,
  huc8: string,
  shaHex: string,
): string {
  const datePart = capturedAtIso.slice(0, 10).replace(/-/g, '') || '00000000';
  const hucPart = (huc8 || 'UNASSIGN').slice(0, 8);
  const hashPart = (shaHex || '000000').slice(0, 6);
  return `BW-${datePart}-${hucPart}-${hashPart}`;
}

function closePolygonRings(rings: LatLon[][]): number[][][] {
  return rings.map((ring) => {
    const closed = ring.map((p) => [p.lon, p.lat]);
    const first = closed[0];
    const last = closed[closed.length - 1];
    if (first && last && (first[0] !== last[0] || first[1] !== last[1])) {
      closed.push([first[0], first[1]]);
    }
    return closed;
  });
}

export function buildHuc12GeoJson(
  snapshot: WatershedSnapshot,
  useFullResolution: boolean = false,
) {
  const activeRings =
    useFullResolution && snapshot.watershed.fullRings && snapshot.watershed.fullRings.length > 0
      ? snapshot.watershed.fullRings
      : snapshot.watershed.rings;

  return {
    type: 'FeatureCollection',
    metadata: {
      ...buildExportMetadata('EPSG:4326'),
      data_mode: snapshot.dataMode,
      geometry_mode: useFullResolution ? 'full_raw' : 'simplified_160',
      huc12: snapshot.watershed.huc12,
    },
    features:
      activeRings.length > 0
        ? [
            {
              type: 'Feature',
              properties: {
                layer: 'huc12_watershed',
                huc12: snapshot.watershed.huc12,
                name: snapshot.watershed.name,
                huc8: snapshot.watershed.huc8,
                huc8_name: snapshot.watershed.huc8Name,
                states: snapshot.watershed.states,
                areasqkm: snapshot.watershed.areaSqKm,
                areaacres: snapshot.watershed.areaAcres,
                area_sq_mi: Number(snapshot.watershed.areaSqMi.toFixed(2)),
                is_estimated_fallback: snapshot.watershed.isEstimatedFallback,
                geometry_mode: useFullResolution ? 'full_raw' : 'simplified_160',
                vertex_count: activeRings.reduce((acc, r) => acc + r.length, 0),
                raw_vertex_count: snapshot.watershed.rawVertexCount,
              },
              geometry: {
                type: 'Polygon',
                coordinates: closePolygonRings(activeRings),
              },
            },
          ]
        : [],
  };
}

export function buildHuc8GeoJson(snapshot: WatershedSnapshot) {
  const b = snapshot.watershed.huc8Boundary;
  return {
    type: 'FeatureCollection',
    metadata: {
      ...buildExportMetadata('EPSG:4326'),
      data_mode: snapshot.dataMode,
      huc8: snapshot.watershed.huc8,
    },
    features:
      b && b.rings.length > 0
        ? [
            {
              type: 'Feature',
              properties: {
                layer: 'huc8_subbasin',
                huc8: b.huc8,
                name: b.name,
                areasqkm: b.areaSqKm ?? null,
                areaacres: b.areaAcres ?? null,
              },
              geometry: {
                type: 'Polygon',
                coordinates: closePolygonRings(b.rings),
              },
            },
          ]
        : [],
  };
}

export function buildFlowlinesGeoJson(snapshot: WatershedSnapshot) {
  const segments = snapshot.upstreamFlowlines ?? [];
  return {
    type: 'FeatureCollection',
    metadata: {
      ...buildExportMetadata('EPSG:4326'),
      source: 'USGS NLDI (NHDPlus) UM/flowlines (80 km)',
      origin_label: snapshot.upstreamOriginLabel ?? null,
      origin_comid: snapshot.upstreamComid ?? null,
    },
    features: segments.map((seg) => ({
      type: 'Feature',
      properties: {
        layer: 'nldi_upstream_flowline',
        nhdplus_comid: seg.comid,
        network_type: seg.networkType ?? 'mainstem',
        origin_label: snapshot.upstreamOriginLabel ?? null,
      },
      geometry: {
        type: 'LineString',
        coordinates: seg.coords.map((p) => [p.lon, p.lat]),
      },
    })),
  };
}

export function buildCatFimGeoJson(snapshot: WatershedSnapshot) {
  const catfim = snapshot.catfim;
  return {
    type: 'FeatureCollection',
    metadata: {
      ...buildExportMetadata('EPSG:4326'),
      source: 'NOAA/NWS National Water Center — Static Stage-Based CatFIM (HAND)',
      ahps_lid: catfim?.ahpsLid ?? null,
      mapped: catfim?.mapped ?? false,
      status: catfim?.status ?? null,
      fim_version: catfim?.fimVersion ?? null,
      model_version: catfim?.modelVersion ?? null,
      zero_datum_ft: catfim?.zeroDatumFt ?? null,
      vertical_datum: catfim?.verticalDatum ?? null,
      coverage_note: 'Official CatFIM extent covers ±5 miles upstream and downstream of mapped AHPS gauge.',
    },
    features: (catfim?.polygons ?? []).map((p) => ({
      type: 'Feature',
      properties: {
        layer: 'noaa_catfim_inundation',
        ahps_lid: p.ahpsLid,
        category: p.category,
        stage_ft: p.stageFt,
        stage_source: p.stageSource,
        fim_version: p.fimVersion,
        model_version: p.modelVersion,
      },
      geometry: p.geometry,
    })),
  };
}

export interface CatFimPinAnalysis {
  tiersContainingPin: Array<{ category: CatFimCategory; stageFt: number | null }>;
  lowestPinTier: { category: CatFimCategory; stageFt: number | null } | null;
  peakReachedTier: { category: CatFimCategory; stageFt: number | null } | null;
  obsReachedTier: { category: CatFimCategory; stageFt: number | null } | null;
  pinFloodedByPeak: boolean;
  pinFloodedNow: boolean;
}

const CATFIM_SEVERITY_ORDER: CatFimCategory[] = [
  'action',
  'minor',
  'moderate',
  'major',
  'record',
];

/**
 * Deterministic client-side point-in-polygon check testing whether the user's
 * pinned EPSG:4326 location falls inside any static NOAA CatFIM threshold polygon,
 * and comparing against live observed stage and forecast peak stage.
 */
export function analyzeCatFimAtPoint(
  catfim: CatFimBundle | null | undefined,
  location: LatLon | null,
  observedStageFt: number | null,
  peakStageFt: number | null,
): CatFimPinAnalysis | null {
  if (!catfim || !catfim.mapped || catfim.polygons.length === 0) return null;

  const sortedPolys = [...catfim.polygons].sort(
    (a, b) =>
      CATFIM_SEVERITY_ORDER.indexOf(a.category) -
      CATFIM_SEVERITY_ORDER.indexOf(b.category),
  );

  const geoFormat = new GeoJSON();
  const tiersContainingPin: Array<{ category: CatFimCategory; stageFt: number | null }> = [];
  let peakReachedTier: { category: CatFimCategory; stageFt: number | null } | null = null;
  let obsReachedTier: { category: CatFimCategory; stageFt: number | null } | null = null;

  for (const p of sortedPolys) {
    if (p.stageFt != null) {
      if (peakStageFt != null && peakStageFt >= p.stageFt) {
        peakReachedTier = { category: p.category, stageFt: p.stageFt };
      }
      if (observedStageFt != null && observedStageFt >= p.stageFt) {
        obsReachedTier = { category: p.category, stageFt: p.stageFt };
      }
    }

    if (location) {
      try {
        const feat = geoFormat.readFeature(
          { type: 'Feature', properties: {}, geometry: p.geometry },
          { dataProjection: 'EPSG:4326', featureProjection: 'EPSG:4326' },
        );
        const single = Array.isArray(feat) ? feat[0] : feat;
        const geom = single?.getGeometry();
        if (geom && geom.intersectsCoordinate([location.lon, location.lat])) {
          tiersContainingPin.push({ category: p.category, stageFt: p.stageFt });
        }
      } catch {
        // Ignore malformed geometry
      }
    }
  }

  const lowestPinTier = tiersContainingPin[0] ?? null;
  const pinFloodedByPeak = Boolean(
    lowestPinTier &&
      lowestPinTier.stageFt != null &&
      peakStageFt != null &&
      peakStageFt >= lowestPinTier.stageFt,
  );
  const pinFloodedNow = Boolean(
    lowestPinTier &&
      lowestPinTier.stageFt != null &&
      observedStageFt != null &&
      observedStageFt >= lowestPinTier.stageFt,
  );

  return {
    tiersContainingPin,
    lowestPinTier,
    peakReachedTier,
    obsReachedTier,
    pinFloodedByPeak,
    pinFloodedNow,
  };
}

export function buildPortalGeoJson(
  snapshot: WatershedSnapshot,
  selectedGauge: RiverGauge | null,
  useFullResolution: boolean = false,
) {
  const features: Array<Record<string, unknown>> = [];

  // 0. HUC-8 sub-basin polygon (if fetched)
  const huc8 = snapshot.watershed.huc8Boundary;
  if (huc8 && huc8.rings.length > 0) {
    features.push({
      type: 'Feature',
      properties: {
        layer: 'huc8_subbasin',
        huc8: huc8.huc8,
        name: huc8.name,
        areasqkm: huc8.areaSqKm ?? null,
        areaacres: huc8.areaAcres ?? null,
      },
      geometry: {
        type: 'Polygon',
        coordinates: closePolygonRings(huc8.rings),
      },
    });
  }

  // 1. HUC-12 boundary polygon
  const activeRings =
    useFullResolution && snapshot.watershed.fullRings && snapshot.watershed.fullRings.length > 0
      ? snapshot.watershed.fullRings
      : snapshot.watershed.rings;
  if (activeRings.length > 0) {
    features.push({
      type: 'Feature',
      properties: {
        layer: 'huc12_watershed',
        huc12: snapshot.watershed.huc12,
        name: snapshot.watershed.name,
        huc8: snapshot.watershed.huc8,
        huc8_name: snapshot.watershed.huc8Name,
        states: snapshot.watershed.states,
        areasqkm: snapshot.watershed.areaSqKm,
        areaacres: snapshot.watershed.areaAcres,
        area_sq_mi: Number(snapshot.watershed.areaSqMi.toFixed(2)),
        is_estimated_fallback: snapshot.watershed.isEstimatedFallback,
        geometry_mode: useFullResolution ? 'full_raw' : 'simplified_160',
        curve_number: snapshot.calculation.curveNumber,
        projected_risk: snapshot.calculation.projectedRiskLevel,
      },
      geometry: {
        type: 'Polygon',
        coordinates: closePolygonRings(activeRings),
      },
    });
  }

  // 1a. True USGS NLDI NHDPlus upstream contributing basin polygon
  if (snapshot.nldiBasin && snapshot.nldiBasin.rings.length > 0) {
    features.push({
      type: 'Feature',
      properties: {
        layer: 'nldi_contributing_basin',
        nhdplus_comid: snapshot.nldiBasin.comid,
        areasqkm: Number(snapshot.nldiBasin.areaSqKm.toFixed(3)),
        areaacres: snapshot.nldiBasin.areaAcres,
        area_sq_mi: Number(snapshot.nldiBasin.areaSqMi.toFixed(2)),
      },
      geometry: {
        type: 'Polygon',
        coordinates: closePolygonRings(snapshot.nldiBasin.rings),
      },
    });
  }

  // 1b. NLDI upstream flowlines
  if (snapshot.upstreamFlowlines) {
    for (const seg of snapshot.upstreamFlowlines) {
      features.push({
        type: 'Feature',
        properties: {
          layer: 'nldi_upstream_flowline',
          nhdplus_comid: seg.comid,
          origin_label: snapshot.upstreamOriginLabel ?? null,
        },
        geometry: {
          type: 'LineString',
          coordinates: seg.coords.map((p) => [p.lon, p.lat]),
        },
      });
    }
  }

  // 2. Search Bounding Box
  const b = snapshot.searchBBox;
  features.push({
    type: 'Feature',
    properties: {
      layer: 'search_bbox',
      delta_deg: b.deltaDeg,
      expanded: b.expanded,
    },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [b.minLon, b.minLat],
          [b.maxLon, b.minLat],
          [b.maxLon, b.maxLat],
          [b.minLon, b.maxLat],
          [b.minLon, b.minLat],
        ],
      ],
    },
  });

  // 3. Monitored target point
  features.push({
    type: 'Feature',
    properties: {
      layer: 'monitored_target',
      source: snapshot.locationSourceLabel,
      data_mode: snapshot.dataMode,
      lat: snapshot.location.lat,
      lon: snapshot.location.lon,
    },
    geometry: {
      type: 'Point',
      coordinates: [snapshot.location.lon, snapshot.location.lat],
    },
  });

  // 4. Spatial routing vector
  if (selectedGauge) {
    features.push({
      type: 'Feature',
      properties: {
        layer: 'spatial_routing_vector',
        target_site_code: selectedGauge.siteCode,
        distance_km: Number(selectedGauge.distanceKm.toFixed(3)),
        distance_attenuation: Number(
          snapshot.calculation.intermediates.distanceAttenuation.toFixed(4),
        ),
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [snapshot.location.lon, snapshot.location.lat],
          [selectedGauge.lon, selectedGauge.lat],
        ],
      },
    });
  }

  // 5. Gauge stations
  for (const g of snapshot.nearbyGauges) {
    features.push({
      type: 'Feature',
      properties: {
        layer: 'usgs_gauge',
        site_code: g.siteCode,
        nwps_lid: g.nwpsLid ?? null,
        name: g.name,
        selected: g.siteCode === selectedGauge?.siteCode,
        is_in_basin: Boolean(g.isInBasin),
        basin_relation: g.basinRelation ?? null,
        is_upstream: Boolean(g.isUpstream),
        upstream_relation: g.upstreamRelation ?? null,
        is_downstream_same_stream: Boolean(g.isDownstreamSameStream),
        distance_km: Number(g.distanceKm.toFixed(3)),
        current_stage_ft: g.currentStageFt,
        current_flow_cfs: g.currentFlowCfs,
        rate_of_rise_ft_per_hr: Number(g.rateOfRiseFtPerHr.toFixed(3)),
        rfc_abbreviation: g.rfcAbbreviation ?? null,
        forecast_issued_iso: g.forecastIssuedIso ?? null,
        has_official_forecast: Boolean(g.officialForecast && g.officialForecast.length > 0),
        risk_level: g.currentRisk,
        threshold_source: g.thresholds.source,
        action_ft: g.thresholds.actionFt,
        minor_ft: g.thresholds.minorFt,
        moderate_ft: g.thresholds.moderateFt,
        major_ft: g.thresholds.majorFt,
      },
      geometry: {
        type: 'Point',
        coordinates: [g.lon, g.lat],
      },
    });
  }

  return {
    type: 'FeatureCollection',
    metadata: {
      ...buildExportMetadata('EPSG:4326'),
      data_mode: snapshot.dataMode,
      geometry_mode: useFullResolution ? 'full_raw' : 'simplified_160',
      huc12: snapshot.watershed.huc12,
      huc8: snapshot.watershed.huc8,
      selected_gauge: selectedGauge?.siteCode ?? null,
      upstream_origin_label: snapshot.upstreamOriginLabel ?? null,
      upstream_flowline_segments: snapshot.upstreamFlowlines?.length ?? 0,
      forecast_source: snapshot.calculation.forecastSource,
      forecast_source_label: snapshot.calculation.forecastSourceLabel,
      official_rfc_peak_stage_ft: snapshot.calculation.officialPeakStageFt,
      official_rfc_peak_time_iso: snapshot.calculation.officialPeakTimeIso,
      official_rfc_issued_iso: selectedGauge?.forecastIssuedIso ?? null,
      tr55_peak_stage_ft: Number(snapshot.calculation.tr55PeakStageFt.toFixed(3)),
      effective_curve_number: snapshot.calculation.effectiveCurveNumber ?? snapshot.calculation.curveNumber,
      amc_class: snapshot.calculation.amcClass ?? null,
      nwm_reach_id: snapshot.nwmReach?.reachId ?? null,
      nwm_current_flow_cfs: snapshot.calculation.nwmCurrentFlowCfs ?? null,
      nwm_peak_flow_cfs: snapshot.calculation.nwmPeakFlowCfs ?? null,
      nwm_peak_time_iso: snapshot.calculation.nwmPeakTimeIso ?? null,
    },
    features,
  };
}

function csvCell(val: string | number | null | undefined): string {
  if (val == null) return '';
  const s = String(val);
  return s.includes(',') || s.includes('"') || s.includes('\n')
    ? `"${s.replace(/"/g, '""')}"`
    : s;
}

export function buildGaugesCsv(snapshot: WatershedSnapshot): string {
  const header = [
    'site_code',
    'nwps_lid',
    'rfc_abbreviation',
    'name',
    'lat',
    'lon',
    'distance_km',
    'is_in_basin',
    'basin_relation',
    'is_upstream',
    'upstream_relation',
    'is_downstream_same_stream',
    'current_stage_ft',
    'current_flow_cfs',
    'rate_of_rise_ft_per_hr',
    'official_peak_stage_ft',
    'forecast_issued_iso',
    'risk_level',
    'action_ft',
    'minor_ft',
    'moderate_ft',
    'major_ft',
    'threshold_source',
  ].join(',');

  const rows = snapshot.nearbyGauges.map((g) => {
    let peak: number | null = null;
    if (g.officialForecast) {
      for (const pt of g.officialForecast) {
        if (pt.stageFt != null && (peak == null || pt.stageFt > peak)) peak = pt.stageFt;
      }
    }
    return [
      csvCell(g.siteCode),
      csvCell(g.nwpsLid ?? ''),
      csvCell(g.rfcAbbreviation ?? ''),
      csvCell(g.name),
      csvCell(g.lat.toFixed(6)),
      csvCell(g.lon.toFixed(6)),
      csvCell(g.distanceKm.toFixed(3)),
      csvCell(g.isInBasin ? 'true' : 'false'),
      csvCell(g.basinRelation ?? ''),
      csvCell(g.isUpstream ? 'true' : 'false'),
      csvCell(g.upstreamRelation ?? ''),
      csvCell(g.isDownstreamSameStream ? 'true' : 'false'),
      csvCell(g.currentStageFt != null ? g.currentStageFt.toFixed(2) : ''),
      csvCell(g.currentFlowCfs != null ? Math.round(g.currentFlowCfs) : ''),
      csvCell(g.rateOfRiseFtPerHr.toFixed(3)),
      csvCell(peak != null ? peak.toFixed(2) : ''),
      csvCell(g.forecastIssuedIso ?? ''),
      csvCell(g.currentRisk),
      csvCell(g.thresholds.actionFt ?? ''),
      csvCell(g.thresholds.minorFt ?? ''),
      csvCell(g.thresholds.moderateFt ?? ''),
      csvCell(g.thresholds.majorFt ?? ''),
      csvCell(g.thresholds.source),
    ].join(',');
  });

  return [header, ...rows].join('\n');
}

export function buildHydrographCsv(snapshot: WatershedSnapshot): string {
  const header = [
    'timestamp_utc',
    'label',
    'observed_stage_ft',
    'official_rfc_stage_ft',
    'predicted_tr55_stage_ft',
    'precip_in',
    'runoff_cfs',
  ].join(',');

  const rows = snapshot.calculation.timeline.map((pt) =>
    [
      new Date(pt.epochMillis).toISOString(),
      pt.label,
      pt.observedStageFt != null ? pt.observedStageFt.toFixed(3) : '',
      pt.officialStageFt != null ? pt.officialStageFt.toFixed(3) : '',
      pt.predictedStageFt != null ? pt.predictedStageFt.toFixed(3) : '',
      pt.precipInches.toFixed(4),
      pt.runoffCfs.toFixed(2),
    ].join(','),
  );
  return [header, ...rows].join('\n');
}

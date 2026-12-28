/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { Database, SqlJsStatic, SqlValue } from 'sql.js';
import { APP_PHASE, APP_VERSION } from '../config/release';
import {
  CatFimDisplayFilter,
  LatLon,
  LayerState,
  OverlayLayerId,
  RiverGauge,
  WatershedSnapshot,
} from '../types/hydrology';
import { computeDualDriverScreening } from './dualDriver';
import { buildDownloadFilename } from './naming';

export interface PortalViewStateExport {
  darkMode: boolean;
  fullResolutionHuc12: boolean;
  catfimFilter: CatFimDisplayFilter;
  upstreamOnly: boolean;
  showOutOfBasinVector: boolean;
  useAmcAdjustment: boolean;
  showNearbyGaugeChart: boolean;
  showLocalReachOnGauged: boolean;
  profileId: string;
  minAlertTier: string;
  layers: Record<OverlayLayerId, LayerState>;
}

export interface GpkgBuildResult {
  bytes: Uint8Array;
  filename: string;
  tableCount: number;
  activeCount: number;
  notUsedCount: number;
}

interface BBox4 {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

interface InventoryEntry {
  tableName: string;
  tableType: 'features' | 'attributes';
  geometryType: string | null;
  rowCount: number;
  status: 'ACTIVE' | 'NOT_USED';
  reason: string;
  sourceService: string;
  bbox: BBox4 | null;
}

const WGS84_WKT =
  'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563,AUTHORITY["EPSG","7030"]],AUTHORITY["EPSG","6326"]],PRIMEM["Greenwich",0,AUTHORITY["EPSG","8901"]],UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],AUTHORITY["EPSG","4326"]]';

const SRS_ID_WGS84 = 4326;
const GPKG_APP_ID = 0x47504b47; // "GPKG"
const GPKG_USER_VERSION = 10300; // GeoPackage 1.3.0

// ---------------------------------------------------------------------------
// GeoPackage Standard Binary (GPB) Geometry Encoders (Little-Endian + XY Env)
// ---------------------------------------------------------------------------

function makeGpbBuffer(wkbPayload: Uint8Array, bbox: BBox4): Uint8Array {
  // Header: 2 magic ('GP') + 1 version (0) + 1 flags (0x03 = LE + XY envelope)
  //         + 4 srs_id + 32 envelope (minX, maxX, minY, maxY Float64 LE) = 40 bytes
  const out = new Uint8Array(40 + wkbPayload.byteLength);
  const view = new DataView(out.buffer);
  out[0] = 0x47; // 'G'
  out[1] = 0x50; // 'P'
  out[2] = 0x00; // version 0
  out[3] = 0x03; // bit 0=1 (LE), bits 1..3=001 (XY envelope), bit 4=0 (standard), bit 5=0 (non-empty)
  view.setInt32(4, SRS_ID_WGS84, true);
  view.setFloat64(8, bbox.minX, true);
  view.setFloat64(16, bbox.maxX, true);
  view.setFloat64(24, bbox.minY, true);
  view.setFloat64(32, bbox.maxY, true);
  out.set(wkbPayload, 40);
  return out;
}

function expandBBox(bbox: BBox4 | null, x: number, y: number): BBox4 {
  if (!bbox) return { minX: x, maxX: x, minY: y, maxY: y };
  return {
    minX: Math.min(bbox.minX, x),
    maxX: Math.max(bbox.maxX, x),
    minY: Math.min(bbox.minY, y),
    maxY: Math.max(bbox.maxY, y),
  };
}

function mergeBBox(a: BBox4 | null, b: BBox4 | null): BBox4 | null {
  if (!a) return b;
  if (!b) return a;
  return {
    minX: Math.min(a.minX, b.minX),
    maxX: Math.max(a.maxX, b.maxX),
    minY: Math.min(a.minY, b.minY),
    maxY: Math.max(a.maxY, b.maxY),
  };
}

function encodePointGpb(lon: number, lat: number): { blob: Uint8Array; bbox: BBox4 } {
  const wkb = new Uint8Array(21);
  const view = new DataView(wkb.buffer);
  view.setUint8(0, 1); // little-endian
  view.setUint32(1, 1, true); // WKB Point
  view.setFloat64(5, lon, true);
  view.setFloat64(13, lat, true);
  const bbox: BBox4 = { minX: lon, maxX: lon, minY: lat, maxY: lat };
  return { blob: makeGpbBuffer(wkb, bbox), bbox };
}

function encodeLineStringGpb(coords: Array<[number, number]>): { blob: Uint8Array; bbox: BBox4 } | null {
  if (coords.length < 2) return null;
  const wkb = new Uint8Array(9 + coords.length * 16);
  const view = new DataView(wkb.buffer);
  view.setUint8(0, 1); // little-endian
  view.setUint32(1, 2, true); // WKB LineString
  view.setUint32(5, coords.length, true);
  let bbox: BBox4 | null = null;
  let offset = 9;
  for (const [x, y] of coords) {
    view.setFloat64(offset, x, true);
    view.setFloat64(offset + 8, y, true);
    offset += 16;
    bbox = expandBBox(bbox, x, y);
  }
  return bbox ? { blob: makeGpbBuffer(wkb, bbox), bbox } : null;
}

function closeRing(ring: Array<[number, number]>): Array<[number, number]> {
  if (ring.length === 0) return ring;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) return ring;
  return [...ring, [first[0], first[1]]];
}

function normalizeRings(rings: Array<Array<[number, number]>>): Array<Array<[number, number]>> {
  const valid: Array<Array<[number, number]>> = [];
  for (const raw of rings) {
    const filtered = raw.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
    const closed = closeRing(filtered);
    if (closed.length >= 4) valid.push(closed);
  }
  return valid;
}

function writePolygonWkb(rings: Array<Array<[number, number]>>): { wkb: Uint8Array; bbox: BBox4 } | null {
  const norm = normalizeRings(rings);
  if (norm.length === 0) return null;
  let totalPts = 0;
  for (const r of norm) totalPts += r.length;
  const wkb = new Uint8Array(9 + norm.length * 4 + totalPts * 16);
  const view = new DataView(wkb.buffer);
  view.setUint8(0, 1); // little-endian
  view.setUint32(1, 3, true); // WKB Polygon
  view.setUint32(5, norm.length, true);
  let offset = 9;
  let bbox: BBox4 | null = null;
  for (const ring of norm) {
    view.setUint32(offset, ring.length, true);
    offset += 4;
    for (const [x, y] of ring) {
      view.setFloat64(offset, x, true);
      view.setFloat64(offset + 8, y, true);
      offset += 16;
      bbox = expandBBox(bbox, x, y);
    }
  }
  return bbox ? { wkb, bbox } : null;
}

function encodePolygonGpb(rings: Array<Array<[number, number]>>): { blob: Uint8Array; bbox: BBox4 } | null {
  const poly = writePolygonWkb(rings);
  if (!poly) return null;
  return { blob: makeGpbBuffer(poly.wkb, poly.bbox), bbox: poly.bbox };
}

function encodeMultiPolygonGpb(
  polygons: Array<Array<Array<[number, number]>>>,
): { blob: Uint8Array; bbox: BBox4 } | null {
  const parts: Array<{ wkb: Uint8Array; bbox: BBox4 }> = [];
  for (const rings of polygons) {
    const encoded = writePolygonWkb(rings);
    if (encoded) parts.push(encoded);
  }
  if (parts.length === 0) return null;
  let totalSize = 9;
  for (const p of parts) totalSize += p.wkb.byteLength;
  const wkb = new Uint8Array(totalSize);
  const view = new DataView(wkb.buffer);
  view.setUint8(0, 1); // little-endian
  view.setUint32(1, 6, true); // WKB MultiPolygon
  view.setUint32(5, parts.length, true);
  let offset = 9;
  let bbox: BBox4 | null = null;
  for (const p of parts) {
    wkb.set(p.wkb, offset);
    offset += p.wkb.byteLength;
    bbox = mergeBBox(bbox, p.bbox);
  }
  return bbox ? { blob: makeGpbBuffer(wkb, bbox), bbox } : null;
}

function latLonRingsToPairs(rings: LatLon[][]): Array<Array<[number, number]>> {
  return rings.map((ring) => ring.map((pt) => [pt.lon, pt.lat] as [number, number]));
}

function parseGeoJsonToMultiPolygonRings(
  geomType: 'Polygon' | 'MultiPolygon',
  rawCoords: unknown,
): Array<Array<Array<[number, number]>>> {
  if (!Array.isArray(rawCoords)) return [];
  const toRing = (r: unknown): Array<[number, number]> => {
    if (!Array.isArray(r)) return [];
    const pts: Array<[number, number]> = [];
    for (const c of r) {
      if (Array.isArray(c) && c.length >= 2) {
        const x = Number(c[0]);
        const y = Number(c[1]);
        if (Number.isFinite(x) && Number.isFinite(y)) pts.push([x, y]);
      }
    }
    return pts;
  };
  if (geomType === 'Polygon') {
    return [rawCoords.map(toRing)];
  }
  return rawCoords.map((poly) => (Array.isArray(poly) ? poly.map(toRing) : []));
}

function fmt6(val: number | null | undefined): string | null {
  return val != null && Number.isFinite(val) ? val.toFixed(6) : null;
}

function boolInt(val: boolean | null | undefined): number {
  return val ? 1 : 0;
}

function runInsertMany(db: Database, sql: string, rows: SqlValue[][]): void {
  if (rows.length === 0) return;
  const stmt = db.prepare(sql);
  try {
    for (const row of rows) {
      stmt.run(row);
    }
  } finally {
    stmt.free();
  }
}

// ---------------------------------------------------------------------------
// Core GeoPackage Schema & Data Builder
// ---------------------------------------------------------------------------

function initOgcTables(db: Database): void {
  db.exec(`PRAGMA application_id = ${GPKG_APP_ID};`);
  db.exec(`PRAGMA user_version = ${GPKG_USER_VERSION};`);

  db.exec(`
    CREATE TABLE gpkg_spatial_ref_sys (
      srs_name TEXT NOT NULL,
      srs_id INTEGER NOT NULL PRIMARY KEY,
      organization TEXT NOT NULL,
      organization_coordsys_id INTEGER NOT NULL,
      definition TEXT NOT NULL,
      description TEXT
    );

    CREATE TABLE gpkg_contents (
      table_name TEXT NOT NULL PRIMARY KEY,
      data_type TEXT NOT NULL,
      identifier TEXT UNIQUE,
      description TEXT DEFAULT '',
      last_change DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      min_x DOUBLE,
      min_y DOUBLE,
      max_x DOUBLE,
      max_y DOUBLE,
      srs_id INTEGER,
      CONSTRAINT fk_gc_r_srs_id FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys(srs_id)
    );

    CREATE TABLE gpkg_geometry_columns (
      table_name TEXT NOT NULL,
      column_name TEXT NOT NULL,
      geometry_type_name TEXT NOT NULL,
      srs_id INTEGER NOT NULL,
      z TINYINT NOT NULL,
      m TINYINT NOT NULL,
      CONSTRAINT pk_geom_cols PRIMARY KEY (table_name, column_name),
      CONSTRAINT fk_gc_tn FOREIGN KEY (table_name) REFERENCES gpkg_contents(table_name),
      CONSTRAINT fk_gc_srs FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys(srs_id)
    );
  `);

  runInsertMany(
    db,
    `INSERT INTO gpkg_spatial_ref_sys (srs_name, srs_id, organization, organization_coordsys_id, definition, description) VALUES (?, ?, ?, ?, ?, ?)`,
    [
      [
        'Undefined cartesian SRS',
        -1,
        'NONE',
        -1,
        'undefined',
        'undefined cartesian coordinate reference system',
      ],
      [
        'Undefined geographic SRS',
        0,
        'NONE',
        0,
        'undefined',
        'undefined geographic coordinate reference system',
      ],
      [
        'WGS 84 geodetic',
        4326,
        'EPSG',
        4326,
        WGS84_WKT,
        'longitude/latitude coordinates in decimal degrees on the WGS 84 spheroid',
      ],
    ],
  );
}

function registerContent(
  db: Database,
  entry: InventoryEntry,
  exportedAtIso: string,
  baseDescription: string,
): void {
  const statusPrefix =
    entry.status === 'ACTIVE'
      ? `[ACTIVE · ${entry.rowCount} row${entry.rowCount === 1 ? '' : 's'}]`
      : `[NOT_USED · 0 rows — ${entry.reason}]`;
  const desc = `${statusPrefix} ${baseDescription}`;

  db.run(
    `INSERT INTO gpkg_contents (table_name, data_type, identifier, description, last_change, min_x, min_y, max_x, max_y, srs_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      entry.tableName,
      entry.tableType,
      entry.tableName,
      desc,
      exportedAtIso,
      entry.bbox ? entry.bbox.minX : null,
      entry.bbox ? entry.bbox.minY : null,
      entry.bbox ? entry.bbox.maxX : null,
      entry.bbox ? entry.bbox.maxY : null,
      entry.tableType === 'features' ? SRS_ID_WGS84 : null,
    ],
  );

  if (entry.tableType === 'features' && entry.geometryType) {
    db.run(
      `INSERT INTO gpkg_geometry_columns (table_name, column_name, geometry_type_name, srs_id, z, m)
       VALUES (?, 'geom', ?, ?, 0, 0)`,
      [entry.tableName, entry.geometryType, SRS_ID_WGS84],
    );
  }
}

export function buildPortalGpkgBytes(
  snapshot: WatershedSnapshot,
  selectedGauge: RiverGauge | null,
  viewState: PortalViewStateExport,
  SQL: SqlJsStatic,
  now: Date = new Date(),
): GpkgBuildResult {
  const db = new SQL.Database();
  const exportedAtIso = now.toISOString();
  const filename = buildDownloadFilename('portal-bundle', snapshot.watershed.huc12, 'gpkg', now);
  const inventory: InventoryEntry[] = [];
  const calc = snapshot.calculation;
  const dual = computeDualDriverScreening(snapshot, selectedGauge);

  try {
    initOgcTables(db);

    db.exec('BEGIN TRANSACTION;');

    // -----------------------------------------------------------------------
    // SPATIAL LAYER 1: monitored_target (POINT)
    // -----------------------------------------------------------------------
    db.exec(`
      CREATE TABLE monitored_target (
        fid INTEGER PRIMARY KEY AUTOINCREMENT,
        geom BLOB,
        lat REAL,
        lon REAL,
        lat_text_6dp TEXT,
        lon_text_6dp TEXT,
        source_label TEXT,
        data_mode TEXT,
        location_accuracy_m REAL,
        elevation_m REAL,
        captured_at_utc TEXT
      );
    `);
    {
      const pt = encodePointGpb(snapshot.location.lon, snapshot.location.lat);
      runInsertMany(
        db,
        `INSERT INTO monitored_target (geom, lat, lon, lat_text_6dp, lon_text_6dp, source_label, data_mode, location_accuracy_m, elevation_m, captured_at_utc)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          [
            pt.blob,
            snapshot.location.lat,
            snapshot.location.lon,
            fmt6(snapshot.location.lat),
            fmt6(snapshot.location.lon),
            snapshot.locationSourceLabel,
            snapshot.dataMode,
            snapshot.locationAccuracyMeters,
            snapshot.antecedent?.elevationM ?? null,
            snapshot.capturedAtIso,
          ],
        ],
      );
      const entry: InventoryEntry = {
        tableName: 'monitored_target',
        tableType: 'features',
        geometryType: 'POINT',
        rowCount: 1,
        status: 'ACTIVE',
        reason: 'User-entered or map-selected target coordinate.',
        sourceService: 'BasinWatch Target Pin (EPSG:4326)',
        bbox: pt.bbox,
      };
      registerContent(db, entry, exportedAtIso, 'Monitored target coordinate pin (6-decimal EPSG:4326).');
      inventory.push(entry);
    }

    // -----------------------------------------------------------------------
    // SPATIAL LAYER 2: huc12_watershed (POLYGON)
    // -----------------------------------------------------------------------
    db.exec(`
      CREATE TABLE huc12_watershed (
        fid INTEGER PRIMARY KEY AUTOINCREMENT,
        geom BLOB,
        huc12 TEXT,
        name TEXT,
        huc8 TEXT,
        huc8_name TEXT,
        states TEXT,
        areasqkm REAL,
        areaacres REAL,
        area_sq_mi REAL,
        centroid_lat_6dp TEXT,
        centroid_lon_6dp TEXT,
        raw_vertex_count INTEGER,
        geometry_mode TEXT,
        is_estimated_fallback INTEGER,
        curve_number INTEGER,
        effective_curve_number INTEGER,
        projected_risk TEXT
      );
    `);
    {
      const activeRings =
        viewState.fullResolutionHuc12 &&
        snapshot.watershed.fullRings &&
        snapshot.watershed.fullRings.length > 0
          ? snapshot.watershed.fullRings
          : snapshot.watershed.rings;
      const poly = activeRings.length > 0 ? encodePolygonGpb(latLonRingsToPairs(activeRings)) : null;
      if (poly) {
        runInsertMany(
          db,
          `INSERT INTO huc12_watershed (geom, huc12, name, huc8, huc8_name, states, areasqkm, areaacres, area_sq_mi, centroid_lat_6dp, centroid_lon_6dp, raw_vertex_count, geometry_mode, is_estimated_fallback, curve_number, effective_curve_number, projected_risk)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            [
              poly.blob,
              snapshot.watershed.huc12,
              snapshot.watershed.name,
              snapshot.watershed.huc8,
              snapshot.watershed.huc8Name,
              snapshot.watershed.states,
              snapshot.watershed.areaSqKm,
              snapshot.watershed.areaAcres,
              Number(snapshot.watershed.areaSqMi.toFixed(3)),
              fmt6(snapshot.watershed.centroid.lat),
              fmt6(snapshot.watershed.centroid.lon),
              snapshot.watershed.rawVertexCount,
              viewState.fullResolutionHuc12 ? 'full_raw' : 'simplified_160',
              boolInt(snapshot.watershed.isEstimatedFallback),
              calc.curveNumber,
              calc.effectiveCurveNumber ?? calc.curveNumber,
              calc.projectedRiskLevel,
            ],
          ],
        );
      }
      const entry: InventoryEntry = {
        tableName: 'huc12_watershed',
        tableType: 'features',
        geometryType: 'POLYGON',
        rowCount: poly ? 1 : 0,
        status: poly ? 'ACTIVE' : 'NOT_USED',
        reason: poly
          ? snapshot.watershed.isEstimatedFallback
            ? 'Fallback watershed polygon (official WBD geometry unavailable).'
            : 'Official HUC-12 watershed polygon loaded.'
          : 'No HUC-12 polygon geometry available.',
        sourceService: 'USGS National Map WBD Layer 6',
        bbox: poly?.bbox ?? null,
      };
      registerContent(db, entry, exportedAtIso, 'Active HUC-12 watershed boundary polygon.');
      inventory.push(entry);
    }

    // -----------------------------------------------------------------------
    // SPATIAL LAYER 3: huc8_subbasin (POLYGON)
    // -----------------------------------------------------------------------
    db.exec(`
      CREATE TABLE huc8_subbasin (
        fid INTEGER PRIMARY KEY AUTOINCREMENT,
        geom BLOB,
        huc8 TEXT,
        name TEXT,
        areasqkm REAL,
        areaacres REAL
      );
    `);
    {
      const huc8 = snapshot.watershed.huc8Boundary;
      const poly =
        huc8 && huc8.rings.length > 0 ? encodePolygonGpb(latLonRingsToPairs(huc8.rings)) : null;
      if (poly && huc8) {
        runInsertMany(
          db,
          `INSERT INTO huc8_subbasin (geom, huc8, name, areasqkm, areaacres) VALUES (?, ?, ?, ?, ?)`,
          [[poly.blob, huc8.huc8, huc8.name, huc8.areaSqKm ?? null, huc8.areaAcres ?? null]],
        );
      }
      const entry: InventoryEntry = {
        tableName: 'huc8_subbasin',
        tableType: 'features',
        geometryType: 'POLYGON',
        rowCount: poly ? 1 : 0,
        status: poly ? 'ACTIVE' : 'NOT_USED',
        reason: poly
          ? 'Parent HUC-8 sub-basin boundary loaded.'
          : 'HUC-8 boundary polygon was not returned or unavailable for this run.',
        sourceService: 'USGS National Map WBD Layer 4',
        bbox: poly?.bbox ?? null,
      };
      registerContent(db, entry, exportedAtIso, 'Parent HUC-8 sub-basin outline polygon.');
      inventory.push(entry);
    }

    // -----------------------------------------------------------------------
    // SPATIAL LAYER 4: nldi_contributing_basin (POLYGON)
    // -----------------------------------------------------------------------
    db.exec(`
      CREATE TABLE nldi_contributing_basin (
        fid INTEGER PRIMARY KEY AUTOINCREMENT,
        geom BLOB,
        nhdplus_comid TEXT,
        areasqkm REAL,
        areaacres REAL,
        area_sq_mi REAL,
        centroid_lat_6dp TEXT,
        centroid_lon_6dp TEXT
      );
    `);
    {
      const nldi = snapshot.nldiBasin;
      const poly =
        nldi && nldi.rings.length > 0 ? encodePolygonGpb(latLonRingsToPairs(nldi.rings)) : null;
      if (poly && nldi) {
        runInsertMany(
          db,
          `INSERT INTO nldi_contributing_basin (geom, nhdplus_comid, areasqkm, areaacres, area_sq_mi, centroid_lat_6dp, centroid_lon_6dp)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            [
              poly.blob,
              nldi.comid,
              Number(nldi.areaSqKm.toFixed(3)),
              nldi.areaAcres,
              Number(nldi.areaSqMi.toFixed(3)),
              fmt6(nldi.centroid.lat),
              fmt6(nldi.centroid.lon),
            ],
          ],
        );
      }
      const entry: InventoryEntry = {
        tableName: 'nldi_contributing_basin',
        tableType: 'features',
        geometryType: 'POLYGON',
        rowCount: poly ? 1 : 0,
        status: poly ? 'ACTIVE' : 'NOT_USED',
        reason: poly
          ? 'True USGS NLDI upstream catchment polygon loaded.'
          : 'No USGS NLDI upstream contributing basin polygon returned for this point.',
        sourceService: 'USGS NLDI /basin (NHDPlusV2)',
        bbox: poly?.bbox ?? null,
      };
      registerContent(
        db,
        entry,
        exportedAtIso,
        'True USGS NLDI NHDPlus upstream contributing basin polygon.',
      );
      inventory.push(entry);
    }

    // -----------------------------------------------------------------------
    // SPATIAL LAYER 4b: streamstats_basin (POLYGON)
    // -----------------------------------------------------------------------
    db.exec(`
      CREATE TABLE streamstats_basin (
        fid INTEGER PRIMARY KEY AUTOINCREMENT,
        geom BLOB,
        state_code TEXT,
        status TEXT,
        areasqkm REAL,
        areaacres REAL,
        area_sq_mi REAL,
        shape_length_m REAL,
        centroid_lat_6dp TEXT,
        centroid_lon_6dp TEXT,
        raw_vertex_count INTEGER
      );
    `);
    {
      const ss = snapshot.streamStats;
      const ssBasin = ss?.basin ?? null;
      const poly =
        ssBasin && ssBasin.rings.length > 0
          ? encodePolygonGpb(latLonRingsToPairs(ssBasin.rings))
          : null;
      if (poly && ssBasin) {
        runInsertMany(
          db,
          `INSERT INTO streamstats_basin (geom, state_code, status, areasqkm, areaacres, area_sq_mi, shape_length_m, centroid_lat_6dp, centroid_lon_6dp, raw_vertex_count)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            [
              poly.blob,
              ssBasin.stateCode,
              ss?.status ?? 'ok',
              Number(ssBasin.areaSqKm.toFixed(3)),
              ssBasin.areaAcres,
              Number(ssBasin.areaSqMi.toFixed(3)),
              ssBasin.shapeLengthM,
              fmt6(ssBasin.centroid.lat),
              fmt6(ssBasin.centroid.lon),
              ssBasin.rawVertexCount,
            ],
          ],
        );
      }
      const entry: InventoryEntry = {
        tableName: 'streamstats_basin',
        tableType: 'features',
        geometryType: 'POLYGON',
        rowCount: poly ? 1 : 0,
        status: poly ? 'ACTIVE' : 'NOT_USED',
        reason: poly
          ? `USGS StreamStats pour-point basin delineated (${ssBasin?.areaSqMi.toFixed(2)} sq mi, ${ssBasin?.stateCode}).`
          : ss?.status === 'unsnapped'
            ? `Off StreamStats stream grid (${Math.round(ss.areaSqMRaw ?? 0).toLocaleString()} m² returned); snap pin to StreamGrid.`
            : ss?.message || 'No valid StreamStats pour-point basin delineated for this location.',
        sourceService: 'USGS StreamStats SSDelineate v1 / v4.41',
        bbox: poly?.bbox ?? null,
      };
      registerContent(
        db,
        entry,
        exportedAtIso,
        'USGS StreamStats high-resolution pour-point watershed polygon (EPSG:4326).',
      );
      inventory.push(entry);
    }

    // -----------------------------------------------------------------------
    // SPATIAL LAYER 5: nldi_upstream_flowlines (LINESTRING)
    // -----------------------------------------------------------------------
    db.exec(`
      CREATE TABLE nldi_upstream_flowlines (
        fid INTEGER PRIMARY KEY AUTOINCREMENT,
        geom BLOB,
        nhdplus_comid TEXT,
        network_type TEXT,
        origin_label TEXT,
        vertex_count INTEGER
      );
    `);
    {
      const rows: SqlValue[][] = [];
      let bbox: BBox4 | null = null;
      for (const seg of snapshot.upstreamFlowlines ?? []) {
        const line = encodeLineStringGpb(seg.coords.map((p) => [p.lon, p.lat]));
        if (!line) continue;
        bbox = mergeBBox(bbox, line.bbox);
        rows.push([
          line.blob,
          seg.comid,
          seg.networkType ?? 'mainstem',
          snapshot.upstreamOriginLabel ?? null,
          seg.coords.length,
        ]);
      }
      runInsertMany(
        db,
        `INSERT INTO nldi_upstream_flowlines (geom, nhdplus_comid, network_type, origin_label, vertex_count)
         VALUES (?, ?, ?, ?, ?)`,
        rows,
      );
      const entry: InventoryEntry = {
        tableName: 'nldi_upstream_flowlines',
        tableType: 'features',
        geometryType: 'LINESTRING',
        rowCount: rows.length,
        status: rows.length > 0 ? 'ACTIVE' : 'NOT_USED',
        reason:
          rows.length > 0
            ? `${rows.length} upstream NHDPlus flowline segment(s) loaded.`
            : 'No NLDI upstream flowline segments available for this point.',
        sourceService: 'USGS NLDI Upstream Navigation (UM/UT)',
        bbox,
      };
      registerContent(db, entry, exportedAtIso, 'Upstream NHDPlus mainstem and tributary flowlines.');
      inventory.push(entry);
    }

    // -----------------------------------------------------------------------
    // SPATIAL LAYER 6: search_bbox (POLYGON)
    // -----------------------------------------------------------------------
    db.exec(`
      CREATE TABLE search_bbox (
        fid INTEGER PRIMARY KEY AUTOINCREMENT,
        geom BLOB,
        min_lon_6dp TEXT,
        min_lat_6dp TEXT,
        max_lon_6dp TEXT,
        max_lat_6dp TEXT,
        delta_deg REAL,
        expanded INTEGER
      );
    `);
    {
      const b = snapshot.searchBBox;
      const poly = encodePolygonGpb([
        [
          [b.minLon, b.minLat],
          [b.maxLon, b.minLat],
          [b.maxLon, b.maxLat],
          [b.minLon, b.maxLat],
          [b.minLon, b.minLat],
        ],
      ]);
      if (poly) {
        runInsertMany(
          db,
          `INSERT INTO search_bbox (geom, min_lon_6dp, min_lat_6dp, max_lon_6dp, max_lat_6dp, delta_deg, expanded)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            [
              poly.blob,
              fmt6(b.minLon),
              fmt6(b.minLat),
              fmt6(b.maxLon),
              fmt6(b.maxLat),
              b.deltaDeg,
              boolInt(b.expanded),
            ],
          ],
        );
      }
      const entry: InventoryEntry = {
        tableName: 'search_bbox',
        tableType: 'features',
        geometryType: 'POLYGON',
        rowCount: poly ? 1 : 0,
        status: poly ? 'ACTIVE' : 'NOT_USED',
        reason: poly
          ? `Adaptive gauge query window (±${b.deltaDeg.toFixed(2)}°${b.expanded ? ' expanded' : ''}).`
          : 'No search bounding box recorded.',
        sourceService: 'BasinWatch Adaptive Query Extent',
        bbox: poly?.bbox ?? null,
      };
      registerContent(db, entry, exportedAtIso, 'Adaptive USGS/NOAA gauge search bounding box.');
      inventory.push(entry);
    }

    // -----------------------------------------------------------------------
    // SPATIAL LAYER 7: spatial_routing_vector (LINESTRING)
    // -----------------------------------------------------------------------
    db.exec(`
      CREATE TABLE spatial_routing_vector (
        fid INTEGER PRIMARY KEY AUTOINCREMENT,
        geom BLOB,
        target_site_code TEXT,
        target_nwps_lid TEXT,
        basin_relation TEXT,
        distance_km REAL,
        channel_distance_km REAL,
        channel_distance_source TEXT,
        distance_attenuation REAL,
        vector_visible_in_ui INTEGER
      );
    `);
    {
      let line = null;
      if (selectedGauge) {
        line = encodeLineStringGpb([
          [snapshot.location.lon, snapshot.location.lat],
          [selectedGauge.lon, selectedGauge.lat],
        ]);
        if (line) {
          const isOut = selectedGauge.basinRelation === 'out-of-basin';
          runInsertMany(
            db,
            `INSERT INTO spatial_routing_vector (geom, target_site_code, target_nwps_lid, basin_relation, distance_km, channel_distance_km, channel_distance_source, distance_attenuation, vector_visible_in_ui)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              [
                line.blob,
                selectedGauge.siteCode,
                selectedGauge.nwpsLid ?? null,
                selectedGauge.basinRelation ?? null,
                Number(selectedGauge.distanceKm.toFixed(3)),
                calc.channelDistanceKm != null ? Number(calc.channelDistanceKm.toFixed(3)) : null,
                calc.channelDistanceSource ?? null,
                Number(calc.intermediates.distanceAttenuation.toFixed(4)),
                boolInt(!isOut || viewState.showOutOfBasinVector),
              ],
            ],
          );
        }
      }
      const entry: InventoryEntry = {
        tableName: 'spatial_routing_vector',
        tableType: 'features',
        geometryType: 'LINESTRING',
        rowCount: line ? 1 : 0,
        status: line ? 'ACTIVE' : 'NOT_USED',
        reason: line
          ? `Direct routing line to ${selectedGauge?.nwpsLid || selectedGauge?.siteCode}.`
          : 'No active USGS gauge selected for routing vector.',
        sourceService: 'BasinWatch Spatial Join Engine',
        bbox: line?.bbox ?? null,
      };
      registerContent(
        db,
        entry,
        exportedAtIso,
        'Spatial routing connector from target point to selected gauge.',
      );
      inventory.push(entry);
    }

    // -----------------------------------------------------------------------
    // SPATIAL LAYER 8: usgs_gauges (POINT)
    // -----------------------------------------------------------------------
    db.exec(`
      CREATE TABLE usgs_gauges (
        fid INTEGER PRIMARY KEY AUTOINCREMENT,
        geom BLOB,
        site_code TEXT,
        nwps_lid TEXT,
        rfc_abbreviation TEXT,
        name TEXT,
        lat REAL,
        lon REAL,
        lat_text_6dp TEXT,
        lon_text_6dp TEXT,
        selected INTEGER,
        distance_km REAL,
        is_in_basin INTEGER,
        basin_relation TEXT,
        is_upstream INTEGER,
        upstream_relation TEXT,
        is_downstream_same_stream INTEGER,
        current_stage_ft REAL,
        current_flow_cfs REAL,
        rate_of_rise_ft_per_hr REAL,
        official_peak_stage_ft REAL,
        forecast_issued_iso TEXT,
        has_official_forecast INTEGER,
        risk_level TEXT,
        threshold_source TEXT,
        action_ft REAL,
        minor_ft REAL,
        moderate_ft REAL,
        major_ft REAL,
        last_observation_iso TEXT
      );
    `);
    {
      const rows: SqlValue[][] = [];
      let bbox: BBox4 | null = null;
      for (const g of snapshot.nearbyGauges) {
        const pt = encodePointGpb(g.lon, g.lat);
        bbox = mergeBBox(bbox, pt.bbox);
        const peak =
          g.officialForecast && g.officialForecast.length > 0
            ? Math.max(...g.officialForecast.map((f) => f.stageFt ?? -Infinity))
            : null;
        rows.push([
          pt.blob,
          g.siteCode,
          g.nwpsLid ?? null,
          g.rfcAbbreviation ?? null,
          g.name,
          g.lat,
          g.lon,
          fmt6(g.lat),
          fmt6(g.lon),
          boolInt(g.siteCode === selectedGauge?.siteCode),
          Number(g.distanceKm.toFixed(3)),
          boolInt(g.isInBasin),
          g.basinRelation ?? null,
          boolInt(g.isUpstream),
          g.upstreamRelation ?? null,
          boolInt(g.isDownstreamSameStream),
          g.currentStageFt,
          g.currentFlowCfs,
          Number(g.rateOfRiseFtPerHr.toFixed(3)),
          peak != null && Number.isFinite(peak) ? peak : null,
          g.forecastIssuedIso ?? null,
          boolInt(Boolean(g.officialForecast && g.officialForecast.length > 0)),
          g.currentRisk,
          g.thresholds.source,
          g.thresholds.actionFt,
          g.thresholds.minorFt,
          g.thresholds.moderateFt,
          g.thresholds.majorFt,
          g.lastObservationIso,
        ]);
      }
      runInsertMany(
        db,
        `INSERT INTO usgs_gauges (geom, site_code, nwps_lid, rfc_abbreviation, name, lat, lon, lat_text_6dp, lon_text_6dp, selected, distance_km, is_in_basin, basin_relation, is_upstream, upstream_relation, is_downstream_same_stream, current_stage_ft, current_flow_cfs, rate_of_rise_ft_per_hr, official_peak_stage_ft, forecast_issued_iso, has_official_forecast, risk_level, threshold_source, action_ft, minor_ft, moderate_ft, major_ft, last_observation_iso)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        rows,
      );
      const entry: InventoryEntry = {
        tableName: 'usgs_gauges',
        tableType: 'features',
        geometryType: 'POINT',
        rowCount: rows.length,
        status: rows.length > 0 ? 'ACTIVE' : 'NOT_USED',
        reason:
          rows.length > 0
            ? `${rows.length} active USGS/NOAA gauge station(s) inside query extent.`
            : 'No active USGS stream gauges found inside the search bounding box.',
        sourceService: 'USGS NWIS IV / OGC API + NOAA NWPS v1',
        bbox,
      };
      registerContent(
        db,
        entry,
        exportedAtIso,
        'Active USGS stream gauges joined with NOAA NWPS flood thresholds and RFC forecasts.',
      );
      inventory.push(entry);
    }

    // -----------------------------------------------------------------------
    // SPATIAL LAYER 9: in_basin_inactive_sites (POINT)
    // -----------------------------------------------------------------------
    db.exec(`
      CREATE TABLE in_basin_inactive_sites (
        fid INTEGER PRIMARY KEY AUTOINCREMENT,
        geom BLOB,
        site_code TEXT,
        name TEXT,
        lat REAL,
        lon REAL,
        lat_text_6dp TEXT,
        lon_text_6dp TEXT,
        distance_km REAL,
        drainage_area_sq_mi REAL,
        status TEXT,
        status_label TEXT,
        parameter_codes TEXT,
        begin_date TEXT,
        end_date TEXT
      );
    `);
    {
      const rows: SqlValue[][] = [];
      let bbox: BBox4 | null = null;
      for (const s of snapshot.inBasinInactiveSites ?? []) {
        const pt = encodePointGpb(s.lon, s.lat);
        bbox = mergeBBox(bbox, pt.bbox);
        rows.push([
          pt.blob,
          s.siteCode,
          s.name,
          s.lat,
          s.lon,
          fmt6(s.lat),
          fmt6(s.lon),
          Number(s.distanceKm.toFixed(3)),
          s.drainageAreaSqMi,
          s.status,
          s.statusLabel,
          s.parameterCodes.join(','),
          s.beginDate ?? null,
          s.endDate ?? null,
        ]);
      }
      runInsertMany(
        db,
        `INSERT INTO in_basin_inactive_sites (geom, site_code, name, lat, lon, lat_text_6dp, lon_text_6dp, distance_km, drainage_area_sq_mi, status, status_label, parameter_codes, begin_date, end_date)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        rows,
      );
      const entry: InventoryEntry = {
        tableName: 'in_basin_inactive_sites',
        tableType: 'features',
        geometryType: 'POINT',
        rowCount: rows.length,
        status: rows.length > 0 ? 'ACTIVE' : 'NOT_USED',
        reason:
          rows.length > 0
            ? `${rows.length} historic/event-only/non-stage USGS site(s) inside HUC-12.`
            : 'No historic, event-only, or non-stage USGS sites detected inside this HUC-12.',
        sourceService: 'USGS Water Data OGC monitoring-locations',
        bbox,
      };
      registerContent(
        db,
        entry,
        exportedAtIso,
        'Historic, event-only, or non-stage USGS monitoring sites inside the HUC-12.',
      );
      inventory.push(entry);
    }

    // -----------------------------------------------------------------------
    // SPATIAL LAYER 10: catfim_inundation (MULTIPOLYGON)
    // -----------------------------------------------------------------------
    db.exec(`
      CREATE TABLE catfim_inundation (
        fid INTEGER PRIMARY KEY AUTOINCREMENT,
        geom BLOB,
        ahps_lid TEXT,
        category TEXT,
        stage_ft REAL,
        stage_source TEXT,
        fim_version TEXT,
        model_version TEXT
      );
    `);
    {
      const rows: SqlValue[][] = [];
      let bbox: BBox4 | null = null;
      for (const p of snapshot.catfim?.polygons ?? []) {
        const rings = parseGeoJsonToMultiPolygonRings(p.geometry.type, p.geometry.coordinates);
        const mp = encodeMultiPolygonGpb(rings);
        if (!mp) continue;
        bbox = mergeBBox(bbox, mp.bbox);
        rows.push([
          mp.blob,
          p.ahpsLid,
          p.category,
          p.stageFt,
          p.stageSource,
          p.fimVersion,
          p.modelVersion,
        ]);
      }
      runInsertMany(
        db,
        `INSERT INTO catfim_inundation (geom, ahps_lid, category, stage_ft, stage_source, fim_version, model_version)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        rows,
      );
      const entry: InventoryEntry = {
        tableName: 'catfim_inundation',
        tableType: 'features',
        geometryType: 'MULTIPOLYGON',
        rowCount: rows.length,
        status: rows.length > 0 ? 'ACTIVE' : 'NOT_USED',
        reason:
          rows.length > 0
            ? `${rows.length} NOAA CatFIM flood inundation tier(s) mapped for ${snapshot.catfim?.ahpsLid}.`
            : snapshot.catfim
              ? `No CatFIM inundation polygons mapped for ${snapshot.catfim.ahpsLid} (${snapshot.catfim.status}).`
              : 'No NOAA CatFIM mapping queried or available for selected gauge.',
        sourceService: 'NOAA/NWS National Water Center CatFIM (HAND)',
        bbox,
      };
      registerContent(
        db,
        entry,
        exportedAtIso,
        'Official NOAA/NWS static stage-based CatFIM flood inundation polygons (±5 mi).',
      );
      inventory.push(entry);
    }

    // -----------------------------------------------------------------------
    // NON-SPATIAL TABLE 1: portal_summary (1 row)
    // -----------------------------------------------------------------------
    db.exec(`
      CREATE TABLE portal_summary (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        basinwatch_phase TEXT,
        basinwatch_version TEXT,
        exported_at_utc TEXT,
        captured_at_utc TEXT,
        crs TEXT,
        data_mode TEXT,
        preset_id TEXT,
        target_lat_6dp TEXT,
        target_lon_6dp TEXT,
        location_source_label TEXT,
        huc12 TEXT,
        watershed_name TEXT,
        huc8 TEXT,
        huc8_name TEXT,
        states TEXT,
        selected_gauge_site_code TEXT,
        selected_gauge_nwps_lid TEXT,
        selected_gauge_name TEXT,
        selected_gauge_relation TEXT,
        forecast_source TEXT,
        forecast_source_label TEXT,
        nws_office TEXT,
        nws_gridpoint TEXT,
        precip_source_label TEXT,
        baseline_stage_ft REAL,
        projected_peak_stage_ft REAL,
        tr55_peak_stage_ft REAL,
        official_rfc_peak_stage_ft REAL,
        official_rfc_peak_time_iso TEXT,
        official_rfc_peak_flow_cfs REAL,
        official_rfc_issued_iso TEXT,
        nwm_reach_id TEXT,
        nwm_reach_name TEXT,
        nwm_current_flow_cfs REAL,
        nwm_peak_flow_cfs REAL,
        nwm_peak_time_iso TEXT,
        time_to_peak_hrs REAL,
        forecast_horizon_hrs REAL,
        projected_risk_level TEXT,
        stage_risk_level TEXT,
        nws_alert_risk_level TEXT,
        confidence_score_pct REAL,
        confidence_deductions_json TEXT,
        dual_screening_status TEXT,
        dual_screening_note TEXT,
        dual_local_creek_level TEXT,
        dual_tailwater_risk TEXT,
        dual_tailwater_peak_ft REAL,
        methodology_summary TEXT
      );
    `);
    {
      runInsertMany(
        db,
        `INSERT INTO portal_summary (
          basinwatch_phase, basinwatch_version, exported_at_utc, captured_at_utc, crs, data_mode, preset_id,
          target_lat_6dp, target_lon_6dp, location_source_label, huc12, watershed_name, huc8, huc8_name, states,
          selected_gauge_site_code, selected_gauge_nwps_lid, selected_gauge_name, selected_gauge_relation,
          forecast_source, forecast_source_label, nws_office, nws_gridpoint, precip_source_label,
          baseline_stage_ft, projected_peak_stage_ft, tr55_peak_stage_ft, official_rfc_peak_stage_ft,
          official_rfc_peak_time_iso, official_rfc_peak_flow_cfs, official_rfc_issued_iso,
          nwm_reach_id, nwm_reach_name, nwm_current_flow_cfs, nwm_peak_flow_cfs, nwm_peak_time_iso,
          time_to_peak_hrs, forecast_horizon_hrs, projected_risk_level, stage_risk_level, nws_alert_risk_level,
          confidence_score_pct, confidence_deductions_json, dual_screening_status, dual_screening_note,
          dual_local_creek_level, dual_tailwater_risk, dual_tailwater_peak_ft, methodology_summary
        ) VALUES (${new Array(49).fill('?').join(',')})`,
        [
          [
            APP_PHASE,
            `v${APP_VERSION}`,
            exportedAtIso,
            snapshot.capturedAtIso,
            'EPSG:4326',
            snapshot.dataMode,
            snapshot.presetId,
            fmt6(snapshot.location.lat),
            fmt6(snapshot.location.lon),
            snapshot.locationSourceLabel,
            snapshot.watershed.huc12,
            snapshot.watershed.name,
            snapshot.watershed.huc8,
            snapshot.watershed.huc8Name,
            snapshot.watershed.states,
            selectedGauge?.siteCode ?? null,
            selectedGauge?.nwpsLid ?? null,
            selectedGauge?.name ?? null,
            selectedGauge?.basinRelation ?? null,
            calc.forecastSource,
            calc.forecastSourceLabel,
            snapshot.nwsOffice,
            snapshot.nwsGridpoint,
            snapshot.precipSourceLabel,
            Number(calc.baselineStageFt.toFixed(3)),
            Number(calc.projectedPeakStageFt.toFixed(3)),
            Number(calc.tr55PeakStageFt.toFixed(3)),
            calc.officialPeakStageFt,
            calc.officialPeakTimeIso,
            calc.officialPeakFlowCfs,
            selectedGauge?.forecastIssuedIso ?? null,
            snapshot.nwmReach?.reachId ?? null,
            snapshot.nwmReach?.reachName ?? null,
            calc.nwmCurrentFlowCfs ?? null,
            calc.nwmPeakFlowCfs ?? null,
            calc.nwmPeakTimeIso ?? null,
            calc.timeToPeakHrs,
            calc.forecastHorizonHrs,
            calc.projectedRiskLevel,
            calc.intermediates.stageRisk,
            calc.intermediates.nwsAlertRisk,
            calc.confidenceScorePct,
            JSON.stringify(calc.intermediates.confidenceDeductions),
            dual.statusTitle,
            dual.statusNote,
            dual.creekLevel,
            dual.tailwaterRisk,
            dual.gaugePeakFt,
            calc.methodologySummary,
          ],
        ],
      );
      const entry: InventoryEntry = {
        tableName: 'portal_summary',
        tableType: 'attributes',
        geometryType: null,
        rowCount: 1,
        status: 'ACTIVE',
        reason: 'Single-row summary of the active BasinWatch run and dual-driver screening.',
        sourceService: 'BasinWatch Portal Controller',
        bbox: null,
      };
      registerContent(
        db,
        entry,
        exportedAtIso,
        'Single-row portal run summary, forecast peaks, confidence score, and dual-driver screening.',
      );
      inventory.push(entry);
    }

    // -----------------------------------------------------------------------
    // NON-SPATIAL TABLE 2: model_parameters (1 row)
    // -----------------------------------------------------------------------
    db.exec(`
      CREATE TABLE model_parameters (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        watershed_area_sq_mi REAL,
        runoff_area_source TEXT,
        runoff_area_label TEXT,
        curve_number_base INTEGER,
        curve_number_effective INTEGER,
        amc_adjustment_enabled INTEGER,
        amc_class TEXT,
        amc_label TEXT,
        amc_reason TEXT,
        amc_source_label TEXT,
        past_24h_precip_in REAL,
        past_5d_precip_in REAL,
        soil_moisture_0_1cm_vwc REAL,
        soil_moisture_9_27cm_vwc REAL,
        elevation_m REAL,
        qpf_24h_in REAL,
        qpf_48h_in REAL,
        excess_runoff_24h_in REAL,
        peak_runoff_cfs REAL,
        retention_s_in REAL,
        initial_abstraction_ia_in REAL,
        time_of_concentration_hrs REAL,
        lag_hrs REAL,
        time_to_peak_unit_hrs REAL,
        unit_peak_factor_cfs_per_in REAL,
        base_duration_hrs REAL,
        kernel_length_hrs INTEGER,
        baseline_flow_cfs REAL,
        channel_distance_km REAL,
        channel_distance_source TEXT,
        distance_attenuation REAL,
        rating_scale REAL
      );
    `);
    {
      const im = calc.intermediates;
      const ant = snapshot.antecedent;
      runInsertMany(
        db,
        `INSERT INTO model_parameters (
          watershed_area_sq_mi, runoff_area_source, runoff_area_label,
          curve_number_base, curve_number_effective, amc_adjustment_enabled,
          amc_class, amc_label, amc_reason, amc_source_label,
          past_24h_precip_in, past_5d_precip_in, soil_moisture_0_1cm_vwc, soil_moisture_9_27cm_vwc, elevation_m,
          qpf_24h_in, qpf_48h_in, excess_runoff_24h_in, peak_runoff_cfs,
          retention_s_in, initial_abstraction_ia_in, time_of_concentration_hrs,
          lag_hrs, time_to_peak_unit_hrs, unit_peak_factor_cfs_per_in,
          base_duration_hrs, kernel_length_hrs, baseline_flow_cfs,
          channel_distance_km, channel_distance_source, distance_attenuation, rating_scale
        ) VALUES (${new Array(32).fill('?').join(',')})`,
        [
          [
            Number(calc.watershedAreaSqMi.toFixed(4)),
            calc.runoffAreaSource ?? 'HUC12',
            calc.runoffAreaLabel ?? snapshot.watershed.huc12,
            calc.curveNumber,
            calc.effectiveCurveNumber ?? calc.curveNumber,
            boolInt(viewState.useAmcAdjustment),
            calc.amcClass ?? ant?.amcClass ?? null,
            ant?.amcLabel ?? null,
            ant?.amcReason ?? null,
            ant?.sourceLabel ?? null,
            ant?.past24hPrecipIn ?? null,
            ant?.past5dPrecipIn ?? null,
            ant?.surfaceSoilMoisture ?? null,
            ant?.rootZoneSoilMoisture ?? null,
            ant?.elevationM ?? null,
            Number(calc.totalForecastPrecip24hIn.toFixed(4)),
            Number(calc.totalForecastPrecip48hIn.toFixed(4)),
            Number(calc.excessRunoff24hIn.toFixed(4)),
            Number(calc.peakRunoffCfs.toFixed(2)),
            Number(im.retentionSIn.toFixed(4)),
            Number(im.initialAbstractionIn.toFixed(4)),
            Number(calc.timeOfConcentrationHrs.toFixed(3)),
            Number(im.lagHours.toFixed(3)),
            Number(im.timeToPeakUnitHrs.toFixed(3)),
            Number(im.unitPeakFactorCfsPerIn.toFixed(3)),
            Number(im.baseDurationHrs.toFixed(3)),
            im.kernelLengthHrs,
            Number(im.baselineFlowCfs.toFixed(3)),
            calc.channelDistanceKm != null ? Number(calc.channelDistanceKm.toFixed(3)) : null,
            calc.channelDistanceSource ?? null,
            Number(im.distanceAttenuation.toFixed(4)),
            Number(im.ratingScale.toFixed(4)),
          ],
        ],
      );
      const entry: InventoryEntry = {
        tableName: 'model_parameters',
        tableType: 'attributes',
        geometryType: null,
        rowCount: 1,
        status: 'ACTIVE',
        reason: 'NRCS TR-55 inputs, AMC soil moisture, QPF totals, and unit hydrograph intermediates.',
        sourceService: 'BasinWatch Hydrology Engine + Open-Meteo AMC',
        bbox: null,
      };
      registerContent(
        db,
        entry,
        exportedAtIso,
        'NRCS TR-55, AMC antecedent conditions, and routing equation parameters.',
      );
      inventory.push(entry);
    }

    // -----------------------------------------------------------------------
    // NON-SPATIAL TABLE 3: portal_view_state (1 row per overlay layer + UI flags)
    // -----------------------------------------------------------------------
    db.exec(`
      CREATE TABLE portal_view_state (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        setting_group TEXT,
        setting_key TEXT,
        setting_value TEXT,
        detail TEXT
      );
    `);
    {
      const rows: SqlValue[][] = [
        ['ui', 'dark_mode', String(viewState.darkMode), 'Active color theme'],
        ['ui', 'profile_id', viewState.profileId, 'Selected NRCS land-cover runoff profile'],
        ['ui', 'min_alert_tier', viewState.minAlertTier, 'Minimum alert threshold preference'],
        ['ui', 'full_resolution_huc12', String(viewState.fullResolutionHuc12), 'WBD vertex mode'],
        ['ui', 'catfim_filter', viewState.catfimFilter, 'Active CatFIM map display mode'],
        ['ui', 'upstream_only', String(viewState.upstreamOnly), 'Upstream-only gauge filter'],
        [
          'ui',
          'show_out_of_basin_vector',
          String(viewState.showOutOfBasinVector),
          'Out-of-basin dashed reference vector toggle',
        ],
        [
          'ui',
          'use_amc_adjustment',
          String(viewState.useAmcAdjustment),
          'Antecedent moisture Curve Number adjustment toggle',
        ],
        [
          'ui',
          'show_nearby_gauge_chart',
          String(viewState.showNearbyGaugeChart),
          'Toggle for viewing nearby gauge stage chart on ungauged basins',
        ],
        [
          'ui',
          'show_local_reach_on_gauged',
          String(viewState.showLocalReachOnGauged),
          'Toggle for viewing local NWM reach flow on gauged streams',
        ],
      ];
      for (const [layerId, state] of Object.entries(viewState.layers)) {
        rows.push([
          'layer',
          layerId,
          state.visible ? 'visible' : 'hidden',
          `opacity=${state.opacity.toFixed(2)}`,
        ]);
      }
      runInsertMany(
        db,
        `INSERT INTO portal_view_state (setting_group, setting_key, setting_value, detail) VALUES (?, ?, ?, ?)`,
        rows,
      );
      const entry: InventoryEntry = {
        tableName: 'portal_view_state',
        tableType: 'attributes',
        geometryType: null,
        rowCount: rows.length,
        status: 'ACTIVE',
        reason: 'Captures active map layer visibility, opacities, and UI model toggles at export time.',
        sourceService: 'BasinWatch Portal UI State',
        bbox: null,
      };
      registerContent(
        db,
        entry,
        exportedAtIso,
        'Saved UI toggles, layer visibility, and opacity state at export time.',
      );
      inventory.push(entry);
    }

    // -----------------------------------------------------------------------
    // NON-SPATIAL TABLE 4: catfim_metadata (Optional bonus table)
    // -----------------------------------------------------------------------
    db.exec(`
      CREATE TABLE catfim_metadata (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ahps_lid TEXT,
        mapped INTEGER,
        status TEXT,
        fim_version TEXT,
        model_version TEXT,
        zero_datum_ft REAL,
        vertical_datum TEXT,
        polygon_count INTEGER,
        coverage_note TEXT
      );
    `);
    {
      const cf = snapshot.catfim;
      if (cf) {
        runInsertMany(
          db,
          `INSERT INTO catfim_metadata (ahps_lid, mapped, status, fim_version, model_version, zero_datum_ft, vertical_datum, polygon_count, coverage_note)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            [
              cf.ahpsLid,
              boolInt(cf.mapped),
              cf.status,
              cf.fimVersion,
              cf.modelVersion,
              cf.zeroDatumFt,
              cf.verticalDatum,
              cf.polygons.length,
              'Official CatFIM extent covers ±5 miles upstream and downstream of mapped AHPS gauge.',
            ],
          ],
        );
      }
      const hasRow = Boolean(cf);
      const entry: InventoryEntry = {
        tableName: 'catfim_metadata',
        tableType: 'attributes',
        geometryType: null,
        rowCount: hasRow ? 1 : 0,
        status: hasRow ? 'ACTIVE' : 'NOT_USED',
        reason: hasRow
          ? cf?.mapped
            ? `CatFIM metadata recorded for ${cf.ahpsLid} (${cf.polygons.length} tiers).`
            : `CatFIM queried for ${cf?.ahpsLid} — status: ${cf?.status}.`
          : 'No NOAA CatFIM site metadata queried for this location.',
        sourceService: 'NOAA/NWS National Water Center CatFIM (HAND)',
        bbox: null,
      };
      registerContent(
        db,
        entry,
        exportedAtIso,
        'NOAA CatFIM version, vertical datum, and mapping availability metadata.',
      );
      inventory.push(entry);
    }

    // -----------------------------------------------------------------------
    // NON-SPATIAL TABLE 5: hydrograph_72h
    // -----------------------------------------------------------------------
    db.exec(`
      CREATE TABLE hydrograph_72h (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        epoch_ms INTEGER,
        label TEXT,
        observed_stage_ft REAL,
        official_stage_ft REAL,
        predicted_stage_ft REAL,
        precip_in REAL,
        runoff_cfs REAL
      );
    `);
    {
      const rows: SqlValue[][] = calc.timeline.map((pt) => [
        pt.epochMillis,
        pt.label,
        pt.observedStageFt != null ? Number(pt.observedStageFt.toFixed(3)) : null,
        pt.officialStageFt != null ? Number(pt.officialStageFt.toFixed(3)) : null,
        pt.predictedStageFt != null ? Number(pt.predictedStageFt.toFixed(3)) : null,
        Number(pt.precipInches.toFixed(4)),
        Number(pt.runoffCfs.toFixed(2)),
      ]);
      runInsertMany(
        db,
        `INSERT INTO hydrograph_72h (epoch_ms, label, observed_stage_ft, official_stage_ft, predicted_stage_ft, precip_in, runoff_cfs)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        rows,
      );
      const entry: InventoryEntry = {
        tableName: 'hydrograph_72h',
        tableType: 'attributes',
        geometryType: null,
        rowCount: rows.length,
        status: rows.length > 0 ? 'ACTIVE' : 'NOT_USED',
        reason:
          rows.length > 0
            ? `${rows.length} hourly observed/forecast/TR-55 timeline row(s).`
            : 'No hydrograph timeline rows generated.',
        sourceService: 'USGS NWIS + NOAA NWPS + NRCS TR-55',
        bbox: null,
      };
      registerContent(
        db,
        entry,
        exportedAtIso,
        'Hourly 72h hydrograph timeline (observed, official RFC, TR-55, QPF, runoff).',
      );
      inventory.push(entry);
    }

    // -----------------------------------------------------------------------
    // NON-SPATIAL TABLE 6: nwm_reach_flow
    // -----------------------------------------------------------------------
    db.exec(`
      CREATE TABLE nwm_reach_flow (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        series_type TEXT,
        reach_id TEXT,
        reach_name TEXT,
        reach_lat_6dp TEXT,
        reach_lon_6dp TEXT,
        reference_time_iso TEXT,
        timestamp_iso TEXT,
        epoch_ms INTEGER,
        flow_cfs REAL
      );
    `);
    {
      const rows: SqlValue[][] = [];
      const nwm = snapshot.nwmReach;
      if (nwm) {
        for (const pt of nwm.analysisPoints) {
          rows.push([
            'analysis_assimilation',
            nwm.reachId,
            nwm.reachName,
            fmt6(nwm.lat),
            fmt6(nwm.lon),
            nwm.referenceTimeIso ?? null,
            pt.timestampIso,
            pt.epochMillis,
            Number(pt.flowCfs.toFixed(3)),
          ]);
        }
        for (const pt of nwm.shortRangePoints) {
          rows.push([
            'short_range',
            nwm.reachId,
            nwm.reachName,
            fmt6(nwm.lat),
            fmt6(nwm.lon),
            nwm.referenceTimeIso ?? null,
            pt.timestampIso,
            pt.epochMillis,
            Number(pt.flowCfs.toFixed(3)),
          ]);
        }
      }
      runInsertMany(
        db,
        `INSERT INTO nwm_reach_flow (series_type, reach_id, reach_name, reach_lat_6dp, reach_lon_6dp, reference_time_iso, timestamp_iso, epoch_ms, flow_cfs)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        rows,
      );
      const entry: InventoryEntry = {
        tableName: 'nwm_reach_flow',
        tableType: 'attributes',
        geometryType: null,
        rowCount: rows.length,
        status: rows.length > 0 ? 'ACTIVE' : 'NOT_USED',
        reason:
          rows.length > 0
            ? `${rows.length} NOAA NWM hourly flow point(s) for reach ${nwm?.reachId}.`
            : 'No NOAA National Water Model (NWM) reach streamflow data available.',
        sourceService: 'NOAA NWPS / National Water Model v1 reaches',
        bbox: null,
      };
      registerContent(
        db,
        entry,
        exportedAtIso,
        'NOAA National Water Model hourly analysis and 18h short-range reach flow (cfs).',
      );
      inventory.push(entry);
    }

    // -----------------------------------------------------------------------
    // NON-SPATIAL TABLE 7: nws_alerts
    // -----------------------------------------------------------------------
    db.exec(`
      CREATE TABLE nws_alerts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        alert_id TEXT,
        event TEXT,
        severity TEXT,
        headline TEXT,
        description TEXT,
        effective_iso TEXT,
        expires_iso TEXT,
        sender_name TEXT
      );
    `);
    {
      const rows: SqlValue[][] = snapshot.activeNwsAlerts.map((a) => [
        a.id,
        a.event,
        a.severity,
        a.headline,
        a.description,
        a.effectiveIso,
        a.expiresIso,
        a.senderName,
      ]);
      runInsertMany(
        db,
        `INSERT INTO nws_alerts (alert_id, event, severity, headline, description, effective_iso, expires_iso, sender_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        rows,
      );
      const entry: InventoryEntry = {
        tableName: 'nws_alerts',
        tableType: 'attributes',
        geometryType: null,
        rowCount: rows.length,
        status: rows.length > 0 ? 'ACTIVE' : 'NOT_USED',
        reason:
          rows.length > 0
            ? `${rows.length} active NWS hydrology/storm alert(s) covering target point.`
            : 'No active NWS hydrology or severe weather alerts for this point at export time.',
        sourceService: 'NOAA NWS api.weather.gov/alerts/active',
        bbox: null,
      };
      registerContent(
        db,
        entry,
        exportedAtIso,
        'Active NOAA National Weather Service alerts covering the target coordinate.',
      );
      inventory.push(entry);
    }

    // -----------------------------------------------------------------------
    // NON-SPATIAL TABLE 8: query_log
    // -----------------------------------------------------------------------
    db.exec(`
      CREATE TABLE query_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        record_id TEXT,
        service_key TEXT,
        service_label TEXT,
        provider TEXT,
        url TEXT,
        status TEXT,
        http_status INTEGER,
        duration_ms REAL,
        record_count INTEGER,
        note TEXT,
        timestamp_iso TEXT
      );
    `);
    {
      const rows: SqlValue[][] = (snapshot.queryLog ?? []).map((q) => [
        q.id,
        q.serviceKey,
        q.serviceLabel,
        q.provider,
        q.url,
        q.status,
        q.httpStatus,
        q.durationMs,
        q.recordCount,
        q.note,
        q.timestampIso,
      ]);
      runInsertMany(
        db,
        `INSERT INTO query_log (record_id, service_key, service_label, provider, url, status, http_status, duration_ms, record_count, note, timestamp_iso)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        rows,
      );
      const entry: InventoryEntry = {
        tableName: 'query_log',
        tableType: 'attributes',
        geometryType: null,
        rowCount: rows.length,
        status: rows.length > 0 ? 'ACTIVE' : 'NOT_USED',
        reason:
          rows.length > 0
            ? `${rows.length} federal API provenance query record(s) logged.`
            : 'No live HTTP query trace recorded (offline/demo snapshot).',
        sourceService: 'BasinWatch Query Provenance Inspector',
        bbox: null,
      };
      registerContent(
        db,
        entry,
        exportedAtIso,
        'Complete provenance log of HTTP requests, status codes, latencies, and URLs.',
      );
      inventory.push(entry);
    }

    // -----------------------------------------------------------------------
    // NON-SPATIAL TABLE 8b: gagestats_benchmarks
    // -----------------------------------------------------------------------
    db.exec(`
      CREATE TABLE gagestats_benchmarks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        site_code TEXT,
        station_name TEXT,
        contda_sq_mi REAL,
        is_regulated INTEGER,
        group_code TEXT,
        group_name TEXT,
        stat_code TEXT,
        stat_name TEXT,
        value REAL,
        unit TEXT,
        years_of_record INTEGER,
        is_preferred INTEGER,
        comments TEXT,
        citation_title TEXT,
        citation_url TEXT
      );
    `);
    {
      const gs = snapshot.gageStats;
      const rows: SqlValue[][] = (gs?.stats ?? []).map((st) => [
        gs?.siteCode ?? null,
        gs?.stationName ?? null,
        gs?.contdaSqMi ?? null,
        gs?.isRegulated != null ? boolInt(gs.isRegulated) : null,
        st.groupCode,
        st.groupName,
        st.code,
        st.name,
        st.value,
        st.unit,
        st.yearsOfRecord,
        boolInt(st.isPreferred),
        st.comments,
        st.citationTitle,
        st.citationUrl,
      ]);
      runInsertMany(
        db,
        `INSERT INTO gagestats_benchmarks (site_code, station_name, contda_sq_mi, is_regulated, group_code, group_name, stat_code, stat_name, value, unit, years_of_record, is_preferred, comments, citation_title, citation_url)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        rows,
      );
      const entry: InventoryEntry = {
        tableName: 'gagestats_benchmarks',
        tableType: 'attributes',
        geometryType: null,
        rowCount: rows.length,
        status: rows.length > 0 ? 'ACTIVE' : 'NOT_USED',
        reason:
          rows.length > 0
            ? `${rows.length} published USGS GageStats 2.0 statistic(s) for ${gs?.siteCode}.`
            : 'No published USGS GageStats 2.0 benchmarks available for selected gauge.',
        sourceService: 'USGS StreamStats GageStats v2.0',
        bbox: null,
      };
      registerContent(
        db,
        entry,
        exportedAtIso,
        'Official USGS GageStats 2.0 historical flow-duration & flood-frequency benchmarks.',
      );
      inventory.push(entry);
    }

    // -----------------------------------------------------------------------
    // NON-SPATIAL TABLE 9: layer_inventory (Master Manifest incl. itself)
    // -----------------------------------------------------------------------
    db.exec(`
      CREATE TABLE layer_inventory (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        table_name TEXT NOT NULL,
        table_type TEXT NOT NULL,
        geometry_type TEXT,
        row_count INTEGER NOT NULL,
        status TEXT NOT NULL,
        reason TEXT NOT NULL,
        source_service TEXT NOT NULL
      );
    `);
    {
      const selfEntry: InventoryEntry = {
        tableName: 'layer_inventory',
        tableType: 'attributes',
        geometryType: null,
        rowCount: inventory.length + 1,
        status: 'ACTIVE',
        reason: 'Master manifest of all spatial layers and attribute tables (ACTIVE vs NOT_USED).',
        sourceService: 'BasinWatch GeoPackage Manifest',
        bbox: null,
      };
      inventory.push(selfEntry);

      runInsertMany(
        db,
        `INSERT INTO layer_inventory (table_name, table_type, geometry_type, row_count, status, reason, source_service)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        inventory.map((item) => [
          item.tableName,
          item.tableType,
          item.geometryType,
          item.rowCount,
          item.status,
          item.reason,
          item.sourceService,
        ]),
      );

      registerContent(
        db,
        selfEntry,
        exportedAtIso,
        'Master manifest of every layer and table in this GeoPackage with ACTIVE / NOT_USED designation.',
      );
    }

    db.exec('COMMIT;');

    const bytes = db.export();
    const activeCount = inventory.filter((i) => i.status === 'ACTIVE').length;
    const notUsedCount = inventory.filter((i) => i.status === 'NOT_USED').length;

    return {
      bytes,
      filename,
      tableCount: inventory.length,
      activeCount,
      notUsedCount,
    };
  } finally {
    db.close();
  }
}

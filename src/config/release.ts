/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export const APP_NAME = 'BasinWatch Desktop';
export const APP_PHASE = 'p3';
export const APP_PHASE_NUMBER = 3;
export const APP_VERSION = '0.3.0';
export const APP_VERSION_LABEL = `${APP_PHASE} · v${APP_VERSION}`;
export const APP_PHASE_TITLE = 'Phase 3 — GIS Analysis, Flowlines & Interoperability Tools';
export const APP_GIT_TAG = `${APP_PHASE}-v${APP_VERSION}`;
export const APP_SOURCE_ARCHIVE = `basinwatch_${APP_PHASE}_v${APP_VERSION}_source.zip`;

export const USGS_TOPO_TILE_URL =
  'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}';
export const USGS_TOPO_NATIVE_MAX_ZOOM = 16;

export const PHASE_ROADMAP: Array<{
  phase: string;
  version: string;
  title: string;
  status: 'done' | 'active' | 'planned';
}> = [
  {
    phase: 'p1',
    version: 'v0.1.0',
    title: 'Map-First Portal Shell, Offline GIS Layers & Data Catalog',
    status: 'done',
  },
  {
    phase: 'p2',
    version: 'v0.2.0',
    title: 'Live Federal Feeds & Query Provenance Inspector',
    status: 'done',
  },
  {
    phase: 'p3',
    version: 'v0.3.0',
    title: 'GIS Analysis, Flowlines, Upstream Filter & Interoperability Tools',
    status: 'active',
  },
  {
    phase: 'p4',
    version: 'v0.4.0',
    title: 'Insurance Audit Ledger & SHA-256 Dossier Tools',
    status: 'planned',
  },
  {
    phase: 'p5',
    version: 'v0.5.0',
    title: 'Alert-Capable Hooks, Methodology Guide & Local/GitHub Polish',
    status: 'planned',
  },
  {
    phase: 'p6',
    version: 'v0.6.0',
    title: 'Additional Features (My GPS & Inline Raw JSON Preview)',
    status: 'planned',
  },
];

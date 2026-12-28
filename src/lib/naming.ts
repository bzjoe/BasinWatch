/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { APP_PHASE, APP_VERSION } from '../config/release';

function sanitizeToken(raw: string): string {
  return raw
    .trim()
    .replace(/[^a-zA-Z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

export function formatUtcStamp(date: Date = new Date()): string {
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const min = String(date.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}${mm}${dd}T${hh}${min}Z`;
}

/**
 * Canonical download naming scheme:
 * basinwatch_p<phase>_v<major>.<minor>.<patch>_<artifact>_<scope-id>_<YYYYMMDDTHHmmZ>.<ext>
 */
export function buildDownloadFilename(
  artifact: string,
  scopeId: string,
  ext: string,
  date: Date = new Date(),
  overridePhase: string = APP_PHASE,
  overrideVersion: string = APP_VERSION,
): string {
  const cleanArtifact = sanitizeToken(artifact).toLowerCase() || 'export';
  const cleanScope = sanitizeToken(scopeId) || 'scope';
  const cleanExt = ext.replace(/^\./, '').toLowerCase();
  const cleanVersion = overrideVersion.replace(/^v/, '');
  return `basinwatch_${overridePhase}_v${cleanVersion}_${cleanArtifact}_${cleanScope}_${formatUtcStamp(date)}.${cleanExt}`;
}

export function buildExportMetadata(crs: string = 'EPSG:4326', date: Date = new Date()) {
  return {
    basinwatch_phase: APP_PHASE,
    basinwatch_version: `v${APP_VERSION}`,
    exported_at_utc: date.toISOString(),
    crs,
  };
}

export function triggerBlobDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function triggerBinaryDownload(
  bytes: Uint8Array,
  filename: string,
  mimeType: string = 'application/geopackage+sqlite3',
): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}


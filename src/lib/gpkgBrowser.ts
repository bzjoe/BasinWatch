/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import initSqlJs, { SqlJsStatic } from 'sql.js';
import sqlWasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { RiverGauge, WatershedSnapshot } from '../types/hydrology';
import {
  GpkgBuildResult,
  PortalViewStateExport,
  buildPortalGpkgBytes,
} from './gpkgExporter';

let cachedSqlPromise: Promise<SqlJsStatic> | null = null;

async function getSqlStatic(): Promise<SqlJsStatic> {
  if (!cachedSqlPromise) {
    cachedSqlPromise = (async () => {
      // Fetch raw bytes directly so WebAssembly instantiation works even when
      // lightweight static servers (like serve_local.ps1) lack a .wasm MIME mapping.
      const res = await fetch(sqlWasmUrl);
      if (!res.ok) {
        throw new Error(`Failed to load SQLite WebAssembly engine (HTTP ${res.status}).`);
      }
      const wasmBinary = await res.arrayBuffer();
      return initSqlJs({ wasmBinary });
    })().catch((err) => {
      cachedSqlPromise = null;
      throw err;
    });
  }
  return cachedSqlPromise;
}

export async function exportPortalGpkg(
  snapshot: WatershedSnapshot,
  selectedGauge: RiverGauge | null,
  viewState: PortalViewStateExport,
): Promise<GpkgBuildResult> {
  const SQL = await getSqlStatic();
  return buildPortalGpkgBytes(snapshot, selectedGauge, viewState, SQL);
}

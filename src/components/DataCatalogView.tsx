/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { AlertTriangle, Check, Copy, Download, ExternalLink } from 'lucide-react';
import { DATA_SOURCES, KNOWN_GIS_LIMITATIONS } from '../data/dataCatalog';
import {
  APP_GIT_TAG,
  APP_PHASE,
  APP_SOURCE_ARCHIVE,
  APP_VERSION,
} from '../config/release';
import {
  buildDownloadFilename,
  buildExportMetadata,
  triggerBlobDownload,
} from '../lib/naming';
import { LatLon, SearchBBox, WatershedSnapshot } from '../types/hydrology';

interface DataCatalogViewProps {
  snapshot: WatershedSnapshot | null;
  fallbackLocation: LatLon;
  fallbackBBox: SearchBBox;
}

export const DataCatalogView: React.FC<DataCatalogViewProps> = ({
  snapshot,
  fallbackLocation,
  fallbackBBox,
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const activeLoc = snapshot?.location ?? fallbackLocation;
  const activeBBox = snapshot?.searchBBox ?? fallbackBBox;
  const scopeId = snapshot?.watershed.huc12 ?? 'catalog-reference';

  const copyText = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1600);
    } catch {
      // Clipboard unavailable
    }
  };

  const downloadCatalogSpec = () => {
    const filename = buildDownloadFilename('data-catalog', scopeId, 'json');
    const payload = {
      metadata: buildExportMetadata('EPSG:4326'),
      active_target: activeLoc,
      active_bbox: activeBBox,
      sources: DATA_SOURCES.map((s) => ({
        id: s.id,
        layer_name: s.layerName,
        provider: s.provider,
        format: s.format,
        crs: s.crs,
        phase_wired: s.phaseWired,
        url_template: s.urlTemplate,
        active_query_url: s.buildLiveUrl(activeLoc, activeBBox),
        spatial_params: s.spatialParams,
        fields_and_filtering: s.fieldsAndFiltering,
        fallback_behavior: s.fallbackBehavior,
      })),
      known_gis_limitations: KNOWN_GIS_LIMITATIONS,
    };
    triggerBlobDownload(JSON.stringify(payload, null, 2), filename, 'application/json');
  };

  const exampleFilenames = [
    {
      label: 'Data Catalog Spec (Active)',
      filename: buildDownloadFilename('data-catalog', scopeId, 'json'),
    },
    {
      label: 'Portal Bundle (GPKG — Full Portal)',
      filename: buildDownloadFilename('portal-bundle', snapshot?.watershed.huc12 ?? '020700100104', 'gpkg'),
    },
    {
      label: '72h Hydrograph Series (CSV)',
      filename: buildDownloadFilename(
        'hydrograph-72h',
        snapshot?.selectedGaugeId ?? '01646500',
        'csv',
      ),
    },
    {
      label: 'Query Provenance Trace (JSON)',
      filename: buildDownloadFilename(
        'query-provenance',
        snapshot?.watershed.huc12 ?? '020700100104',
        'json',
      ),
    },
    {
      label: 'Verification Dossier (Phase 4)',
      filename: buildDownloadFilename(
        'dossier',
        `BW-PREVIEW-${snapshot?.watershed.huc8 ?? '02070010'}`,
        'txt',
        new Date(),
        'p4',
        '0.4.0',
      ),
    },
    {
      label: 'Source Snapshot / Git Tag',
      filename: `${APP_SOURCE_ARCHIVE}  (tag: ${APP_GIT_TAG})`,
    },
  ];

  return (
    <div className="h-full overflow-y-auto bg-[#F3F7FA] px-6 py-5 dark:bg-[#071524]">
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#D0DCE5] pb-4 dark:border-[#284D6E]">
          <div>
            <div className="font-mono text-[11px] uppercase tracking-wider text-[#0077B6] dark:text-[#00A8E8]">
              Authoritative Public Data Inventory · {APP_PHASE} · v{APP_VERSION}
            </div>
            <h1 className="mt-1 text-xl font-semibold text-[#0F172A] dark:text-white">
              Data Sources, Sites &amp; Spatial Specifications
            </h1>
            <p className="mt-1 max-w-3xl text-xs text-[#486581] dark:text-[#A6C0D6]">
              Every public endpoint below is mapped from the BasinWatch architecture—plus the
              keyless geocoding services powering address search. URLs currently point to{' '}
              <span className="font-mono tabular-nums text-[#00A8E8]">
                {activeLoc.lat.toFixed(6)}, {activeLoc.lon.toFixed(6)}
              </span>{' '}
              (±{activeBBox.deltaDeg.toFixed(2)}° bbox).
            </p>
          </div>
          <button
            type="button"
            onClick={downloadCatalogSpec}
            className="flex shrink-0 items-center gap-1.5 rounded-sm bg-[#0077B6] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#00A8E8] hover:text-[#0B1F33] dark:bg-[#00A8E8] dark:text-[#0B1F33] dark:hover:bg-[#64B5F6]"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export Catalog JSON</span>
          </button>
        </div>

        <div className="space-y-3">
          {DATA_SOURCES.map((src) => {
            const liveUrl = src.buildLiveUrl(activeLoc, activeBBox);
            return (
              <div
                key={src.id}
                className="rounded-sm border border-[#D0DCE5] bg-white p-4 dark:border-[#284D6E] dark:bg-[#10273D]"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-semibold text-[#0F172A] dark:text-white">
                        {src.layerName}
                      </h2>
                      <span className="font-mono text-[11px] text-[#0077B6] dark:text-[#00A8E8]">
                        {src.phaseWired}
                      </span>
                    </div>
                    <div className="mt-0.5 text-xs text-[#486581] dark:text-[#A6C0D6]">
                      {src.provider} — {src.role}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => copyText(src.id, liveUrl)}
                      className="flex items-center gap-1 rounded-sm border border-[#D0DCE5] px-2 py-1 text-[11px] font-medium text-[#0F172A] hover:bg-[#EAF0F5] dark:border-[#284D6E] dark:bg-[#071524] dark:text-[#E6F1F8] dark:hover:bg-[#183652]"
                    >
                      {copiedId === src.id ? (
                        <>
                          <Check className="h-3 w-3 text-[#1B8A5A]" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          <span>Copy URL</span>
                        </>
                      )}
                    </button>
                    <a
                      href={liveUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center gap-1 rounded-sm border border-[#D0DCE5] px-2 py-1 text-[11px] font-medium text-[#0F172A] hover:bg-[#EAF0F5] dark:border-[#284D6E] dark:bg-[#071524] dark:text-[#E6F1F8] dark:hover:bg-[#183652]"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>Open</span>
                    </a>
                  </div>
                </div>

                <div className="mt-3 overflow-x-auto rounded-sm border border-[#E2EBF2] bg-[#F8FAFC] px-2.5 py-1.5 font-mono text-[11px] text-[#0F172A] dark:border-[#284D6E] dark:bg-[#071524] dark:text-[#E6F1F8]">
                  {liveUrl}
                </div>

                <div className="mt-3 grid grid-cols-1 gap-3 text-xs md:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <div className="font-mono text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#8DA9C4]">
                      Format &amp; CRS
                    </div>
                    <div className="mt-0.5 text-[#0F172A] dark:text-[#E6F1F8]">
                      {src.format} · <span className="font-mono">{src.crs}</span>
                    </div>
                  </div>
                  <div>
                    <div className="font-mono text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#8DA9C4]">
                      Spatial Query Rules
                    </div>
                    <div className="mt-0.5 text-[#0F172A] dark:text-[#E6F1F8]">
                      {src.spatialParams}
                    </div>
                  </div>
                  <div>
                    <div className="font-mono text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#8DA9C4]">
                      Fields &amp; Sentinel Filters
                    </div>
                    <div className="mt-0.5 text-[#0F172A] dark:text-[#E6F1F8]">
                      {src.fieldsAndFiltering}
                    </div>
                  </div>
                  <div>
                    <div className="font-mono text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#8DA9C4]">
                      Fallback Behavior
                    </div>
                    <div className="mt-0.5 text-[#0F172A] dark:text-[#E6F1F8]">
                      {src.fallbackBehavior}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="rounded-sm border border-[#D0DCE5] bg-white p-4 dark:border-[#284D6E] dark:bg-[#10273D]">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-[#D97706]" />
            <h2 className="text-sm font-semibold text-[#0F172A] dark:text-white">
              Known GIS Nuances &amp; Engineering Trade-Offs
            </h2>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {KNOWN_GIS_LIMITATIONS.map((lim) => (
              <div
                key={lim.id}
                className="rounded-sm border border-[#E2EBF2] bg-[#F8FAFC] p-3 dark:border-[#284D6E] dark:bg-[#071524]"
              >
                <div className="text-xs font-semibold text-[#0F172A] dark:text-white">
                  {lim.title}
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-[#486581] dark:text-[#A6C0D6]">
                  {lim.detail}
                </p>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-sm border border-[#D0DCE5] bg-white p-4 dark:border-[#284D6E] dark:bg-[#10273D]">
          <h2 className="text-sm font-semibold text-[#0F172A] dark:text-white">
            Standardized Download &amp; Release Naming Scheme
          </h2>
          <p className="mt-1 font-mono text-[11px] text-[#0077B6] dark:text-[#00A8E8]">
            basinwatch_p&lt;phase&gt;_v&lt;major&gt;.&lt;minor&gt;.&lt;patch&gt;_&lt;artifact&gt;_&lt;scope-id&gt;_&lt;YYYYMMDDTHHmmZ&gt;.&lt;ext&gt;
          </p>
          <div className="mt-3 divide-y divide-[#EAF0F5] border-t border-[#EAF0F5] text-xs dark:divide-[#183652] dark:border-[#183652]">
            {exampleFilenames.map((row) => (
              <div
                key={row.label}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
              >
                <span className="text-[#486581] dark:text-[#A6C0D6]">{row.label}</span>
                <span className="font-mono text-[11px] text-[#0F172A] dark:text-[#E6F1F8]">
                  {row.filename}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

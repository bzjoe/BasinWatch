/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Download, ShieldCheck } from 'lucide-react';
import { APP_PHASE, APP_VERSION } from '../config/release';
import {
  buildAuditPayloadString,
  buildVerificationCode,
  sha256Hex,
} from '../lib/geoUtils';
import { buildDownloadFilename, triggerBlobDownload } from '../lib/naming';
import { RiverGauge, WatershedSnapshot } from '../types/hydrology';

interface AuditPreviewViewProps {
  snapshot: WatershedSnapshot | null;
  selectedGauge: RiverGauge | null;
}

export const AuditPreviewView: React.FC<AuditPreviewViewProps> = ({
  snapshot,
  selectedGauge,
}) => {
  const payloadString = snapshot ? buildAuditPayloadString(snapshot, selectedGauge) : null;
  const [shaHex, setShaHex] = useState<string>('');

  useEffect(() => {
    if (!payloadString) {
      setShaHex('');
      return;
    }
    let cancelled = false;
    sha256Hex(payloadString)
      .then((hex) => {
        if (!cancelled) setShaHex(hex);
      })
      .catch(() => {
        if (!cancelled) setShaHex('WEBCRYPTO-UNAVAILABLE');
      });
    return () => {
      cancelled = true;
    };
  }, [payloadString]);

  const verificationCode =
    snapshot && shaHex
      ? buildVerificationCode(snapshot.capturedAtIso, snapshot.watershed.huc8, shaHex)
      : null;

  const previewFilename =
    snapshot && verificationCode
      ? buildDownloadFilename(
          'dossier',
          verificationCode,
          'txt',
          new Date(snapshot.capturedAtIso),
        )
      : null;

  const downloadPreviewDossier = () => {
    if (!snapshot || !verificationCode || !previewFilename || !payloadString) return;
    const content = [
      `BASINWATCH DESKTOP — VERIFICATION DOSSIER PREVIEW (${APP_PHASE} · v${APP_VERSION})`,
      `Mode: ${snapshot.dataMode} (Full persistent ledger arrives in Phase 4 / p4 · v0.4.0)`,
      `Verification Code: ${verificationCode}`,
      `SHA-256 Digest: ${shaHex}`,
      `Export Filename: ${previewFilename}`,
      '',
      '1. GEOLOCATION & WBD',
      `   Target (EPSG:4326): ${snapshot.location.lat.toFixed(6)}, ${snapshot.location.lon.toFixed(6)}`,
      `   HUC-12: ${snapshot.watershed.huc12} — ${snapshot.watershed.name}`,
      `   HUC-8:  ${snapshot.watershed.huc8} — ${snapshot.watershed.huc8Name}`,
      `   Drainage Area: ${snapshot.watershed.areaSqKm.toFixed(2)} sq km (${snapshot.watershed.areaSqMi.toFixed(2)} sq mi)`,
      '',
      '2. SENSOR TELEMETRY & PRECIP',
      `   Routed Gauge: ${selectedGauge ? `USGS ${selectedGauge.siteCode} (${selectedGauge.distanceKm.toFixed(1)} km)` : 'UNGAUGED'}`,
      `   Observed Stage: ${selectedGauge?.currentStageFt != null ? `${selectedGauge.currentStageFt.toFixed(2)} ft` : 'N/A'}`,
      `   Threshold Source: ${selectedGauge?.thresholds.source ?? 'Synthetic Bankfull Estimate'}`,
      `   24h QPF Forecast: ${snapshot.calculation.totalForecastPrecip24hIn.toFixed(2)} in`,
      '',
      '3. HYDROLOGIC CALCULATION',
      `   NRCS Curve Number (CN): ${snapshot.calculation.curveNumber}`,
      `   Time of Concentration (Tc): ${snapshot.calculation.timeOfConcentrationHrs.toFixed(2)} hr`,
      `   Projected Peak Stage: ${snapshot.calculation.projectedPeakStageFt.toFixed(2)} ft`,
      `   Projected Risk Tier: ${snapshot.calculation.projectedRiskLevel}`,
      `   Confidence Score: ${snapshot.calculation.confidenceScorePct}%`,
      '',
      '4. CANONICAL SHA-256 PAYLOAD & NOTICE',
      `   ${payloadString}`,
      '   Independent tool notice: Not affiliated with or endorsed by NOAA, NWS, or USGS.',
    ].join('\n');
    triggerBlobDownload(content, previewFilename, 'text/plain;charset=utf-8');
  };

  return (
    <div className="h-full overflow-y-auto bg-[#F3F7FA] px-6 py-5 dark:bg-[#071524]">
      <div className="mx-auto max-w-4xl space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#D0DCE5] pb-4 dark:border-[#284D6E]">
          <div>
            <div className="font-mono text-[11px] uppercase tracking-wider text-[#0077B6] dark:text-[#00A8E8]">
              Phase 4 Preview (p4 · v0.4.0 Persistent Ledger Planned)
            </div>
            <h1 className="mt-1 text-xl font-semibold text-[#0F172A] dark:text-white">
              Insurance Audit Snapshot &amp; SHA-256 Digest Preview
            </h1>
            <p className="mt-1 text-xs text-[#486581] dark:text-[#A6C0D6]">
              Demonstrates the deterministic Web Crypto SHA-256 pipeline and Android-compatible
              pipe-delimited canonical payload.
            </p>
          </div>
          <button
            type="button"
            disabled={!snapshot || !previewFilename}
            onClick={downloadPreviewDossier}
            className="flex items-center gap-1.5 rounded-sm bg-[#0077B6] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#00A8E8] hover:text-[#0B1F33] disabled:cursor-not-allowed disabled:opacity-45 dark:bg-[#00A8E8] dark:text-[#0B1F33]"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Download Preview TXT</span>
          </button>
        </div>

        {!snapshot ? (
          <div className="rounded-sm border border-dashed border-[#D0DCE5] bg-white p-6 text-xs text-[#486581] dark:border-[#284D6E] dark:bg-[#10273D] dark:text-[#A6C0D6]">
            No basin snapshot is currently loaded. Return to <strong className="text-[#E6F1F8]">Map Portal</strong>{' '}
            and click any US location, search an address, or load an optional offline sample basin
            to preview its canonical SHA-256 digest and dossier file format.
          </div>
        ) : (
          <div className="rounded-sm border border-[#D0DCE5] bg-white p-4 dark:border-[#284D6E] dark:bg-[#10273D]">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A] dark:text-white">
              <ShieldCheck className="h-4 w-4 text-[#1B8A5A]" />
              <span>Generated Verification Code</span>
            </div>
            <div className="mt-2 font-mono text-lg font-semibold text-[#0077B6] dark:text-[#00A8E8]">
              {verificationCode}
            </div>

            <div className="mt-4 space-y-3">
              <div>
                <div className="font-mono text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#8DA9C4]">
                  Canonical Pipe-Delimited Payload
                </div>
                <div className="mt-1 overflow-x-auto rounded-sm border border-[#E2EBF2] bg-[#F8FAFC] px-3 py-2 font-mono text-[11px] text-[#0F172A] dark:border-[#284D6E] dark:bg-[#071524] dark:text-[#E6F1F8]">
                  {payloadString}
                </div>
              </div>

              <div>
                <div className="font-mono text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#8DA9C4]">
                  Web Crypto SHA-256 Digest
                </div>
                <div className="mt-1 break-all rounded-sm border border-[#E2EBF2] bg-[#F8FAFC] px-3 py-2 font-mono text-[11px] text-[#0F172A] dark:border-[#284D6E] dark:bg-[#071524] dark:text-[#E6F1F8]">
                  {shaHex}
                </div>
              </div>

              <div>
                <div className="font-mono text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#8DA9C4]">
                  Standardized Download Filename
                </div>
                <div className="mt-1 break-all rounded-sm border border-[#E2EBF2] bg-[#F8FAFC] px-3 py-2 font-mono text-[11px] text-[#0077B6] dark:border-[#284D6E] dark:bg-[#071524] dark:text-[#00A8E8]">
                  {previewFilename}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

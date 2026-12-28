/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Copy, Download, ExternalLink } from 'lucide-react';
import { QueryProvenanceRecord } from '../types/hydrology';
import { buildDownloadFilename, triggerBlobDownload } from '../lib/naming';

interface QueryProvenancePanelProps {
  queryLog: QueryProvenanceRecord[];
  scopeId: string;
  loading: boolean;
  onCopyUrl: (url: string, label: string) => void;
}

const STATUS_STYLE: Record<
  QueryProvenanceRecord['status'],
  { label: string; className: string }
> = {
  ok: {
    label: 'OK',
    className: 'border-[#1B8A5A]/50 bg-[#1B8A5A]/15 text-[#1B8A5A] dark:text-[#34D399]',
  },
  fallback: {
    label: 'FALLBACK',
    className: 'border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-400',
  },
  empty: {
    label: 'EMPTY',
    className: 'border-[#94A3B8]/40 bg-[#94A3B8]/10 text-[#486581] dark:text-[#A6C0D6]',
  },
  error: {
    label: 'ERROR',
    className: 'border-red-500/50 bg-red-500/15 text-red-700 dark:text-red-400',
  },
};

export const QueryProvenancePanel: React.FC<QueryProvenancePanelProps> = ({
  queryLog,
  scopeId,
  loading,
  onCopyUrl,
}) => {
  const counts = queryLog.reduce(
    (acc, q) => {
      acc[q.status] += 1;
      acc.totalMs += q.durationMs;
      return acc;
    },
    { ok: 0, fallback: 0, empty: 0, error: 0, totalMs: 0 },
  );

  const exportLogJson = () => {
    const filename = buildDownloadFilename('query-provenance', scopeId, 'json');
    const payload = {
      exportedAtIso: new Date().toISOString(),
      scopeId,
      requestCount: queryLog.length,
      summary: counts,
      requests: queryLog,
    };
    triggerBlobDownload(JSON.stringify(payload, null, 2), filename, 'application/json');
  };

  if (queryLog.length === 0) {
    return (
      <div className="flex h-full items-center justify-center text-xs text-[#64748B] dark:text-[#A6C0D6]">
        {loading
          ? 'Executing live federal endpoint requests…'
          : 'Click any point on the USGS Topo map or search an address to inspect live query URLs, HTTP status codes, latencies, and fallbacks.'}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px]">
        <div className="flex flex-wrap items-center gap-3 text-[#486581] dark:text-[#A6C0D6]">
          <span className="font-semibold text-[#0F172A] dark:text-[#E6F1F8]">
            {queryLog.length} requests
          </span>
          <span className="text-[#1B8A5A] dark:text-[#34D399]">OK {counts.ok}</span>
          {counts.fallback > 0 && (
            <span className="text-amber-700 dark:text-amber-400">
              Fallback {counts.fallback}
            </span>
          )}
          {counts.empty > 0 && <span>Empty {counts.empty}</span>}
          {counts.error > 0 && (
            <span className="text-red-700 dark:text-red-400">Error {counts.error}</span>
          )}
          <span>Max latency {Math.max(...queryLog.map((q) => q.durationMs))} ms</span>
        </div>

        <button
          type="button"
          onClick={exportLogJson}
          className="flex items-center gap-1 rounded-sm border border-[#284D6E] bg-[#132D46] px-2 py-0.5 text-[10px] font-medium text-[#E6F1F8] transition-colors hover:bg-[#183652]"
        >
          <Download className="h-3 w-3 text-[#00A8E8]" />
          <span>Export Provenance JSON</span>
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto rounded-sm border border-[#E2EBF2] dark:border-[#284D6E]">
        <table className="w-full border-collapse text-left font-mono text-[10px]">
          <thead className="sticky top-0 bg-[#F3F7FA] text-[#486581] dark:bg-[#0B1F33] dark:text-[#A6C0D6]">
            <tr>
              <th className="border-b border-[#E2EBF2] px-2 py-1 font-semibold dark:border-[#284D6E]">
                Status
              </th>
              <th className="border-b border-[#E2EBF2] px-2 py-1 font-semibold dark:border-[#284D6E]">
                Service
              </th>
              <th className="border-b border-[#E2EBF2] px-2 py-1 font-semibold dark:border-[#284D6E]">
                HTTP
              </th>
              <th className="border-b border-[#E2EBF2] px-2 py-1 font-semibold dark:border-[#284D6E]">
                ms
              </th>
              <th className="border-b border-[#E2EBF2] px-2 py-1 font-semibold dark:border-[#284D6E]">
                Recs
              </th>
              <th className="border-b border-[#E2EBF2] px-2 py-1 font-semibold dark:border-[#284D6E]">
                Note
              </th>
              <th className="border-b border-[#E2EBF2] px-2 py-1 text-right font-semibold dark:border-[#284D6E]">
                URL
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EAF0F5] dark:divide-[#183652]">
            {queryLog.map((q) => {
              const st = STATUS_STYLE[q.status];
              return (
                <tr key={q.id} className="hover:bg-[#F8FAFC] dark:hover:bg-[#0B1F33]/70">
                  <td className="px-2 py-1 whitespace-nowrap">
                    <span className={`inline-block rounded-sm border px-1.5 py-0.2 ${st.className}`}>
                      {st.label}
                    </span>
                  </td>
                  <td className="px-2 py-1 whitespace-nowrap text-[#0F172A] dark:text-[#E6F1F8]">
                    <div>{q.serviceLabel}</div>
                    <div className="text-[9px] text-[#64748B] dark:text-[#8DA9C4]">{q.provider}</div>
                  </td>
                  <td className="px-2 py-1 whitespace-nowrap tabular-nums text-[#486581] dark:text-[#A6C0D6]">
                    {q.httpStatus ?? '—'}
                  </td>
                  <td className="px-2 py-1 whitespace-nowrap tabular-nums text-[#486581] dark:text-[#A6C0D6]">
                    {q.durationMs}
                  </td>
                  <td className="px-2 py-1 whitespace-nowrap tabular-nums text-[#0F172A] dark:text-[#E6F1F8]">
                    {q.recordCount}
                  </td>
                  <td className="max-w-[340px] truncate px-2 py-1 text-[#486581] dark:text-[#A6C0D6]" title={q.note}>
                    {q.note}
                  </td>
                  <td className="px-2 py-1 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onCopyUrl(q.url, q.serviceLabel)}
                        title="Copy live query URL"
                        className="rounded-sm p-1 text-[#64748B] hover:bg-[#EAF0F5] hover:text-[#0F172A] dark:text-[#A6C0D6] dark:hover:bg-[#183652] dark:hover:text-white"
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                      <a
                        href={q.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Open raw JSON response in new tab"
                        className="rounded-sm p-1 text-[#0077B6] hover:bg-[#EAF0F5] dark:text-[#00A8E8] dark:hover:bg-[#183652]"
                      >
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};

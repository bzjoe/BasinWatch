/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Download, Filter } from 'lucide-react';
import { RISK_META, RiverGauge } from '../types/hydrology';

interface GaugeAttributeTableProps {
  gauges: RiverGauge[];
  selectedGaugeId: string | null;
  upstreamOriginLabel: string | null;
  upstreamOnly: boolean;
  onToggleUpstreamOnly: () => void;
  onSelectGauge: (siteCode: string) => void;
  onExportCsv: () => void;
}

type SortKey =
  | 'relation'
  | 'siteCode'
  | 'name'
  | 'distanceKm'
  | 'currentStageFt'
  | 'currentFlowCfs'
  | 'rateOfRiseFtPerHr'
  | 'officialPeak'
  | 'risk';

function getOfficialPeakFt(g: RiverGauge): number | null {
  if (!g.officialForecast || g.officialForecast.length === 0) return null;
  let peak: number | null = null;
  for (const pt of g.officialForecast) {
    if (pt.stageFt != null && (peak == null || pt.stageFt > peak)) {
      peak = pt.stageFt;
    }
  }
  return peak;
}

function getRelationRank(g: RiverGauge, selectedId: string | null): number {
  if (g.siteCode === selectedId) return 0;
  if (g.basinRelation === 'in-basin') return 1;
  if (g.isUpstream && g.upstreamRelation === 'mainstem') return 2;
  if (g.isUpstream && g.upstreamRelation === 'tributary') return 3;
  if (g.basinRelation === 'downstream-same-stream') return 4;
  return 5;
}

export const GaugeAttributeTable: React.FC<GaugeAttributeTableProps> = ({
  gauges,
  selectedGaugeId,
  upstreamOriginLabel,
  upstreamOnly,
  onToggleUpstreamOnly,
  onSelectGauge,
  onExportCsv,
}) => {
  const [sortKey, setSortKey] = useState<SortKey>('distanceKm');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const upstreamCount = useMemo(
    () => gauges.filter((g) => Boolean(g.isUpstream)).length,
    [gauges],
  );

  const visibleGauges = useMemo(() => {
    const filtered = upstreamOnly
      ? gauges.filter((g) => Boolean(g.isUpstream) || g.siteCode === selectedGaugeId)
      : gauges;

    const sorted = [...filtered].sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case 'relation':
          cmp = getRelationRank(a, selectedGaugeId) - getRelationRank(b, selectedGaugeId);
          break;
        case 'siteCode':
          cmp = a.siteCode.localeCompare(b.siteCode);
          break;
        case 'name':
          cmp = a.name.localeCompare(b.name);
          break;
        case 'distanceKm':
          cmp = a.distanceKm - b.distanceKm;
          break;
        case 'currentStageFt':
          cmp = (a.currentStageFt ?? -9999) - (b.currentStageFt ?? -9999);
          break;
        case 'currentFlowCfs':
          cmp = (a.currentFlowCfs ?? -9999) - (b.currentFlowCfs ?? -9999);
          break;
        case 'rateOfRiseFtPerHr':
          cmp = a.rateOfRiseFtPerHr - b.rateOfRiseFtPerHr;
          break;
        case 'officialPeak':
          cmp = (getOfficialPeakFt(a) ?? -9999) - (getOfficialPeakFt(b) ?? -9999);
          break;
        case 'risk':
          cmp = RISK_META[a.currentRisk].severityOrder - RISK_META[b.currentRisk].severityOrder;
          break;
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });

    return sorted;
  }, [gauges, upstreamOnly, selectedGaugeId, sortKey, sortDir]);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'currentStageFt' || key === 'currentFlowCfs' || key === 'officialPeak' || key === 'risk' ? 'desc' : 'asc');
    }
  };

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return null;
    return sortDir === 'asc' ? (
      <ArrowUp className="ml-0.5 inline h-2.5 w-2.5 text-[#00A8E8]" />
    ) : (
      <ArrowDown className="ml-0.5 inline h-2.5 w-2.5 text-[#00A8E8]" />
    );
  };

  if (gauges.length === 0) {
    return (
      <div className="flex h-full items-center justify-center text-xs text-[#64748B] dark:text-[#A6C0D6]">
        Click any point on the USGS Topo map or search an address to inspect nearby gauges.
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px]">
        <div className="flex flex-wrap items-center gap-2 text-[#486581] dark:text-[#A6C0D6]">
          <button
            type="button"
            onClick={onToggleUpstreamOnly}
            className={`flex items-center gap-1 rounded-sm border px-2 py-0.5 text-[10px] font-medium transition-colors ${
              upstreamOnly
                ? 'border-[#0284C7] bg-[#0284C7]/20 text-[#0284C7] dark:border-[#38BDF8] dark:text-[#38BDF8]'
                : 'border-[#D0DCE5] bg-white text-[#486581] hover:bg-[#F3F7FA] dark:border-[#284D6E] dark:bg-[#071524] dark:text-[#A6C0D6] dark:hover:bg-[#183652]'
            }`}
            title="Show only gauges upstream along the USGS NLDI/NHDPlus river network (plus active anchor gauge)"
          >
            <Filter className="h-2.5 w-2.5" />
            <span>{upstreamOnly ? `Upstream Only (${upstreamCount})` : `Filter Upstream (${upstreamCount})`}</span>
          </button>
          <span>
            Showing <strong className="text-[#0F172A] dark:text-[#E6F1F8]">{visibleGauges.length}</strong> of {gauges.length}
          </span>
          {upstreamOriginLabel && (
            <span className="text-[#64748B] dark:text-[#8DA9C4]">
              · NLDI trace from {upstreamOriginLabel}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onExportCsv}
          className="flex items-center gap-1 rounded-sm border border-[#284D6E] bg-[#132D46] px-2 py-0.5 text-[10px] font-medium text-[#E6F1F8] transition-colors hover:bg-[#183652]"
        >
          <Download className="h-3 w-3 text-[#00A8E8]" />
          <span>Export Gauges CSV</span>
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto rounded-sm border border-[#E2EBF2] dark:border-[#284D6E]">
        <table className="w-full border-collapse text-left font-mono text-[10px]">
          <thead className="sticky top-0 bg-[#F3F7FA] text-[#486581] dark:bg-[#0B1F33] dark:text-[#A6C0D6]">
            <tr>
              {(
                [
                  ['relation', 'Network'],
                  ['siteCode', 'Station'],
                  ['name', 'Name'],
                  ['distanceKm', 'Dist km'],
                  ['currentStageFt', 'Stage ft'],
                  ['currentFlowCfs', 'Flow cfs'],
                  ['rateOfRiseFtPerHr', 'dH/dt'],
                  ['officialPeak', 'RFC Peak'],
                  ['risk', 'Risk'],
                ] as Array<[SortKey, string]>
              ).map(([key, label]) => (
                <th
                  key={key}
                  onClick={() => handleSort(key)}
                  className="cursor-pointer select-none border-b border-[#E2EBF2] px-2 py-1 font-semibold whitespace-nowrap hover:text-[#0F172A] dark:border-[#284D6E] dark:hover:text-white"
                >
                  {label}
                  {renderSortIcon(key)}
                </th>
              ))}
              <th className="border-b border-[#E2EBF2] px-2 py-1 font-semibold whitespace-nowrap dark:border-[#284D6E]">
                Threshold Source
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EAF0F5] dark:divide-[#183652]">
            {visibleGauges.map((g) => {
              const isSelected = g.siteCode === selectedGaugeId;
              const peakFt = getOfficialPeakFt(g);
              const meta = RISK_META[g.currentRisk];
              const prefix = /^\d+$/.test(g.siteCode) ? 'USGS' : 'NWPS';
              const relationLabel =
                g.basinRelation === 'in-basin'
                  ? 'IN BASIN'
                  : g.isUpstream
                    ? g.upstreamRelation === 'mainstem'
                      ? 'UP · MAIN'
                      : 'UP · TRIB'
                    : g.basinRelation === 'downstream-same-stream'
                      ? 'DOWNSTREAM'
                      : g.basinRelation === 'out-of-basin'
                        ? 'OUT OF BASIN'
                        : isSelected
                          ? 'ANCHOR'
                          : 'NEARBY';
              const relationClass =
                g.basinRelation === 'in-basin'
                  ? 'border-[#1B8A5A]/60 bg-[#1B8A5A]/15 text-[#1B8A5A] dark:text-[#34D399]'
                  : g.isUpstream
                    ? g.upstreamRelation === 'mainstem'
                      ? 'border-[#0284C7]/60 bg-[#0284C7]/15 text-[#0284C7] dark:text-[#38BDF8]'
                      : 'border-indigo-500/50 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                    : g.basinRelation === 'downstream-same-stream'
                      ? 'border-[#0EA5E9]/50 bg-[#0EA5E9]/10 text-[#0284C7] dark:text-[#7DD3FC]'
                      : g.basinRelation === 'out-of-basin'
                        ? 'border-amber-500/60 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        : isSelected
                          ? 'border-[#00A8E8]/60 bg-[#00A8E8]/15 text-[#0077B6] dark:text-[#00A8E8]'
                          : 'border-[#94A3B8]/30 text-[#64748B] dark:text-[#8DA9C4]';

              return (
                <tr
                  key={g.siteCode}
                  onClick={() => onSelectGauge(g.siteCode)}
                  className={`cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-[#E0F2FE]/60 dark:bg-[#132D46]'
                      : 'hover:bg-[#F8FAFC] dark:hover:bg-[#0B1F33]/70'
                  }`}
                >
                  <td className="px-2 py-1 whitespace-nowrap">
                    <span className={`inline-block rounded-sm border px-1.5 py-0.2 text-[9px] font-semibold ${relationClass}`}>
                      {relationLabel}
                    </span>
                  </td>
                  <td className="px-2 py-1 whitespace-nowrap font-semibold text-[#0F172A] dark:text-[#E6F1F8]">
                    {prefix} {g.siteCode}
                    {g.nwpsLid && prefix === 'USGS' && (
                      <span className="ml-1 font-normal text-[#8DA9C4]">({g.nwpsLid})</span>
                    )}
                  </td>
                  <td className="max-w-[200px] truncate px-2 py-1 text-[#486581] dark:text-[#A6C0D6]" title={g.name}>
                    {g.name}
                  </td>
                  <td className="px-2 py-1 whitespace-nowrap tabular-nums">
                    {g.distanceKm.toFixed(1)}
                  </td>
                  <td className="px-2 py-1 whitespace-nowrap tabular-nums text-[#0F172A] dark:text-[#E6F1F8]">
                    {g.currentStageFt != null ? g.currentStageFt.toFixed(2) : 'N/A'}
                  </td>
                  <td className="px-2 py-1 whitespace-nowrap tabular-nums">
                    {g.currentFlowCfs != null ? g.currentFlowCfs.toLocaleString() : 'N/A'}
                  </td>
                  <td className="px-2 py-1 whitespace-nowrap tabular-nums">
                    {`${g.rateOfRiseFtPerHr >= 0 ? '+' : ''}${g.rateOfRiseFtPerHr.toFixed(2)}`}
                  </td>
                  <td className="px-2 py-1 whitespace-nowrap tabular-nums">
                    {peakFt != null ? (
                      <span className="font-semibold text-[#6D28D9] dark:text-[#A78BFA]">
                        {peakFt.toFixed(2)} ft{g.rfcAbbreviation ? ` (${g.rfcAbbreviation})` : ''}
                      </span>
                    ) : (
                      <span className="text-[#8DA9C4]">—</span>
                    )}
                  </td>
                  <td className="px-2 py-1 whitespace-nowrap font-semibold" style={{ color: meta.colorHex }}>
                    {meta.glyph} {meta.shortBadge}
                  </td>
                  <td className="max-w-[200px] truncate px-2 py-1 text-[#64748B] dark:text-[#8DA9C4]" title={g.thresholds.source}>
                    {g.thresholds.source}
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

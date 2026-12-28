/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { BellOff } from 'lucide-react';
import { FloodRiskLevel, RISK_META, WatershedSnapshot } from '../types/hydrology';

const TRIGGER_OPTIONS: FloodRiskLevel[] = [
  FloodRiskLevel.ACTION,
  FloodRiskLevel.MINOR,
  FloodRiskLevel.MODERATE,
  FloodRiskLevel.MAJOR,
];

interface AlertsHookViewProps {
  snapshot: WatershedSnapshot | null;
  minAlertTier: FloodRiskLevel;
  onChangeMinAlertTier: (tier: FloodRiskLevel) => void;
}

export const AlertsHookView: React.FC<AlertsHookViewProps> = ({
  snapshot,
  minAlertTier,
  onChangeMinAlertTier,
}) => {
  const currentRisk = snapshot?.calculation.projectedRiskLevel ?? null;
  const currentMeta = currentRisk ? RISK_META[currentRisk] : null;
  const thresholdMeta = RISK_META[minAlertTier];
  const wouldTrigger =
    currentMeta != null && currentMeta.severityOrder >= thresholdMeta.severityOrder;

  return (
    <div className="h-full overflow-y-auto bg-[#F3F7FA] px-6 py-5 dark:bg-[#071524]">
      <div className="mx-auto max-w-4xl space-y-5">
        <div className="border-b border-[#D0DCE5] pb-4 dark:border-[#284D6E]">
          <div className="font-mono text-[11px] uppercase tracking-wider text-[#0077B6] dark:text-[#00A8E8]">
            Alert-Capable Architecture · Delivery Deferred
          </div>
          <h1 className="mt-1 text-xl font-semibold text-[#0F172A] dark:text-white">
            Alert Threshold Evaluator &amp; Integration Hook
          </h1>
          <p className="mt-1 text-xs text-[#486581] dark:text-[#A6C0D6]">
            BasinWatch computes flood risk tiers and escalation rules deterministically so alerting
            can be wired cleanly later. Desktop push notifications and background polling are
            intentionally not implemented while local features are validated first.
          </p>
        </div>

        <div className="flex items-start gap-3 rounded-sm border border-[#D0DCE5] bg-white p-4 dark:border-[#284D6E] dark:bg-[#10273D]">
          <BellOff className="mt-0.5 h-4 w-4 shrink-0 text-[#486581] dark:text-[#A6C0D6]" />
          <div className="text-xs text-[#486581] dark:text-[#A6C0D6]">
            <span className="font-semibold text-[#0F172A] dark:text-white">
              Notification delivery disabled by design.
            </span>{' '}
            No browser notification permissions are requested, and no background timers run. Your
            selected trigger threshold is saved in local storage ready for future activation.
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="rounded-sm border border-[#D0DCE5] bg-white p-4 dark:border-[#284D6E] dark:bg-[#10273D]">
            <h2 className="text-sm font-semibold text-[#0F172A] dark:text-white">
              Minimum Trigger Tier (Saved Preference)
            </h2>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {TRIGGER_OPTIONS.map((tier) => {
                const meta = RISK_META[tier];
                const active = tier === minAlertTier;
                return (
                  <button
                    key={tier}
                    type="button"
                    onClick={() => onChangeMinAlertTier(tier)}
                    className={`rounded-sm border px-3 py-2 text-left font-mono text-xs transition-colors ${
                      active
                        ? 'border-[#00A8E8] bg-[#00A8E8] font-semibold text-[#0B1F33]'
                        : 'border-[#D0DCE5] bg-white text-[#0F172A] hover:bg-[#EAF0F5] dark:border-[#284D6E] dark:bg-[#071524] dark:text-[#E6F1F8] dark:hover:bg-[#183652]'
                    }`}
                  >
                    <span
                      style={{ color: active ? '#0B1F33' : meta.colorHex }}
                      className="mr-1.5"
                    >
                      {meta.glyph}
                    </span>
                    {meta.shortBadge}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-sm border border-[#D0DCE5] bg-white p-4 dark:border-[#284D6E] dark:bg-[#10273D]">
            <h2 className="text-sm font-semibold text-[#0F172A] dark:text-white">
              Live Hook Evaluation Result
            </h2>
            <div className="mt-3 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[#486581] dark:text-[#A6C0D6]">Projected Basin Risk</span>
                {currentMeta ? (
                  <span
                    className="font-mono font-semibold"
                    style={{ color: currentMeta.colorHex }}
                  >
                    {currentMeta.glyph} {currentMeta.shortBadge}
                  </span>
                ) : (
                  <span className="font-mono text-[#8DA9C4]">No basin loaded</span>
                )}
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#486581] dark:text-[#A6C0D6]">Configured Threshold</span>
                <span
                  className="font-mono font-semibold"
                  style={{ color: thresholdMeta.colorHex }}
                >
                  {thresholdMeta.glyph} {thresholdMeta.shortBadge}
                </span>
              </div>
              <div className="mt-2 border-t border-[#EAF0F5] pt-2 dark:border-[#183652]">
                <span className="font-mono text-[11px] font-semibold text-[#0F172A] dark:text-white">
                  Hook State:{' '}
                </span>
                {!currentMeta ? (
                  <span className="font-mono text-[11px] text-[#8DA9C4]">
                    IDLE (awaiting active watershed)
                  </span>
                ) : (
                  <span
                    className={`font-mono text-[11px] font-semibold ${
                      wouldTrigger ? 'text-[#D97706]' : 'text-[#1B8A5A]'
                    }`}
                  >
                    {wouldTrigger
                      ? 'WOULD DISPATCH (deferred — no notification sent)'
                      : 'BELOW THRESHOLD (suppressed)'}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-sm border border-[#D0DCE5] bg-white p-4 dark:border-[#284D6E] dark:bg-[#10273D]">
          <h2 className="text-sm font-semibold text-[#0F172A] dark:text-white">
            Active Bulletins in Current Snapshot ({snapshot?.activeNwsAlerts.length ?? 0})
          </h2>
          {!snapshot || snapshot.activeNwsAlerts.length === 0 ? (
            <p className="mt-2 text-xs text-[#486581] dark:text-[#A6C0D6]">
              No active hydrologic alerts loaded.
            </p>
          ) : (
            <div className="mt-3 space-y-2">
              {snapshot.activeNwsAlerts.map((alert) => (
                <div
                  key={alert.id}
                  className="rounded-sm border border-[#284D6E] bg-[#071524] p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[#D97706]">▲ {alert.event}</span>
                    <span className="font-mono text-[10px] text-[#8DA9C4]">
                      {alert.senderName}
                    </span>
                  </div>
                  <div className="mt-1 font-medium text-white">{alert.headline}</div>
                  <p className="mt-1 text-[11px] text-[#A6C0D6]">{alert.description}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

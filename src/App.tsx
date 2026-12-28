/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Crosshair,
  Download,
  ExternalLink,
  Layers,
  Loader2,
  MapPin,
  Moon,
  PanelLeftClose,
  PanelRightClose,
  RefreshCw,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import {
  APP_PHASE,
  APP_VERSION,
  APP_VERSION_LABEL,
  USGS_TOPO_NATIVE_MAX_ZOOM,
} from './config/release';
import {
  CatFimDisplayFilter,
  FloodRiskLevel,
  LatLon,
  LayerState,
  OverlayLayerId,
  PortalView,
  QueryProvenanceRecord,
  RISK_META,
  RUNOFF_PROFILES,
  RunoffProfile,
  TrayTab,
  WatershedSnapshot,
} from './types/hydrology';
import {
  BASIN_PRESETS,
  buildSnapshotFromPreset,
} from './data/sampleBasins';
import {
  analyzeCatFimAtPoint,
  buildCatFimGeoJson,
  buildFlowlinesGeoJson,
  buildGaugesCsv,
  buildHuc12GeoJson,
  buildHuc8GeoJson,
  buildHydrographCsv,
  buildSearchBBox,
} from './lib/geoUtils';
import { exportPortalGpkg } from './lib/gpkgBrowser';
import { buildDownloadFilename, triggerBinaryDownload, triggerBlobDownload } from './lib/naming';
import {
  fetchCatFimForGauge,
  fetchNwpsStageflowForGauge,
  loadLiveWatershedSnapshot,
  recalculateWatershedSnapshot,
} from './lib/hydroApiClient';
import { fetchGageStatsForStation } from './lib/streamStatsClient';
import { MapFitRequest, WatershedMap } from './components/WatershedMap';
import { HydrographChart } from './components/HydrographChart';
import { NwmHydrographChart } from './components/NwmHydrographChart';
import { DualDriverCard } from './components/DualDriverCard';
import { GaugeAttributeTable } from './components/GaugeAttributeTable';
import { DataCatalogView } from './components/DataCatalogView';
import { MethodologyView } from './components/MethodologyView';
import { AuditPreviewView } from './components/AuditPreviewView';
import { AlertsHookView } from './components/AlertsHookView';
import { QueryProvenancePanel } from './components/QueryProvenancePanel';

// Bumped key to v2 so default matches the Android Deep Navy dark palette immediately
const STORAGE_THEME_KEY = 'basinwatch_theme_v2';
const STORAGE_CN_KEY = 'basinwatch_runoff_profile_v1';
const STORAGE_ALERT_TIER_KEY = 'basinwatch_min_alert_tier_v1';

const DEFAULT_LAYERS: Record<OverlayLayerId, LayerState> = {
  basemap: { visible: true, opacity: 1 },
  streamGrid: { visible: false, opacity: 0.85 },
  huc8: { visible: false, opacity: 0.85 },
  bbox: { visible: true, opacity: 0.9 },
  huc12: { visible: true, opacity: 0.95 },
  nldiBasin: { visible: true, opacity: 0.85 },
  streamStatsBasin: { visible: true, opacity: 0.9 },
  catfim: { visible: true, opacity: 0.72 },
  flowlines: { visible: true, opacity: 0.95 },
  routing: { visible: true, opacity: 0.9 },
  gauges: { visible: true, opacity: 1 },
  target: { visible: true, opacity: 1 },
};

const NAV_ITEMS: Array<{ id: PortalView; label: string }> = [
  { id: 'portal', label: 'Map Portal' },
  { id: 'catalog', label: 'Data & Sources' },
  { id: 'methodology', label: 'Methodology' },
  { id: 'audit', label: 'Audit Preview' },
  { id: 'alerts', label: 'Alerts Hook' },
];

interface ValidationSite {
  id: string;
  name: string;
  lat: number;
  lon: number;
  subtitle: string;
}

const VALIDATION_SITES: ValidationSite[] = [
  {
    id: 'fourpole-creek',
    name: 'Fourpole Creek',
    lat: 38.40714,
    lon: -82.438555,
    subtitle: 'Huntington, WV · Ungauged NWM + backwater',
  },
  {
    id: 'piketon-oh',
    name: 'Piketon, OH',
    lat: 39.07049,
    lon: -83.014797,
    subtitle: 'Scioto River · Gauged RFC + CatFIM',
  },
  {
    id: 'shady-waters-campground',
    name: 'Shady Waters Campground',
    lat: 38.726352,
    lon: -82.187813,
    subtitle: 'Long Run-Ohio River · OH/WV · POPW2',
  },
];

function syncUrlCoords(lat: number | null, lon: number | null) {
  try {
    const url = new URL(window.location.href);
    if (lat != null && lon != null && Number.isFinite(lat) && Number.isFinite(lon)) {
      url.searchParams.set('lat', lat.toFixed(6));
      url.searchParams.set('lon', lon.toFixed(6));
    } else {
      url.searchParams.delete('lat');
      url.searchParams.delete('lon');
    }
    window.history.replaceState(null, '', url.toString());
  } catch {
    // Ignore history errors in restricted environments
  }
}

interface ActiveTarget {
  lat: number;
  lon: number;
  label: string;
  source: string;
}

export default function App() {
  // Default to the Deep Navy dark palette from the Android example
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_THEME_KEY);
      return saved ? saved === 'dark' : true;
    } catch {
      return true;
    }
  });

  const [profileId, setProfileId] = useState<RunoffProfile['id']>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_CN_KEY) as RunoffProfile['id'] | null;
      return RUNOFF_PROFILES.some((p) => p.id === saved)
        ? (saved as RunoffProfile['id'])
        : 'SUBURBAN_MIXED';
    } catch {
      return 'SUBURBAN_MIXED';
    }
  });

  const [minAlertTier, setMinAlertTier] = useState<FloodRiskLevel>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_ALERT_TIER_KEY) as FloodRiskLevel | null;
      return saved && saved in RISK_META ? saved : FloodRiskLevel.ACTION;
    } catch {
      return FloodRiskLevel.ACTION;
    }
  });

  // Clean startup: NO pre-selected point, NO pre-loaded demo basin data
  const [activeView, setActiveView] = useState<PortalView>('portal');
  const [target, setTarget] = useState<ActiveTarget | null>(null);
  const [demoPresetId, setDemoPresetId] = useState<string | null>(null);
  const [selectedGaugeId, setSelectedGaugeId] = useState<string | null>(null);
  const [layers, setLayers] = useState<Record<OverlayLayerId, LayerState>>(DEFAULT_LAYERS);
  const [fullResolutionHuc12, setFullResolutionHuc12] = useState<boolean>(false);
  const [catfimFilter, setCatfimFilter] = useState<CatFimDisplayFilter>('forecast');
  const [upstreamOnly, setUpstreamOnly] = useState<boolean>(false);
  const [showOutOfBasinVector, setShowOutOfBasinVector] = useState<boolean>(false);
  const [useAmcAdjustment, setUseAmcAdjustment] = useState<boolean>(true);
  const [showNearbyGaugeChart, setShowNearbyGaugeChart] = useState<boolean>(false);
  const [showLocalReachOnGauged, setShowLocalReachOnGauged] = useState<boolean>(false);
  const [inspectMode, setInspectMode] = useState<boolean>(false);
  const [leftOpen, setLeftOpen] = useState<boolean>(true);
  const [rightOpen, setRightOpen] = useState<boolean>(true);
  const [trayOpen, setTrayOpen] = useState<boolean>(false);
  const [trayTab, setTrayTab] = useState<TrayTab>('hydrograph');
  const [fitRequest, setFitRequest] = useState<MapFitRequest | null>(null);
  const [liveSnapshot, setLiveSnapshot] = useState<WatershedSnapshot | null>(null);
  const [queryLog, setQueryLog] = useState<QueryProvenanceRecord[]>([]);
  const [isLoadingLive, setIsLoadingLive] = useState<boolean>(false);
  const [isExportingGpkg, setIsExportingGpkg] = useState<boolean>(false);
  const [mapZoom, setMapZoom] = useState<number>(4.4);
  const [showDisclaimerModal, setShowDisclaimerModal] = useState<boolean>(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const liveAbortRef = useRef<AbortController | null>(null);
  const urlInitRef = useRef<boolean>(false);

  const [toast, setToast] = useState<string | null>(null);

  const activeProfile = useMemo(
    () => RUNOFF_PROFILES.find((p) => p.id === profileId) ?? RUNOFF_PROFILES[1],
    [profileId],
  );

  // Recalculate locally when switching gauges or Curve Number without re-hitting federal APIs
  const snapshot = useMemo(() => {
    if (demoPresetId) {
      const customTarget: LatLon | undefined = target
        ? { lat: target.lat, lon: target.lon }
        : undefined;
      return buildSnapshotFromPreset(demoPresetId, activeProfile, selectedGaugeId, customTarget);
    }
    if (liveSnapshot) {
      return recalculateWatershedSnapshot(
        liveSnapshot,
        selectedGaugeId,
        activeProfile,
        useAmcAdjustment,
      );
    }
    return null;
  }, [demoPresetId, liveSnapshot, activeProfile, selectedGaugeId, target, useAmcAdjustment]);

  const activeBBox = useMemo(() => {
    if (snapshot) return snapshot.searchBBox;
    if (target) return buildSearchBBox(target.lat, target.lon, 0.45);
    return null;
  }, [snapshot, target]);

  const selectedGauge = useMemo(
    () =>
      snapshot
        ? snapshot.nearbyGauges.find((g) => g.siteCode === snapshot.selectedGaugeId) ??
          snapshot.nearbyGauges[0] ??
          null
        : null,
    [snapshot],
  );

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem(STORAGE_THEME_KEY, darkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage errors
    }
  }, [darkMode]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_CN_KEY, profileId);
    } catch {
      // Ignore
    }
  }, [profileId]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_ALERT_TIER_KEY, minAlertTier);
    } catch {
      // Ignore
    }
  }, [minAlertTier]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2800);
  };

  const requestFit = (mode: MapFitRequest['mode']) => {
    setFitRequest((prev) => ({ mode, nonce: (prev?.nonce ?? 0) + 1 }));
  };

  useEffect(() => {
    return () => {
      liveAbortRef.current?.abort();
    };
  }, []);

  // Restore saved ?lat=...&lon=... URL location automatically on initial load
  useEffect(() => {
    if (urlInitRef.current) return;
    urlInitRef.current = true;
    try {
      const params = new URLSearchParams(window.location.search);
      const rawLat = params.get('lat');
      const rawLon = params.get('lon');
      if (rawLat == null || rawLon == null) return;
      const lat = Number(rawLat);
      const lon = Number(rawLon);
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lon) ||
        lat < -85 ||
        lat > 85 ||
        lon < -180 ||
        lon > 180
      ) {
        return;
      }
      const matched = VALIDATION_SITES.find(
        (s) => Math.abs(s.lat - lat) < 0.0002 && Math.abs(s.lon - lon) < 0.0002,
      );
      const label = matched
        ? matched.name
        : `Saved Point (${lat.toFixed(6)}, ${lon.toFixed(6)})`;
      const source = matched ? 'Validation Site' : 'Saved URL';
      setTarget({ lat, lon, label, source });
      setTimeout(() => requestFit('target'), 60);
      void runLiveQuery(lat, lon, label, source);
    } catch {
      // Ignore malformed query string
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const runLiveQuery = async (
    lat: number,
    lon: number,
    label: string,
    source: string,
  ) => {
    liveAbortRef.current?.abort();
    const controller = new AbortController();
    liveAbortRef.current = controller;

    setDemoPresetId(null);
    setLiveSnapshot(null);
    setSelectedGaugeId(null);
    setShowNearbyGaugeChart(false);
    setShowLocalReachOnGauged(false);
    setLiveError(null);
    setIsLoadingLive(true);
    setQueryLog([]);

    try {
      const result = await loadLiveWatershedSnapshot({
        location: { lat, lon },
        locationSourceLabel: source,
        runoffProfile: activeProfile,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;

      setLiveSnapshot(result.snapshot);
      setQueryLog(result.queryLog);
      setTrayOpen(true);
      setTrayTab((prev) => (prev === 'exports' ? 'hydrograph' : prev));

      const okCount = result.queryLog.filter((q) => q.status === 'ok').length;
      const errCount = result.queryLog.filter((q) => q.status === 'error').length;
      showToast(
        `Loaded ${result.snapshot.watershed.huc12} · ${result.snapshot.nearbyGauges.length} gauges (${okCount} OK${errCount > 0 ? `, ${errCount} err` : ''})`,
      );
    } catch (err) {
      if (controller.signal.aborted) return;
      const msg = err instanceof Error ? err.message : 'Unable to query live federal feeds.';
      setLiveError(msg);
      showToast(`Live query error: ${msg}`);
    } finally {
      if (!controller.signal.aborted) {
        setIsLoadingLive(false);
      }
    }
  };

  const handleSelectSearchLocation = (
    lat: number,
    lon: number,
    label: string,
    source: string,
  ) => {
    setTarget({ lat, lon, label, source });
    syncUrlCoords(lat, lon);
    setInspectMode(false);
    setActiveView('portal');
    setTimeout(() => requestFit('target'), 40);
    void runLiveQuery(lat, lon, label, source);
  };

  const handleInspectCoordinate = (lat: number, lon: number) => {
    const clampedLat = Math.max(-85, Math.min(85, lat));
    const clampedLon = Math.max(-180, Math.min(180, lon));
    const label = `Map Point (${clampedLat.toFixed(6)}, ${clampedLon.toFixed(6)})`;
    setTarget({
      lat: clampedLat,
      lon: clampedLon,
      label,
      source: 'OpenLayers Map Click',
    });
    syncUrlCoords(clampedLat, clampedLon);
    setInspectMode(false);
    void runLiveQuery(clampedLat, clampedLon, label, 'OpenLayers Map Click');
  };

  const handleSelectGauge = (code: string) => {
    setSelectedGaugeId(code);
    setShowNearbyGaugeChart(false);
    setShowLocalReachOnGauged(false);
    const label = /^\d+$/.test(code) ? `USGS ${code}` : `NWPS ${code}`;
    showToast(`Routed projections to ${label}`);

    // Lazily fetch 24h observed stageflow curve for NWPS gauges beyond the initial top 2
    if (!demoPresetId && liveSnapshot) {
      const targetGauge = liveSnapshot.nearbyGauges.find((g) => g.siteCode === code);
      if (targetGauge && targetGauge.nwpsLid && targetGauge.readings24h.length < 2) {
        void fetchNwpsStageflowForGauge(targetGauge.nwpsLid).then((res) => {
          setQueryLog((prev) => [...prev, res.logEntry]);
          if (res.readings24h.length === 0 && res.officialForecast.length === 0) return;
          setLiveSnapshot((prev) => {
            if (!prev) return prev;
            const updatedGauges = prev.nearbyGauges.map((g) => {
              if (g.siteCode !== code) return g;
              const lastPt = res.readings24h[res.readings24h.length - 1];
              return {
                ...g,
                readings24h: res.readings24h.length > 0 ? res.readings24h : g.readings24h,
                rateOfRiseFtPerHr: res.readings24h.length > 0 ? res.rateOfRiseFtPerHr : g.rateOfRiseFtPerHr,
                currentStageFt: lastPt?.stageFt ?? g.currentStageFt,
                currentFlowCfs: lastPt?.flowCfs ?? g.currentFlowCfs,
                lastObservationIso: lastPt?.timestampIso || g.lastObservationIso,
                forecastIssuedIso: res.forecastIssuedIso ?? g.forecastIssuedIso,
                officialForecast:
                  res.officialForecast.length > 0 ? res.officialForecast : g.officialForecast,
              };
            });
            return { ...prev, nearbyGauges: updatedGauges };
          });
        });
      }

      // Fetch NOAA Stage-Based CatFIM flood inundation polygons for newly selected NWPS gauge
      // (Note: NLDI flowlines intentionally stay anchored to the clicked target HUC-12 basin.)
      if (targetGauge?.nwpsLid) {
        const lid = targetGauge.nwpsLid;
        void fetchCatFimForGauge(lid).then((res) => {
          setQueryLog((prev) => [...prev, ...res.logEntries]);
          setLiveSnapshot((prev) => {
            if (!prev) return prev;
            return { ...prev, catfim: res.bundle };
          });
        });
      } else {
        setLiveSnapshot((prev) => (prev ? { ...prev, catfim: null } : prev));
      }

      // Fetch USGS GageStats 2.0 historical benchmarks for newly selected gauge
      if (targetGauge?.siteCode) {
        const sc = targetGauge.siteCode;
        void fetchGageStatsForStation(sc).then((res) => {
          setQueryLog((prev) => [...prev, res.logEntry]);
          setLiveSnapshot((prev) => {
            if (!prev) return prev;
            return { ...prev, gageStats: res.summary };
          });
        });
      } else {
        setLiveSnapshot((prev) => (prev ? { ...prev, gageStats: null } : prev));
      }
    }
  };

  const handleSnapToStreamGrid = () => {
    if (!target || !snapshot?.streamStats?.streamGridMapUrl) {
      showToast('StreamGrid raster layer is unavailable for this location.');
      return;
    }
    updateLayer('streamGrid', { visible: true });
    setInspectMode(true);
    requestFit('streamGridSnap');
    showToast(
      `StreamGrid (${snapshot.streamStats.stateCode ?? 'state'}) enabled — click the nearest blue stream cell to refine pour-point runoff.`,
    );
  };

  const handleRefreshLive = () => {
    if (!target || demoPresetId) return;
    void runLiveQuery(target.lat, target.lon, target.label, target.source);
  };

  const handleLoadDemoPreset = (presetId: string) => {
    const preset = BASIN_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    liveAbortRef.current?.abort();
    setIsLoadingLive(false);
    setLiveSnapshot(null);
    setLiveError(null);
    setQueryLog([]);
    setDemoPresetId(preset.id);
    setSelectedGaugeId(null);
    setShowNearbyGaugeChart(false);
    setShowLocalReachOnGauged(false);
    setTarget({
      lat: preset.location.lat,
      lon: preset.location.lon,
      label: preset.label,
      source: 'Optional Offline Sample',
    });
    setTrayOpen(true);
    setTrayTab('hydrograph');
    setTimeout(() => requestFit('watershed'), 40);
    showToast(`Loaded optional offline sample: ${preset.shortLabel}`);
  };

  const handleClearSelection = () => {
    liveAbortRef.current?.abort();
    setIsLoadingLive(false);
    setTarget(null);
    syncUrlCoords(null, null);
    setLiveSnapshot(null);
    setLiveError(null);
    setQueryLog([]);
    setDemoPresetId(null);
    setSelectedGaugeId(null);
    setTrayOpen(false);
    setInspectMode(false);
    requestFit('us');
    showToast('Cleared active target and returned to full US extent');
  };

  const handleCopyCoord = async () => {
    if (!target) return;
    const text = `${target.lat.toFixed(6)}, ${target.lon.toFixed(6)}`;
    try {
      await navigator.clipboard.writeText(text);
      showToast(`Copied EPSG:4326: ${text}`);
    } catch {
      showToast('Clipboard unavailable in this browser context.');
    }
  };

  const handleCopyUrl = async (url: string, label: string) => {
    try {
      await navigator.clipboard.writeText(url);
      showToast(`Copied ${label} URL`);
    } catch {
      showToast('Clipboard unavailable in this browser context.');
    }
  };

  const updateLayer = (id: OverlayLayerId, patch: Partial<LayerState>) => {
    setLayers((prev) => ({
      ...prev,
      [id]: { ...prev[id], ...patch },
    }));
  };

  const exportGpkgBundle = async () => {
    if (!snapshot) {
      showToast('Click a point on the map or search an address to load a basin first.');
      return;
    }
    if (isExportingGpkg) return;
    setIsExportingGpkg(true);
    try {
      const result = await exportPortalGpkg(snapshot, selectedGauge, {
        darkMode,
        fullResolutionHuc12,
        catfimFilter,
        upstreamOnly,
        showOutOfBasinVector,
        useAmcAdjustment,
        showNearbyGaugeChart,
        showLocalReachOnGauged,
        profileId,
        minAlertTier,
        layers,
      });
      triggerBinaryDownload(
        result.bytes,
        result.filename,
        'application/geopackage+sqlite3',
      );
      showToast(
        `Downloaded ${result.filename} (${result.activeCount} active, ${result.notUsedCount} NOT_USED)`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to build GeoPackage.';
      showToast(`GPKG export failed: ${message}`);
    } finally {
      setIsExportingGpkg(false);
    }
  };

  const exportHuc12GeoJson = () => {
    if (!snapshot) return;
    const filename = buildDownloadFilename('huc12', snapshot.watershed.huc12, 'geojson');
    const geojson = buildHuc12GeoJson(snapshot, fullResolutionHuc12);
    triggerBlobDownload(JSON.stringify(geojson, null, 2), filename, 'application/geo+json');
    showToast(`Downloaded ${filename}`);
  };

  const exportHuc8GeoJson = () => {
    if (!snapshot || !snapshot.watershed.huc8Boundary) {
      showToast('No HUC-8 sub-basin polygon available for this snapshot.');
      return;
    }
    const filename = buildDownloadFilename('huc8', snapshot.watershed.huc8, 'geojson');
    const geojson = buildHuc8GeoJson(snapshot);
    triggerBlobDownload(JSON.stringify(geojson, null, 2), filename, 'application/geo+json');
    showToast(`Downloaded ${filename}`);
  };

  const exportFlowlinesGeoJson = () => {
    if (!snapshot || !snapshot.upstreamFlowlines || snapshot.upstreamFlowlines.length === 0) {
      showToast('No upstream NLDI flowlines available for this location.');
      return;
    }
    const scope = selectedGauge?.siteCode ?? snapshot.watershed.huc12;
    const filename = buildDownloadFilename('flowlines-um', scope, 'geojson');
    const geojson = buildFlowlinesGeoJson(snapshot);
    triggerBlobDownload(JSON.stringify(geojson, null, 2), filename, 'application/geo+json');
    showToast(`Downloaded ${filename}`);
  };

  const exportCatFimGeoJson = () => {
    if (!snapshot?.catfim || snapshot.catfim.polygons.length === 0) {
      showToast('No NOAA CatFIM flood extent polygons available for this gauge.');
      return;
    }
    const scope = snapshot.catfim.ahpsLid || snapshot.watershed.huc12;
    const filename = buildDownloadFilename('catfim-fim', scope, 'geojson');
    const geojson = buildCatFimGeoJson(snapshot);
    triggerBlobDownload(JSON.stringify(geojson, null, 2), filename, 'application/geo+json');
    showToast(`Downloaded ${filename}`);
  };

  const exportGaugesCsv = () => {
    if (!snapshot || snapshot.nearbyGauges.length === 0) {
      showToast('No nearby gauges available to export.');
      return;
    }
    const filename = buildDownloadFilename('gauges', snapshot.watershed.huc12, 'csv');
    const csv = buildGaugesCsv(snapshot);
    triggerBlobDownload(csv, filename, 'text/csv;charset=utf-8');
    showToast(`Downloaded ${filename}`);
  };

  const exportHydrographCsv = () => {
    if (!snapshot) return;
    const scope = selectedGauge?.siteCode ?? snapshot.watershed.huc12;
    const filename = buildDownloadFilename('hydrograph-72h', scope, 'csv');
    const csv = buildHydrographCsv(snapshot);
    triggerBlobDownload(csv, filename, 'text/csv;charset=utf-8');
    showToast(`Downloaded ${filename}`);
  };

  const riskMeta = snapshot ? RISK_META[snapshot.calculation.projectedRiskLevel] : null;
  const calc = snapshot?.calculation ?? null;
  const catfimAnalysis = useMemo(
    () =>
      analyzeCatFimAtPoint(
        snapshot?.catfim,
        target ? { lat: target.lat, lon: target.lon } : null,
        selectedGauge?.currentStageFt ?? null,
        calc?.projectedPeakStageFt ?? null,
      ),
    [snapshot?.catfim, target, selectedGauge?.currentStageFt, calc?.projectedPeakStageFt],
  );
  const activeThresholds =
    selectedGauge?.thresholds ??
    (calc
      ? {
          actionFt: Number((calc.baselineStageFt + 2.5).toFixed(2)),
          minorFt: Number((calc.baselineStageFt + 4.3).toFixed(2)),
          moderateFt: Number((calc.baselineStageFt + 6.8).toFixed(2)),
          majorFt: Number((calc.baselineStageFt + 10.3).toFixed(2)),
          source: 'Hydraulic Bankfull Estimate (Small Watershed)',
        }
      : null);

  const overlayConfigs: Array<{
    id: Exclude<OverlayLayerId, 'basemap'>;
    label: string;
    detail: string;
    swatch: string;
  }> = [
    {
      id: 'huc12',
      label: 'HUC-12 Boundary',
      detail: snapshot
        ? fullResolutionHuc12 && snapshot.watershed.fullRings
          ? `${snapshot.watershed.fullRings.reduce((a, r) => a + r.length, 0)} raw pts`
          : `${snapshot.watershed.rings[0]?.length ?? 0} / ${snapshot.watershed.rawVertexCount} pts`
        : 'click map to query',
      swatch: snapshot?.watershed.isEstimatedFallback ? '#D97706' : '#00A8E8',
    },
    {
      id: 'streamStatsBasin',
      label: 'StreamStats Basin',
      detail: snapshot?.streamStats?.basin
        ? `${snapshot.streamStats.basin.areaSqMi.toFixed(2)} sq mi (${snapshot.streamStats.basin.stateCode})`
        : snapshot?.streamStats?.status === 'unsnapped'
          ? 'off stream grid — snap pin'
          : snapshot?.streamStats
            ? 'unavailable'
            : 'pour-point polygon',
      swatch: '#10B981',
    },
    {
      id: 'nldiBasin',
      label: 'Contributing Basin',
      detail: snapshot?.nldiBasin
        ? `${snapshot.nldiBasin.areaSqMi.toFixed(1)} sq mi (NLDI)`
        : snapshot
          ? 'none returned'
          : 'NHDPlus basin',
      swatch: '#0D9488',
    },
    {
      id: 'streamGrid',
      label: 'StreamGrid Snap Layer',
      detail: snapshot?.streamStats?.streamGridMapUrl
        ? layers.streamGrid.visible && mapZoom < 13.5
          ? `Zoom in (z14+) · ${snapshot.streamStats.stateCode ?? ''}`
          : `z14+ raster (${snapshot.streamStats.stateCode ?? 'state'})`
        : snapshot
          ? 'unavailable'
          : 'awaiting location',
      swatch: '#0284C7',
    },
    {
      id: 'huc8',
      label: 'HUC-8 Sub-Basin',
      detail: snapshot?.watershed.huc8Boundary
        ? `${snapshot.watershed.huc8} · ${snapshot.watershed.huc8Boundary.rings.reduce((a, r) => a + r.length, 0)} pts`
        : snapshot
          ? `${snapshot.watershed.huc8} (no geom)`
          : 'click map to query',
      swatch: '#6366F1',
    },
    {
      id: 'catfim',
      label: 'NOAA Flood Map (CatFIM)',
      detail: snapshot?.catfim
        ? snapshot.catfim.mapped && snapshot.catfim.polygons.length > 0
          ? catfimFilter === 'forecast'
            ? selectedGauge?.basinRelation === 'out-of-basin' || calc?.forecastSource === 'NOAA_NWM'
              ? `${snapshot.catfim.ahpsLid} · ref only (click All)`
              : catfimAnalysis?.peakReachedTier
                ? `${snapshot.catfim.ahpsLid} · fcst ≥ ${catfimAnalysis.peakReachedTier.category.toUpperCase()}`
                : `${snapshot.catfim.ahpsLid} · below Action`
            : `${snapshot.catfim.ahpsLid} · ${snapshot.catfim.polygons.length} static tiers · ±5 mi`
          : `unmapped: ${snapshot.catfim.status}`
        : selectedGauge?.nwpsLid
          ? 'checking catalog…'
          : 'no NWPS gauge',
      swatch: '#DC2626',
    },
    {
      id: 'flowlines',
      label: 'Basin Flowlines',
      detail: snapshot?.upstreamFlowlines
        ? (() => {
            const um = snapshot.upstreamFlowlines.filter((s) => s.networkType !== 'tributary').length;
            const ut = snapshot.upstreamFlowlines.length - um;
            return ut > 0
              ? `${snapshot.upstreamFlowlines.length} segs (${um} UM + ${ut} UT)`
              : `${snapshot.upstreamFlowlines.length} segs (target NLDI)`;
          })()
        : snapshot
          ? 'none returned'
          : 'NHDPlus trace',
      swatch: '#0284C7',
    },
    {
      id: 'bbox',
      label: 'Gauge Search BBox',
      detail: activeBBox
        ? `±${activeBBox.deltaDeg.toFixed(2)}°${activeBBox.expanded ? ' expanded' : ''}`
        : 'none selected',
      swatch: '#D97706',
    },
    {
      id: 'routing',
      label: 'Routing Vector',
      detail: selectedGauge
        ? selectedGauge.basinRelation === 'out-of-basin'
          ? `${selectedGauge.distanceKm.toFixed(1)} km · ${showOutOfBasinVector ? 'ref shown' : 'ref hidden'}`
          : `${selectedGauge.distanceKm.toFixed(1)} km`
        : 'none',
      swatch: selectedGauge?.basinRelation === 'out-of-basin' ? '#64748B' : '#64B5F6',
    },
    {
      id: 'gauges',
      label: 'USGS Gauges',
      detail: snapshot
        ? upstreamOnly
          ? `${snapshot.nearbyGauges.filter((g) => g.isUpstream).length} upstream / ${snapshot.nearbyGauges.length}`
          : `${snapshot.nearbyGauges.length} stations`
        : '0 loaded',
      swatch: riskMeta?.colorHex ?? '#1B8A5A',
    },
    {
      id: 'target',
      label: 'Target Pin',
      detail: target ? `${target.lat.toFixed(6)}, ${target.lon.toFixed(6)}` : 'not set',
      swatch: '#00A8E8',
    },
  ];

  // Fallback coordinate object used strictly by DataCatalog URL previews when no target is selected
  const catalogCoords: LatLon = target
    ? { lat: target.lat, lon: target.lon }
    : { lat: 39.8283, lon: -98.5795 };
  const catalogBBox = activeBBox ?? buildSearchBBox(catalogCoords.lat, catalogCoords.lon, 0.45);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#F3F7FA] text-[#0F172A] dark:bg-[#071524] dark:text-[#E6F1F8]">
      {/* 3-Zone Top Portal Ribbon (44px) — Android NavyDeep */}
      <header className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-[#284D6E] bg-[#0B1F33] px-3 text-[#E6F1F8]">
        <div className="flex shrink-0 items-center gap-2.5">
          <img
            src="./assets/aistudio/ic_basinwatch_fg_837587f2.png"
            alt="BasinWatch emblem"
            className="h-7 w-7 rounded-sm object-contain"
          />
          <div className="flex items-baseline gap-2">
            <span className="text-sm font-semibold tracking-tight whitespace-nowrap text-white">
              BasinWatch
            </span>
            <span className="font-mono text-[10px] text-[#00A8E8] whitespace-nowrap">
              {APP_VERSION_LABEL}
            </span>
          </div>
          {target && (
            <>
              <span className="hidden h-4 w-px bg-[#284D6E] xl:inline-block" />
              <span className="hidden max-w-[260px] truncate font-mono text-[10px] text-[#A6C0D6] tabular-nums xl:inline-block">
                {snapshot
                  ? `HUC-12 ${snapshot.watershed.huc12}`
                  : `${target.lat.toFixed(6)}, ${target.lon.toFixed(6)}`}
              </span>
            </>
          )}
        </div>

        <nav className="flex items-center gap-0.5 overflow-x-auto">
          {NAV_ITEMS.map((item) => {
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveView(item.id)}
                className={`rounded-sm px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-[#00A8E8] font-semibold text-[#0B1F33]'
                    : 'text-[#A6C0D6] hover:bg-[#132D46] hover:text-white'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setActiveView('portal');
              setInspectMode((prev) => !prev);
            }}
            className={`flex items-center gap-1.5 rounded-sm border px-2 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
              inspectMode
                ? 'border-[#00A8E8] bg-[#00A8E8] text-[#0B1F33]'
                : 'border-[#284D6E] bg-[#132D46] text-[#E6F1F8] hover:bg-[#183652]'
            }`}
            title="Click on the map to place a target point"
          >
            <Crosshair className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Inspect</span>
          </button>

          {target && (
            <button
              type="button"
              onClick={handleClearSelection}
              className="flex h-7 w-7 items-center justify-center rounded-sm border border-[#284D6E] bg-[#132D46] text-[#A6C0D6] transition-colors hover:bg-[#183652] hover:text-white"
              title="Clear active target"
              aria-label="Clear active target"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={() => void exportGpkgBundle()}
            disabled={!snapshot || isExportingGpkg}
            className="flex items-center gap-1.5 rounded-sm border border-[#284D6E] bg-[#132D46] px-2 py-1 text-[11px] font-medium text-[#E6F1F8] whitespace-nowrap transition-colors hover:bg-[#183652] disabled:cursor-not-allowed disabled:opacity-45"
            title={
              snapshot
                ? `Download ${buildDownloadFilename('portal-bundle', snapshot.watershed.huc12, 'gpkg')} (full GeoPackage w/ all 11 layers + 10 tables)`
                : 'Load a watershed snapshot to export GeoPackage'
            }
          >
            {isExportingGpkg ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span className="hidden md:inline">{isExportingGpkg ? 'Building…' : 'GPKG'}</span>
          </button>

          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            className="flex h-7 w-7 items-center justify-center rounded-sm border border-[#284D6E] bg-[#132D46] text-[#E6F1F8] transition-colors hover:bg-[#183652]"
            title={darkMode ? 'Switch to Light Lab Slate' : 'Switch to Deep Navy Observatory'}
            aria-label="Toggle color theme"
          >
            {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>
        </div>
      </header>

      {/* Compact Clickable Heading Disclaimer Banner */}
      <div className="flex h-6 shrink-0 items-center justify-center border-b border-amber-500/35 bg-[#12263A] px-3 text-[10px]">
        <button
          type="button"
          onClick={() => setShowDisclaimerModal(true)}
          className="flex min-w-0 items-center gap-1.5 font-mono text-[10px] text-amber-200 transition-colors hover:text-white"
          title="Click to read the full public screening notice & disclaimer"
        >
          <AlertTriangle className="h-3 w-3 shrink-0 text-amber-400" />
          <span className="hidden truncate sm:inline">
            Screening Tool Only · Not Official Flood Warnings · Not Affiliated with NOAA, NWS, or USGS
          </span>
          <span className="truncate sm:hidden">
            UNOFFICIAL · SCREENING ONLY — Follow NWS/local warnings
          </span>
          <span className="ml-1 shrink-0 rounded-sm border border-amber-400/45 bg-amber-400/10 px-1.5 py-0.2 text-[9px] font-semibold text-amber-300 hover:bg-amber-400/20">
            Full Notice
          </span>
        </button>
      </div>

      {/* Main Content Stage */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Map Portal View (kept mounted to preserve OpenLayers pan/zoom state) */}
        <div
          className={
            activeView === 'portal'
              ? 'flex min-h-0 flex-1 flex-col overflow-hidden'
              : 'hidden'
          }
        >
          <div className="relative flex min-h-0 flex-1 overflow-hidden">
            {/* Left GIS Rail */}
            {leftOpen ? (
              <aside className="flex w-[290px] shrink-0 flex-col border-r border-[#D0DCE5] bg-white dark:border-[#284D6E] dark:bg-[#10273D]">
                <div className="flex h-9 items-center justify-between border-b border-[#EAF0F5] px-3 dark:border-[#284D6E]">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#486581] dark:text-[#A6C0D6]">
                    <Layers className="h-3.5 w-3.5 text-[#00A8E8]" />
                    <span>Layers &amp; Demos</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setLeftOpen(false)}
                    className="rounded-sm p-1 text-[#64748B] hover:bg-[#EAF0F5] dark:text-[#A6C0D6] dark:hover:bg-[#183652]"
                    title="Collapse Layers rail"
                  >
                    <PanelLeftClose className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="flex-1 space-y-4 overflow-y-auto p-3">

                  {/* Exclusive Basemap */}
                  <section className="space-y-1.5">
                    <div className="font-mono text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#A6C0D6]">
                      Basemap (Exclusive)
                    </div>
                    <div className="rounded-sm border border-[#E2EBF2] bg-[#F8FAFC] p-2.5 dark:border-[#284D6E] dark:bg-[#071524]">
                      <div className="flex items-center justify-between gap-2">
                        <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
                          <input
                            type="checkbox"
                            checked={layers.basemap.visible}
                            onChange={(e) =>
                              updateLayer('basemap', { visible: e.target.checked })
                            }
                            className="accent-[#00A8E8]"
                          />
                          <span>USGS Topo</span>
                        </label>
                        <span className="font-mono text-[10px] text-[#00A8E8]">Free Zoom</span>
                      </div>
                      <div className="mt-2 flex items-center gap-2">
                        <span className="text-[10px] text-[#64748B] dark:text-[#A6C0D6]">
                          Opacity
                        </span>
                        <input
                          type="range"
                          min={0.15}
                          max={1}
                          step={0.05}
                          value={layers.basemap.opacity}
                          onChange={(e) =>
                            updateLayer('basemap', { opacity: Number(e.target.value) })
                          }
                          className="h-1 flex-1 accent-[#00A8E8]"
                        />
                        <span className="w-7 text-right font-mono text-[10px] tabular-nums">
                          {Math.round(layers.basemap.opacity * 100)}%
                        </span>
                      </div>
                      <p className="mt-1.5 text-[10px] leading-snug text-[#64748B] dark:text-[#8DA9C4]">
                        Native tiles through LOD {USGS_TOPO_NATIVE_MAX_ZOOM}; overscales smoothly
                        beyond with zero aerial imagery.
                      </p>
                    </div>
                  </section>

                  {/* Vector Overlays */}
                  <section className="space-y-2">
                    <div className="font-mono text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#A6C0D6]">
                      Operational Overlays
                    </div>
                    <div className="space-y-1.5">
                      {overlayConfigs.map((cfg) => {
                        const st = layers[cfg.id];
                        return (
                          <div
                            key={cfg.id}
                            className="rounded-sm border border-[#E2EBF2] px-2.5 py-2 dark:border-[#284D6E] dark:bg-[#0B1F33]/50"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2 text-xs font-medium">
                                <input
                                  type="checkbox"
                                  checked={st.visible}
                                  onChange={(e) =>
                                    updateLayer(cfg.id, { visible: e.target.checked })
                                  }
                                  className="shrink-0 cursor-pointer accent-[#00A8E8]"
                                  aria-label={`Toggle ${cfg.label} visibility`}
                                />
                                <span
                                  className="inline-block h-2.5 w-2.5 shrink-0 rounded-[1px]"
                                  style={{ backgroundColor: cfg.swatch }}
                                />
                                {(() => {
                                  const hasExtent =
                                    (cfg.id === 'huc12' && Boolean(snapshot)) ||
                                    (cfg.id === 'streamStatsBasin' && Boolean(snapshot?.streamStats?.basin?.rings.length)) ||
                                    (cfg.id === 'streamGrid' && Boolean(snapshot?.streamStats?.streamGridMapUrl && target)) ||
                                    (cfg.id === 'nldiBasin' && Boolean(snapshot?.nldiBasin?.rings.length)) ||
                                    (cfg.id === 'huc8' && Boolean(snapshot?.watershed.huc8Boundary)) ||
                                    (cfg.id === 'catfim' && Boolean(snapshot?.catfim?.polygons.length)) ||
                                    (cfg.id === 'flowlines' && Boolean(snapshot?.upstreamFlowlines?.length)) ||
                                    (cfg.id === 'bbox' && Boolean(activeBBox)) ||
                                    (cfg.id === 'routing' && Boolean(selectedGauge && target)) ||
                                    (cfg.id === 'gauges' && Boolean(snapshot?.nearbyGauges.length)) ||
                                    (cfg.id === 'target' && Boolean(target));
                                  const fitMode: MapFitRequest['mode'] =
                                    cfg.id === 'huc12'
                                      ? 'watershed'
                                      : cfg.id === 'streamGrid'
                                        ? 'streamGridSnap'
                                        : cfg.id;
                                  return (
                                    <button
                                      type="button"
                                      disabled={!hasExtent}
                                      onClick={() => {
                                        if (!st.visible) updateLayer(cfg.id, { visible: true });
                                        requestFit(fitMode);
                                      }}
                                      title={
                                        hasExtent
                                          ? `Zoom to ${cfg.label}`
                                          : `No ${cfg.label} features loaded yet`
                                      }
                                      className="truncate text-left transition-colors hover:text-[#0077B6] hover:underline disabled:cursor-default disabled:no-underline disabled:opacity-75 dark:hover:text-[#00A8E8]"
                                    >
                                      {cfg.label}
                                    </button>
                                  );
                                })()}
                              </div>
                            </div>
                            <div className="mt-1 flex items-center justify-between gap-2">
                              <span className="truncate font-mono text-[10px] text-[#64748B] dark:text-[#8DA9C4]">
                                {cfg.detail}
                              </span>
                              <input
                                type="range"
                                min={0.1}
                                max={1}
                                step={0.05}
                                value={st.opacity}
                                onChange={(e) =>
                                  updateLayer(cfg.id, { opacity: Number(e.target.value) })
                                }
                                className="h-1 w-20 shrink-0 accent-[#00A8E8]"
                                aria-label={`${cfg.label} opacity`}
                              />
                            </div>
                            {cfg.id === 'huc12' &&
                              snapshot?.watershed.fullRings &&
                              snapshot.watershed.fullRings.length > 0 && (
                                <div className="mt-1.5 flex items-center gap-1 border-t border-[#EAF0F5] pt-1.5 font-mono text-[9.5px] dark:border-[#1E3A56]">
                                  <span className="text-[#64748B] dark:text-[#8DA9C4]">
                                    Vertices:
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => setFullResolutionHuc12(false)}
                                    className={`rounded-sm border px-1.5 py-0.2 transition-colors ${
                                      !fullResolutionHuc12
                                        ? 'border-[#00A8E8] bg-[#00A8E8]/20 font-semibold text-[#0077B6] dark:text-[#00A8E8]'
                                        : 'border-[#D0DCE5] text-[#64748B] dark:border-[#284D6E] dark:text-[#8DA9C4]'
                                    }`}
                                  >
                                    Simplified
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setFullResolutionHuc12(true)}
                                    className={`rounded-sm border px-1.5 py-0.2 transition-colors ${
                                      fullResolutionHuc12
                                        ? 'border-[#00A8E8] bg-[#00A8E8]/20 font-semibold text-[#0077B6] dark:text-[#00A8E8]'
                                        : 'border-[#D0DCE5] text-[#64748B] dark:border-[#284D6E] dark:text-[#8DA9C4]'
                                    }`}
                                  >
                                    Full Raw
                                  </button>
                                </div>
                              )}
                            {cfg.id === 'routing' &&
                              selectedGauge?.basinRelation === 'out-of-basin' && (
                                <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-[#EAF0F5] pt-1.5 font-mono text-[9px] dark:border-[#1E3A56]">
                                  <span className="text-[#64748B] dark:text-[#8DA9C4]">
                                    Crosses land (backwater ref)
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => setShowOutOfBasinVector((prev) => !prev)}
                                    className={`rounded-sm border px-1.5 py-0.5 font-semibold transition-colors ${
                                      showOutOfBasinVector
                                        ? 'border-[#00A8E8] bg-[#00A8E8]/20 text-[#0077B6] dark:text-[#00A8E8]'
                                        : 'border-[#D0DCE5] text-[#64748B] dark:border-[#284D6E] dark:text-[#8DA9C4]'
                                    }`}
                                  >
                                    {showOutOfBasinVector ? 'Hide Line' : 'Show Line'}
                                  </button>
                                </div>
                              )}
                            {cfg.id === 'catfim' &&
                              snapshot?.catfim?.mapped &&
                              snapshot.catfim.polygons.length > 0 && (
                                <div className="mt-1.5 space-y-1.5 border-t border-[#EAF0F5] pt-1.5 font-mono text-[9px] dark:border-[#1E3A56]">
                                  <div className="text-[9px] leading-snug text-[#486581] dark:text-[#A6C0D6]">
                                    {catfimFilter === 'forecast'
                                      ? selectedGauge?.basinRelation === 'out-of-basin' || calc?.forecastSource === 'NOAA_NWM'
                                        ? 'Forecast mode: hidden (out-of-basin gauge) — click All for static reference'
                                        : 'Forecast mode: showing only tiers reached by projected peak'
                                      : 'Static reference thresholds (NOT live/forecast stage)'}
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1">
                                    {(
                                      [
                                        ['forecast', 'Fcst'],
                                        ['all', 'All'],
                                        ['action', 'Act'],
                                        ['minor', 'Min'],
                                        ['moderate', 'Mod'],
                                        ['major', 'Maj'],
                                        ['record', 'Rec'],
                                      ] as Array<[CatFimDisplayFilter, string]>
                                    ).map(([cat, shortLbl]) => {
                                      const isSpecial = cat === 'forecast' || cat === 'all';
                                      const matchPoly = isSpecial
                                        ? null
                                        : snapshot.catfim?.polygons.find((p) => p.category === cat);
                                      if (!isSpecial && !matchPoly) return null;
                                      const active = catfimFilter === cat;
                                      const stageLbl =
                                        matchPoly?.stageFt != null
                                          ? ` ${Number.isInteger(matchPoly.stageFt) ? matchPoly.stageFt : matchPoly.stageFt.toFixed(1)}ft`
                                          : '';
                                      const pinInside = Boolean(
                                        !isSpecial &&
                                          catfimAnalysis?.tiersContainingPin.some(
                                            (t) => t.category === cat,
                                          ),
                                      );
                                      return (
                                        <button
                                          key={cat}
                                          type="button"
                                          onClick={() => setCatfimFilter(cat)}
                                          className={`rounded-sm border px-1.5 py-0.5 transition-colors ${
                                            active
                                              ? 'border-[#00A8E8] bg-[#00A8E8]/20 font-semibold text-[#0077B6] dark:text-[#00A8E8]'
                                              : pinInside
                                                ? 'border-amber-500/70 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                                                : 'border-[#D0DCE5] text-[#64748B] dark:border-[#284D6E] dark:text-[#8DA9C4]'
                                          }`}
                                          title={
                                            cat === 'forecast'
                                              ? 'Show only CatFIM tiers reached by the projected peak stage'
                                              : cat === 'all'
                                                ? 'Show all static CatFIM threshold polygons as reference exposure'
                                                : `Static ${cat} threshold${stageLbl}${pinInside ? ' — your pinned point is INSIDE this zone' : ''}`
                                          }
                                        >
                                          {shortLbl}
                                          {stageLbl}
                                        </button>
                                      );
                                    })}
                                  </div>
                                  {catfimAnalysis && calc && (
                                    <div className="space-y-0.5 rounded-sm bg-[#F8FAFC] p-1.5 text-[9px] leading-snug dark:bg-[#071524]">
                                      <div>
                                        <span className="text-[#64748B] dark:text-[#8DA9C4]">
                                          Forecast:{' '}
                                        </span>
                                        {catfimAnalysis.peakReachedTier ? (
                                          <span className="font-semibold text-amber-600 dark:text-amber-400">
                                            Peak {calc.projectedPeakStageFt.toFixed(1)} ft reaches{' '}
                                            {catfimAnalysis.peakReachedTier.category.toUpperCase()} (
                                            {catfimAnalysis.peakReachedTier.stageFt} ft)
                                          </span>
                                        ) : (
                                          <span className="text-[#1B8A5A] dark:text-[#34D399]">
                                            Peak {calc.projectedPeakStageFt.toFixed(1)} ft below
                                            Action threshold
                                            {catfimFilter === 'forecast' ? ' — map clean' : ''}
                                          </span>
                                        )}
                                      </div>
                                      <div>
                                        <span className="text-[#64748B] dark:text-[#8DA9C4]">
                                          Your Pin:{' '}
                                        </span>
                                        {catfimAnalysis.lowestPinTier ? (
                                          <span
                                            className={
                                              catfimAnalysis.pinFloodedByPeak
                                                ? 'font-semibold text-red-600 dark:text-red-400'
                                                : 'text-amber-600 dark:text-amber-300'
                                            }
                                          >
                                            Inside {catfimAnalysis.lowestPinTier.category.toUpperCase()}
                                            {catfimAnalysis.lowestPinTier.stageFt != null
                                              ? ` (${catfimAnalysis.lowestPinTier.stageFt} ft)+`
                                              : ''}
                                            {catfimAnalysis.pinFloodedByPeak
                                              ? ' — peak reaches pin'
                                              : ' — dry at forecast peak'}
                                          </span>
                                        ) : (
                                          <span className="text-[#1B8A5A] dark:text-[#34D399]">
                                            Outside all mapped CatFIM tiers
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  )}
                                  <div className="text-[9px] text-[#64748B] dark:text-[#8DA9C4]">
                                    FIM v{snapshot.catfim.fimVersion ?? '?'} · HAND{' '}
                                    {snapshot.catfim.modelVersion ?? '?'}
                                    {snapshot.catfim.zeroDatumFt != null
                                      ? ` · zero ${snapshot.catfim.zeroDatumFt} ft ${snapshot.catfim.verticalDatum ?? ''}`
                                      : ''}
                                  </div>
                                </div>
                              )}
                          </div>
                        );
                      })}
                    </div>
                  </section>

                  {/* Reviewed Validation Locations */}
                  <section className="space-y-1.5 border-t border-[#EAF0F5] pt-3 dark:border-[#284D6E]">
                    <div className="font-mono text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#A6C0D6]">
                      Reviewed Validation Locations
                    </div>
                    <p className="text-[10px] leading-snug text-[#64748B] dark:text-[#8DA9C4]">
                      Reviewed validation locations queried live against USGS and NOAA feeds to
                      verify ungauged creek modeling (NWM/AMC), gauged RFC forecasts, CatFIM
                      filtering, and Ohio River backwater screening.
                    </p>
                    <div className="space-y-1 pt-1">
                      {VALIDATION_SITES.map((site) => {
                        const active = Boolean(
                          target &&
                            Math.abs(target.lat - site.lat) < 0.0002 &&
                            Math.abs(target.lon - site.lon) < 0.0002,
                        );
                        return (
                          <button
                            key={site.id}
                            type="button"
                            onClick={() =>
                              handleSelectSearchLocation(
                                site.lat,
                                site.lon,
                                site.name,
                                'Validation Site',
                              )
                            }
                            className={`w-full rounded-sm border px-2.5 py-1.5 text-left transition-colors ${
                              active
                                ? 'border-[#00A8E8] bg-[#132D46] text-white'
                                : 'border-[#E2EBF2] text-[#0F172A] hover:bg-[#F3F7FA] dark:border-[#284D6E] dark:bg-[#071524] dark:text-[#E6F1F8] dark:hover:bg-[#183652]'
                            }`}
                          >
                            <div className="text-[11px] font-semibold">{site.name}</div>
                            <div className="font-mono text-[9.5px] tabular-nums opacity-85">
                              {site.lat.toFixed(6)}, {site.lon.toFixed(6)}
                            </div>
                            <div className="text-[9.5px] text-[#64748B] dark:text-[#A6C0D6]">
                              {site.subtitle}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                </div>
              </aside>
            ) : (
              <button
                type="button"
                onClick={() => setLeftOpen(true)}
                className="flex w-7 shrink-0 items-center justify-center border-r border-[#D0DCE5] bg-white text-[#486581] hover:bg-[#EAF0F5] dark:border-[#284D6E] dark:bg-[#10273D] dark:text-[#A6C0D6] dark:hover:bg-[#183652]"
                title="Expand Layers rail"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            )}

            {/* Primary OpenLayers Map Stage */}
            <main className="relative min-w-0 flex-1">
              <WatershedMap
                targetLocation={target ? { lat: target.lat, lon: target.lon } : null}
                searchBBox={activeBBox}
                snapshot={snapshot}
                selectedGauge={selectedGauge}
                layers={layers}
                fullResolutionHuc12={fullResolutionHuc12}
                catfimFilter={catfimFilter}
                upstreamOnly={upstreamOnly}
                showOutOfBasinVector={showOutOfBasinVector}
                inspectMode={inspectMode}
                fitRequest={fitRequest}
                darkMode={darkMode}
                onSelectGauge={handleSelectGauge}
                onInspectCoordinate={handleInspectCoordinate}
                onSelectSearchLocation={handleSelectSearchLocation}
                onZoomChange={setMapZoom}
              />
            </main>

            {/* Right Attribute & Hydrology Rail */}
            {rightOpen ? (
              <aside className="flex w-[328px] shrink-0 flex-col border-l border-[#D0DCE5] bg-white dark:border-[#284D6E] dark:bg-[#10273D]">
                <div className="flex h-9 items-center justify-between border-b border-[#EAF0F5] px-3 dark:border-[#284D6E]">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#486581] dark:text-[#A6C0D6]">
                    Attributes &amp; Hydrology
                  </span>
                  <button
                    type="button"
                    onClick={() => setRightOpen(false)}
                    className="rounded-sm p-1 text-[#64748B] hover:bg-[#EAF0F5] dark:text-[#A6C0D6] dark:hover:bg-[#183652]"
                    title="Collapse Attributes rail"
                  >
                    <PanelRightClose className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="flex-1 space-y-4 overflow-y-auto p-3">
                  {/* EMPTY STATE — No target selected */}
                  {!target && (
                    <div className="space-y-3 rounded-sm border border-dashed border-[#D0DCE5] bg-[#F8FAFC] p-4 dark:border-[#284D6E] dark:bg-[#071524]">
                      <div className="flex items-center gap-2 text-xs font-semibold text-[#0F172A] dark:text-[#E6F1F8]">
                        <MapPin className="h-4 w-4 text-[#00A8E8]" />
                        <span>No location selected</span>
                      </div>
                      <p className="text-[11px] leading-relaxed text-[#486581] dark:text-[#A6C0D6]">
                        BasinWatch opens cleanly with no pre-loaded basin or existing telemetry.
                        Choose a point using any method:
                      </p>
                      <ul className="space-y-1.5 text-[11px] text-[#486581] dark:text-[#A6C0D6]">
                        <li>
                          • Click the Search button under <span className="font-mono">+ / −</span>{' '}
                          (top right) for an address or coordinates (e.g.{' '}
                          <span className="font-mono text-[#00A8E8]">38.9698, -77.1228</span>)
                        </li>
                        <li>• Drag to pan, scroll to zoom, and click anywhere on the USGS Topo map to place a point</li>
                      </ul>
                      <p className="border-t border-[#EAF0F5] pt-2 text-[10px] text-[#64748B] dark:border-[#183652] dark:text-[#8DA9C4]">
                        Clicking or searching immediately queries live USGS WBD, NLDI flowlines,
                        USGS OGC, NOAA NWPS, and NWS feeds (
                        <span className="font-mono text-[#00A8E8]">{APP_VERSION_LABEL}</span>).
                      </p>
                    </div>
                  )}

                  {/* TARGET PINNED WITHOUT SAMPLE DATA */}
                  {target && !snapshot && activeBBox && (
                    <div className="space-y-3">
                      <div className="rounded-sm border border-[#284D6E] bg-[#0B1F33] p-3 text-[#E6F1F8]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[10px] uppercase tracking-wider text-[#00A8E8]">
                            Target Pinned · {target.source}
                          </span>
                          <button
                            type="button"
                            onClick={handleCopyCoord}
                            className="flex items-center gap-1 text-[10px] text-[#64B5F6] hover:underline"
                          >
                            <Copy className="h-3 w-3" />
                            <span>Copy</span>
                          </button>
                        </div>
                        <div className="mt-1 text-xs font-semibold text-white">{target.label}</div>
                        <div className="mt-1 font-mono text-[11px] tabular-nums text-[#A6C0D6]">
                          EPSG:4326 {target.lat.toFixed(6)}, {target.lon.toFixed(6)}
                        </div>
                      </div>

                      <div className="rounded-sm border border-[#E2EBF2] bg-[#F8FAFC] p-3 text-[11px] dark:border-[#284D6E] dark:bg-[#071524]">
                        <div className="font-semibold text-[#0F172A] dark:text-[#E6F1F8]">
                          Prepared Query Extent (±{activeBBox.deltaDeg.toFixed(2)}° BBox)
                        </div>
                        <div className="mt-1.5 space-y-1 font-mono text-[10px] tabular-nums text-[#486581] dark:text-[#A6C0D6]">
                          <div>minLon: {activeBBox.minLon.toFixed(6)}</div>
                          <div>minLat: {activeBBox.minLat.toFixed(6)}</div>
                          <div>maxLon: {activeBBox.maxLon.toFixed(6)}</div>
                          <div>maxLat: {activeBBox.maxLat.toFixed(6)}</div>
                        </div>
                        <div className="mt-2.5 flex items-center gap-2 border-t border-[#EAF0F5] pt-2 text-[11px] dark:border-[#183652]">
                          {isLoadingLive ? (
                            <span className="flex items-center gap-1.5 font-mono text-[#0077B6] dark:text-[#00A8E8]">
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              Querying USGS WBD, NWIS, NWPS &amp; NWS…
                            </span>
                          ) : liveError ? (
                            <div className="w-full space-y-1.5">
                              <div className="text-red-600 dark:text-red-400">{liveError}</div>
                              <button
                                type="button"
                                onClick={handleRefreshLive}
                                className="flex items-center gap-1 rounded-sm bg-[#00A8E8] px-2 py-1 text-[10px] font-semibold text-[#0B1F33] hover:bg-[#64B5F6]"
                              >
                                <RefreshCw className="h-3 w-3" />
                                <span>Retry Live Query</span>
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={handleRefreshLive}
                              className="flex items-center gap-1 rounded-sm bg-[#00A8E8] px-2 py-1 text-[10px] font-semibold text-[#0B1F33] hover:bg-[#64B5F6]"
                            >
                              <RefreshCw className="h-3 w-3" />
                              <span>Fetch Live Federal Feeds</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* ACTIVE SNAPSHOT (LIVE FEDERAL OR OPTIONAL OFFLINE SAMPLE) */}
                  {snapshot && calc && riskMeta && (
                    <>
                      <div className="rounded-sm border border-[#E2EBF2] bg-[#F8FAFC] p-3 dark:border-[#284D6E] dark:bg-[#071524]">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="font-mono text-xs font-bold"
                            style={{ color: riskMeta.colorHex }}
                          >
                            {riskMeta.glyph} {riskMeta.shortBadge}
                          </span>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[11px] font-semibold tabular-nums text-[#486581] dark:text-[#A6C0D6]">
                              CONF {calc.confidenceScorePct}%
                            </span>
                            {snapshot.dataMode === 'live-federal' && (
                              <button
                                type="button"
                                onClick={handleRefreshLive}
                                disabled={isLoadingLive}
                                title="Re-query live USGS & NOAA feeds"
                                className="rounded-sm border border-[#284D6E] p-1 text-[#A6C0D6] hover:bg-[#183652] hover:text-white disabled:opacity-40"
                              >
                                <RefreshCw
                                  className={`h-3 w-3 ${isLoadingLive ? 'animate-spin' : ''}`}
                                />
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="mt-1 text-xs font-semibold text-[#0F172A] dark:text-white">
                          {snapshot.watershed.name}
                        </div>
                        <div className="mt-0.5 font-mono text-[10px] text-[#64748B] dark:text-[#A6C0D6]">
                          HUC-12 {snapshot.watershed.huc12} ·{' '}
                          {snapshot.watershed.areaSqMi.toFixed(1)} sq mi
                          {snapshot.watershed.isEstimatedFallback ? ' · Fallback' : ''}
                        </div>
                        <div className="mt-1 flex items-center justify-between gap-2 font-mono text-[9.5px] uppercase">
                          <span
                            className={
                              snapshot.dataMode === 'live-federal'
                                ? 'text-[#1B8A5A] dark:text-[#34D399]'
                                : 'text-amber-600 dark:text-amber-400'
                            }
                          >
                            {snapshot.dataMode === 'live-federal'
                              ? 'Live Federal Feeds'
                              : 'Optional Offline Sample'}
                          </span>
                          <span className="truncate text-[#64748B] dark:text-[#8DA9C4]">
                            {snapshot.precipSourceLabel}
                          </span>
                        </div>
                        <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-[#E2EBF2] pt-1.5 font-mono text-[9.5px] dark:border-[#1E3A56]">
                          <span
                            className={
                              calc.forecastSource === 'NOAA_RFC'
                                ? 'font-semibold text-[#6D28D9] dark:text-[#A78BFA]'
                                : calc.forecastSource === 'NOAA_NWM'
                                  ? 'font-semibold text-[#0D9488] dark:text-[#2DD4BF]'
                                  : 'text-amber-600 dark:text-amber-400'
                            }
                          >
                            {calc.forecastSourceLabel}
                          </span>
                          {calc.forecastSource === 'NOAA_RFC' && selectedGauge?.forecastIssuedIso && (
                            <span className="shrink-0 tabular-nums text-[#64748B] dark:text-[#8DA9C4]">
                              {selectedGauge.forecastIssuedIso.slice(5, 16).replace('T', ' ')}Z
                            </span>
                          )}
                          {calc.forecastSource === 'NOAA_NWM' && snapshot.nwmReach?.referenceTimeIso && (
                            <span className="shrink-0 tabular-nums text-[#64748B] dark:text-[#8DA9C4]">
                              {snapshot.nwmReach.referenceTimeIso.slice(5, 16).replace('T', ' ')}Z
                            </span>
                          )}
                        </div>
                      </div>

                      {selectedGauge &&
                      (selectedGauge.basinRelation === 'out-of-basin' ||
                        (calc.forecastSource === 'NOAA_RFC' && snapshot.nwmReach)) ? (
                        <DualDriverCard
                          snapshot={snapshot}
                          selectedGauge={selectedGauge}
                          showOutOfBasinVector={showOutOfBasinVector}
                          onToggleOutOfBasinVector={() =>
                            setShowOutOfBasinVector((prev) => !prev)
                          }
                          onInspectGaugeStage={
                            calc.forecastSource === 'NOAA_NWM'
                              ? () => {
                                  setShowNearbyGaugeChart(true);
                                  setTrayTab('hydrograph');
                                  setTrayOpen(true);
                                }
                              : undefined
                          }
                          onInspectLocalReach={
                            calc.forecastSource === 'NOAA_RFC' && snapshot.nwmReach
                              ? () => {
                                  setShowLocalReachOnGauged(true);
                                  setTrayTab('hydrograph');
                                  setTrayOpen(true);
                                }
                              : undefined
                          }
                        />
                      ) : (
                        calc.forecastSource === 'NOAA_NWM' && (
                          <div className="rounded-sm border border-[#0D9488]/60 bg-[#0D9488]/10 p-2.5 text-[10.5px] leading-snug text-[#0F766E] dark:border-[#2DD4BF]/40 dark:bg-[#042F2E]/50 dark:text-[#99F6E4]">
                            <div className="font-mono text-[9.5px] font-bold uppercase tracking-wider text-[#0D9488] dark:text-[#2DD4BF]">
                              Ungauged Basin · NOAA NWM Active
                            </div>
                            <p className="mt-1">
                              No live gauge in <strong>{snapshot.watershed.name}</strong> — actively modeling{' '}
                              <strong>{snapshot.nwmReach?.reachName || 'this reach'}</strong> via NOAA National
                              Water Model reach flow + live soil moisture (AMC) + TR-55.
                            </p>
                          </div>
                        )
                      )}
                      {snapshot.inBasinInactiveSites &&
                        snapshot.inBasinInactiveSites.length > 0 &&
                        (selectedGauge?.basinRelation === 'out-of-basin' ||
                          calc.forecastSource === 'NOAA_NWM') && (
                          <div className="rounded-sm border border-dashed border-[#94A3B8]/60 bg-[#F8FAFC] px-2.5 py-1.5 text-[9.5px] leading-snug text-[#475569] dark:border-[#475569] dark:bg-[#071524] dark:text-[#CBD5E1]">
                            {snapshot.inBasinInactiveSites.length} USGS stream station
                            {snapshot.inBasinInactiveSites.length > 1 ? 's exist' : ' exists'} inside
                            this basin without live 00065 stage telemetry (listed below).
                          </div>
                        )}

                      {/* 2x2 KPI Hairline Grid */}
                      {calc.forecastSource === 'NOAA_NWM' ? (
                        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-sm border border-[#D0DCE5] bg-[#D0DCE5] dark:border-[#284D6E] dark:bg-[#284D6E]">
                          <div className="bg-white p-2.5 dark:bg-[#071524]">
                            <div className="font-mono text-[9px] uppercase tracking-wider text-[#64748B] dark:text-[#A6C0D6]">
                              Reach Flow (NWM)
                            </div>
                            <div className="mt-0.5 flex items-baseline font-mono tabular-nums">
                              <span className="text-lg font-semibold text-[#0D9488] dark:text-[#2DD4BF]">
                                {calc.nwmCurrentFlowCfs != null
                                  ? calc.nwmCurrentFlowCfs < 100
                                    ? calc.nwmCurrentFlowCfs.toFixed(1)
                                    : Math.round(calc.nwmCurrentFlowCfs).toLocaleString()
                                  : 'N/A'}
                              </span>
                              <span className="ml-1 text-[10px] text-[#64748B] dark:text-[#8DA9C4]">
                                cfs
                              </span>
                            </div>
                            <div className="truncate font-mono text-[9.5px] text-[#486581] dark:text-[#A6C0D6]">
                              {snapshot.nwmReach?.reachName || 'NHDPlus reach'}
                            </div>
                          </div>

                          <div className="bg-white p-2.5 dark:bg-[#071524]">
                            <div className="font-mono text-[9px] uppercase tracking-wider text-[#64748B] dark:text-[#A6C0D6]">
                              18h NWM Peak
                            </div>
                            <div className="mt-0.5 flex items-baseline font-mono tabular-nums">
                              <span className="text-lg font-semibold text-[#6D28D9] dark:text-[#A78BFA]">
                                {calc.nwmPeakFlowCfs != null
                                  ? calc.nwmPeakFlowCfs < 100
                                    ? calc.nwmPeakFlowCfs.toFixed(1)
                                    : Math.round(calc.nwmPeakFlowCfs).toLocaleString()
                                  : 'N/A'}
                              </span>
                              <span className="ml-1 text-[10px] text-[#64748B] dark:text-[#8DA9C4]">
                                cfs
                              </span>
                            </div>
                            <div className="font-mono text-[9.5px] text-[#486581] tabular-nums dark:text-[#A6C0D6]">
                              {calc.nwmPeakTimeIso
                                ? `${calc.nwmPeakTimeIso.slice(5, 16).replace('T', ' ')}Z`
                                : 'Short-range 18h'}
                            </div>
                          </div>

                          <div className="bg-white p-2.5 dark:bg-[#071524]">
                            <div className="font-mono text-[9px] uppercase tracking-wider text-[#64748B] dark:text-[#A6C0D6]">
                              24h / 48h QPF
                            </div>
                            <div className="mt-0.5 flex items-baseline font-mono tabular-nums">
                              <span className="text-lg font-semibold">
                                {calc.totalForecastPrecip24hIn.toFixed(2)}
                              </span>
                              <span className="ml-1 text-[10px] text-[#64748B] dark:text-[#8DA9C4]">
                                in
                              </span>
                            </div>
                            <div className="font-mono text-[9.5px] text-[#486581] tabular-nums dark:text-[#A6C0D6]">
                              48h: {calc.totalForecastPrecip48hIn.toFixed(2)}"
                              {snapshot.antecedent
                                ? ` · 5d: ${snapshot.antecedent.past5dPrecipIn.toFixed(2)}"`
                                : ''}
                            </div>
                          </div>

                          <div className="bg-white p-2.5 dark:bg-[#071524]">
                            <div className="font-mono text-[9px] uppercase tracking-wider text-[#64748B] dark:text-[#A6C0D6]">
                              Peak Runoff (TR-55)
                            </div>
                            <div className="mt-0.5 flex items-baseline font-mono tabular-nums">
                              <span className="text-lg font-semibold">
                                {Math.round(calc.peakRunoffCfs).toLocaleString()}
                              </span>
                              <span className="ml-1 text-[10px] text-[#64748B] dark:text-[#8DA9C4]">
                                cfs
                              </span>
                            </div>
                            <div className="font-mono text-[9.5px] text-[#486581] tabular-nums dark:text-[#A6C0D6]">
                              Tc: {calc.timeOfConcentrationHrs.toFixed(1)}h · CN{' '}
                              {calc.effectiveCurveNumber ?? calc.curveNumber}
                            </div>
                            <div className="truncate font-mono text-[9px] text-[#0D9488] tabular-nums dark:text-[#2DD4BF]">
                              {calc.runoffAreaSource === 'STREAMSTATS_POURPOINT'
                                ? `${calc.watershedAreaSqMi.toFixed(2)} sq mi (StreamStats)`
                                : calc.runoffAreaSource === 'NLDI_REACH_BASIN'
                                  ? `${calc.watershedAreaSqMi.toFixed(2)} sq mi (NLDI reach)`
                                  : `${calc.watershedAreaSqMi.toFixed(1)} sq mi (HUC-12)`}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-sm border border-[#D0DCE5] bg-[#D0DCE5] dark:border-[#284D6E] dark:bg-[#284D6E]">
                          <div className="bg-white p-2.5 dark:bg-[#071524]">
                            <div className="font-mono text-[9px] uppercase tracking-wider text-[#64748B] dark:text-[#A6C0D6]">
                              Observed Stage
                            </div>
                            <div className="mt-0.5 flex items-baseline font-mono tabular-nums">
                              <span className="text-lg font-semibold">
                                {selectedGauge?.currentStageFt != null
                                  ? selectedGauge.currentStageFt.toFixed(2)
                                  : 'N/A'}
                              </span>
                              <span className="ml-1 text-[10px] text-[#64748B] dark:text-[#8DA9C4]">
                                ft
                              </span>
                            </div>
                            <div className="font-mono text-[10px] text-[#486581] tabular-nums dark:text-[#A6C0D6]">
                              dH/dt:{' '}
                              {selectedGauge
                                ? `${selectedGauge.rateOfRiseFtPerHr >= 0 ? '+' : ''}${selectedGauge.rateOfRiseFtPerHr.toFixed(2)} ft/hr`
                                : '—'}
                            </div>
                          </div>

                          <div className="bg-white p-2.5 dark:bg-[#071524]">
                            <div className="font-mono text-[9px] uppercase tracking-wider text-[#64748B] dark:text-[#A6C0D6]">
                              {calc.forecastSource === 'NOAA_RFC'
                                ? 'Official Peak'
                                : 'Projected Peak'}
                            </div>
                            <div className="mt-0.5 flex items-baseline font-mono tabular-nums">
                              <span
                                className="text-lg font-semibold"
                                style={{ color: riskMeta.colorHex }}
                              >
                                {calc.projectedPeakStageFt.toFixed(2)}
                              </span>
                              <span className="ml-1 text-[10px] text-[#64748B] dark:text-[#8DA9C4]">
                                ft
                              </span>
                            </div>
                            <div className="font-mono text-[10px] text-[#486581] tabular-nums dark:text-[#A6C0D6]">
                              Lead: +{calc.timeToPeakHrs.toFixed(0)} hr
                            </div>
                            {calc.forecastSource === 'NOAA_RFC' && (
                              <div className="font-mono text-[9.5px] text-[#64748B] tabular-nums dark:text-[#8DA9C4]">
                                TR-55 local: {calc.tr55PeakStageFt.toFixed(2)} ft
                              </div>
                            )}
                          </div>

                          <div className="bg-white p-2.5 dark:bg-[#071524]">
                            <div className="font-mono text-[9px] uppercase tracking-wider text-[#64748B] dark:text-[#A6C0D6]">
                              24h / 48h QPF
                            </div>
                            <div className="mt-0.5 flex items-baseline font-mono tabular-nums">
                              <span className="text-lg font-semibold">
                                {calc.totalForecastPrecip24hIn.toFixed(2)}
                              </span>
                              <span className="ml-1 text-[10px] text-[#64748B] dark:text-[#8DA9C4]">
                                in
                              </span>
                            </div>
                            <div className="font-mono text-[10px] text-[#486581] tabular-nums dark:text-[#A6C0D6]">
                              48h: {calc.totalForecastPrecip48hIn.toFixed(2)} in
                            </div>
                          </div>

                          <div className="bg-white p-2.5 dark:bg-[#071524]">
                            <div className="font-mono text-[9px] uppercase tracking-wider text-[#64748B] dark:text-[#A6C0D6]">
                              Peak Runoff
                            </div>
                            <div className="mt-0.5 flex items-baseline font-mono tabular-nums">
                              <span className="text-lg font-semibold">
                                {Math.round(calc.peakRunoffCfs).toLocaleString()}
                              </span>
                              <span className="ml-1 text-[10px] text-[#64748B] dark:text-[#8DA9C4]">
                                cfs
                              </span>
                            </div>
                            <div className="font-mono text-[10px] text-[#486581] tabular-nums dark:text-[#A6C0D6]">
                              Tc: {calc.timeOfConcentrationHrs.toFixed(1)}h · CN{' '}
                              {calc.effectiveCurveNumber ?? calc.curveNumber}
                            </div>
                            <div className="truncate font-mono text-[9px] text-[#64748B] tabular-nums dark:text-[#2DD4BF]">
                              {calc.runoffAreaSource === 'STREAMSTATS_POURPOINT'
                                ? `${calc.watershedAreaSqMi.toFixed(2)} sq mi (StreamStats)`
                                : calc.runoffAreaSource === 'NLDI_REACH_BASIN'
                                  ? `${calc.watershedAreaSqMi.toFixed(2)} sq mi (NLDI reach)`
                                  : `${calc.watershedAreaSqMi.toFixed(1)} sq mi (HUC-12)`}
                            </div>
                          </div>
                        </div>
                      )}

                      {/* StreamStats Pour-Point Status & Guided Snap Prompt */}
                      {snapshot.streamStats && (
                        <div
                          className={`rounded-sm border px-2.5 py-2 text-[10px] leading-snug ${
                            snapshot.streamStats.status === 'ok'
                              ? 'border-emerald-500/45 bg-emerald-500/10 text-emerald-900 dark:border-emerald-400/35 dark:bg-emerald-950/35 dark:text-emerald-200'
                              : snapshot.streamStats.status === 'unsnapped'
                                ? 'border-amber-500/50 bg-amber-500/10 text-amber-900 dark:border-amber-400/40 dark:bg-amber-950/35 dark:text-amber-200'
                                : 'border-[#D0DCE5] bg-[#F8FAFC] text-[#486581] dark:border-[#284D6E] dark:bg-[#071524] dark:text-[#8DA9C4]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[9.5px] font-semibold">
                              {snapshot.streamStats.status === 'ok'
                                ? `StreamStats Pour-Point (${snapshot.streamStats.stateCode}) · ${snapshot.streamStats.basin?.areaSqMi.toFixed(2)} sq mi`
                                : snapshot.streamStats.status === 'unsnapped'
                                  ? 'Pin is off the StreamStats channel grid'
                                  : `StreamStats (${snapshot.streamStats.stateCode ?? 'N/A'}) unavailable`}
                            </span>
                            {snapshot.streamStats.streamGridMapUrl && (
                              <button
                                type="button"
                                onClick={handleSnapToStreamGrid}
                                className="shrink-0 rounded-sm border border-current/35 bg-white/60 px-1.5 py-0.5 font-mono text-[9px] font-semibold hover:bg-white dark:bg-[#0B1F33]/60 dark:hover:bg-[#10273D]"
                              >
                                Snap to StreamGrid →
                              </button>
                            )}
                          </div>
                          {snapshot.streamStats.status === 'unsnapped' && (
                            <p className="mt-1 opacity-90">
                              Using{' '}
                              {calc.runoffAreaSource === 'NLDI_REACH_BASIN'
                                ? `NLDI reach basin (${calc.watershedAreaSqMi.toFixed(2)} sq mi)`
                                : `HUC-12 (${calc.watershedAreaSqMi.toFixed(1)} sq mi)`}
                              . Click Snap to zoom to z15 and pick the nearest blue stream cell.
                            </p>
                          )}
                        </div>
                      )}

                      {/* Curve Number selector */}
                      <section className="space-y-1.5">
                        <div className="flex items-center justify-between font-mono text-[10px]">
                          <span className="uppercase tracking-wider text-[#64748B] dark:text-[#A6C0D6]">
                            NRCS Curve Number
                          </span>
                          <span className="tabular-nums text-[#00A8E8]">
                            S={calc.intermediates.retentionSIn.toFixed(2)}" · Ia=
                            {calc.intermediates.initialAbstractionIn.toFixed(2)}"
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          {RUNOFF_PROFILES.map((p) => {
                            const active = p.id === profileId;
                            return (
                              <button
                                key={p.id}
                                type="button"
                                onClick={() => setProfileId(p.id)}
                                className={`rounded-sm border px-2 py-1.5 text-left transition-colors ${
                                  active
                                    ? 'border-[#00A8E8] bg-[#00A8E8] font-semibold text-[#0B1F33]'
                                    : 'border-[#D0DCE5] text-[#0F172A] hover:bg-[#F3F7FA] dark:border-[#284D6E] dark:bg-[#071524] dark:text-[#E6F1F8] dark:hover:bg-[#183652]'
                                }`}
                              >
                                <div className="flex items-center justify-between text-[11px]">
                                  <span>{p.shortLabel}</span>
                                  <span className="font-mono text-[10px] opacity-85">
                                    {p.curveNumber}
                                  </span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                        {snapshot.antecedent && (
                          <div className="rounded-sm border border-[#E2EBF2] bg-[#F8FAFC] p-2 font-mono text-[9.5px] dark:border-[#284D6E] dark:bg-[#071524]">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-[#0F172A] dark:text-[#E6F1F8]">
                                {snapshot.antecedent.amcClass.replace('_', ' ')} (
                                {snapshot.antecedent.amcClass === 'AMC_I'
                                  ? 'Dry'
                                  : snapshot.antecedent.amcClass === 'AMC_III'
                                    ? 'Wet'
                                    : 'Normal'}
                                ) · 5d {snapshot.antecedent.past5dPrecipIn.toFixed(2)}"
                              </span>
                              <button
                                type="button"
                                onClick={() => setUseAmcAdjustment((prev) => !prev)}
                                className={`rounded-sm border px-1.5 py-0.5 text-[8.5px] font-semibold transition-colors ${
                                  useAmcAdjustment
                                    ? 'border-[#0D9488] bg-[#0D9488]/15 text-[#0F766E] dark:border-[#2DD4BF] dark:text-[#2DD4BF]'
                                    : 'border-[#D0DCE5] text-[#64748B] dark:border-[#284D6E] dark:text-[#8DA9C4]'
                                }`}
                                title="Adjust NRCS TR-55 Curve Number using live 5-day rainfall & soil moisture"
                              >
                                Live AMC {useAmcAdjustment ? 'ON' : 'OFF'}
                              </button>
                            </div>
                            <div className="mt-1 flex items-center justify-between gap-2 text-[9px] text-[#64748B] tabular-nums dark:text-[#8DA9C4]">
                              <span>
                                Soil 0–1cm:{' '}
                                {snapshot.antecedent.surfaceSoilMoisture != null
                                  ? `${Math.round(snapshot.antecedent.surfaceSoilMoisture * 100)}%`
                                  : '—'}{' '}
                                · 9–27cm:{' '}
                                {snapshot.antecedent.rootZoneSoilMoisture != null
                                  ? `${Math.round(snapshot.antecedent.rootZoneSoilMoisture * 100)}%`
                                  : '—'}
                              </span>
                              <span>
                                {useAmcAdjustment &&
                                calc.effectiveCurveNumber != null &&
                                calc.effectiveCurveNumber !== calc.curveNumber
                                  ? `CN ${calc.curveNumber} → ${calc.effectiveCurveNumber}`
                                  : `CN ${calc.curveNumber}`}
                              </span>
                            </div>
                          </div>
                        )}
                      </section>

                      {/* WBD Attributes */}
                      <section className="space-y-1.5">
                        <div className="font-mono text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#A6C0D6]">
                          WBD Polygon Attributes
                        </div>
                        <div className="divide-y divide-[#EAF0F5] rounded-sm border border-[#E2EBF2] text-[11px] dark:divide-[#183652] dark:border-[#284D6E] dark:bg-[#071524]">
                          {[
                            ['huc8', `${snapshot.watershed.huc8} (${snapshot.watershed.states})`],
                            ['huc8Name', snapshot.watershed.huc8Name],
                            [
                              'area',
                              `${snapshot.watershed.areaSqKm.toFixed(2)} km² · ${snapshot.watershed.areaAcres.toLocaleString()} ac`,
                            ],
                            [
                              'centroid',
                              `${snapshot.watershed.centroid.lat.toFixed(6)}, ${snapshot.watershed.centroid.lon.toFixed(6)}`,
                            ],
                            [
                              'nwsGrid',
                              `${snapshot.nwsOffice ?? '—'} · ${snapshot.nwsGridpoint ?? '—'}`,
                            ],
                          ].map(([k, v]) => (
                            <div
                              key={k}
                              className="flex items-center justify-between gap-2 px-2.5 py-1.5"
                            >
                              <span className="font-mono text-[10px] text-[#64748B] dark:text-[#8DA9C4]">
                                {k}
                              </span>
                              <span className="truncate font-mono text-[10px] text-[#0F172A] tabular-nums dark:text-[#E6F1F8]">
                                {v}
                              </span>
                            </div>
                          ))}
                        </div>
                      </section>

                      {/* USGS GageStats 2.0 Historical Benchmarks */}
                      {snapshot.gageStats &&
                        (snapshot.gageStats.contdaSqMi != null ||
                          snapshot.gageStats.stats.length > 0) && (
                          <section className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                              <span className="uppercase tracking-wider text-[#64748B] dark:text-[#A6C0D6]">
                                GageStats 2.0 · {snapshot.gageStats.siteCode}
                              </span>
                              <span className="text-[9px] text-[#64748B] tabular-nums dark:text-[#8DA9C4]">
                                {snapshot.gageStats.totalStatsCount} stats
                                {snapshot.gageStats.isRegulated ? ' · regulated' : ''}
                              </span>
                            </div>
                            <div className="divide-y divide-[#EAF0F5] rounded-sm border border-[#E2EBF2] text-[10px] dark:divide-[#183652] dark:border-[#284D6E] dark:bg-[#071524]">
                              {snapshot.gageStats.contdaSqMi != null && (
                                <div className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                                  <span className="font-mono text-[#64748B] dark:text-[#8DA9C4]">
                                    CONTDA (Drainage Area)
                                  </span>
                                  <span className="font-mono font-semibold text-[#0F172A] tabular-nums dark:text-[#E6F1F8]">
                                    {snapshot.gageStats.contdaSqMi.toLocaleString()} sq mi
                                  </span>
                                </div>
                              )}
                              {snapshot.gageStats.stats.slice(0, 5).map((st, idx) => (
                                <div
                                  key={`${st.groupCode}-${st.code}-${idx}`}
                                  className="flex items-center justify-between gap-2 px-2.5 py-1.5"
                                  title={`${st.groupName}: ${st.name}${st.yearsOfRecord != null ? ` (${st.yearsOfRecord} yrs)` : ''}${st.citationTitle ? ` — ${st.citationTitle}` : ''}`}
                                >
                                  <span className="truncate font-mono text-[#64748B] dark:text-[#8DA9C4]">
                                    {st.name}
                                    {st.yearsOfRecord != null ? ` (${st.yearsOfRecord}y)` : ''}
                                  </span>
                                  <span className="shrink-0 font-mono font-semibold text-[#0F172A] tabular-nums dark:text-[#E6F1F8]">
                                    {st.value >= 100
                                      ? Math.round(st.value).toLocaleString()
                                      : st.value.toFixed(1)}{' '}
                                    <span className="font-normal text-[#64748B] dark:text-[#8DA9C4]">
                                      {st.unit === 'ft^3/s' ? 'cfs' : st.unit}
                                    </span>
                                  </span>
                                </div>
                              ))}
                            </div>
                          </section>
                        )}

                      {/* Nearby Gauges */}
                      <section className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                          <span className="uppercase tracking-wider text-[#64748B] dark:text-[#A6C0D6]">
                            Nearby Gauges ({snapshot.nearbyGauges.length})
                          </span>
                          {snapshot.nearbyGauges.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setUpstreamOnly((prev) => !prev)}
                              className={`rounded-sm border px-1.5 py-0.5 text-[9px] font-semibold transition-colors ${
                                upstreamOnly
                                  ? 'border-[#0284C7] bg-[#0284C7]/20 text-[#0284C7] dark:border-[#38BDF8] dark:text-[#38BDF8]'
                                  : 'border-[#D0DCE5] text-[#64748B] hover:bg-[#F3F7FA] dark:border-[#284D6E] dark:text-[#A6C0D6] dark:hover:bg-[#183652]'
                              }`}
                              title="Toggle upstream-only gauges along the NLDI/NHDPlus river network"
                            >
                              {upstreamOnly
                                ? `Upstream Only (${snapshot.nearbyGauges.filter((g) => g.isUpstream).length})`
                                : `Upstream (${snapshot.nearbyGauges.filter((g) => g.isUpstream).length})`}
                            </button>
                          )}
                        </div>
                        {snapshot.nearbyGauges.length === 0 ? (
                          <div className="rounded-sm border border-dashed border-[#D0DCE5] p-3 text-[11px] text-[#64748B] dark:border-[#284D6E] dark:text-[#A6C0D6]">
                            No active stations inside ±{snapshot.searchBBox.deltaDeg.toFixed(2)}°.
                            Using ungauged synthetic depth profile.
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            {snapshot.nearbyGauges
                              .filter(
                                (g) =>
                                  !upstreamOnly ||
                                  Boolean(g.isUpstream) ||
                                  g.siteCode === selectedGauge?.siteCode,
                              )
                              .map((g) => {
                                const isSelected = g.siteCode === selectedGauge?.siteCode;
                                const gMeta = RISK_META[g.currentRisk];
                                const prefix = /^\d+$/.test(g.siteCode) ? 'USGS' : 'NWPS';
                                return (
                                  <button
                                    key={g.siteCode}
                                    type="button"
                                    onClick={() => handleSelectGauge(g.siteCode)}
                                    className={`w-full rounded-sm border p-2 text-left transition-colors ${
                                      isSelected
                                        ? 'border-[#00A8E8] bg-[#132D46] text-white'
                                        : 'border-[#E2EBF2] hover:bg-[#F3F7FA] dark:border-[#284D6E] dark:bg-[#071524] dark:hover:bg-[#183652]'
                                    }`}
                                  >
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="font-mono text-[11px] font-semibold">
                                          {prefix} {g.siteCode}
                                          {g.nwpsLid && prefix === 'USGS' && (
                                            <span className="ml-1.5 text-[9.5px] font-normal text-[#8DA9C4]">
                                              ({g.nwpsLid})
                                            </span>
                                          )}
                                          {g.basinRelation === 'in-basin' && (
                                            <span className="ml-1.5 rounded-sm border border-[#1B8A5A]/60 bg-[#1B8A5A]/15 px-1 py-0 text-[8.5px] font-semibold text-[#1B8A5A] dark:text-[#34D399]">
                                              IN BASIN
                                            </span>
                                          )}
                                          {g.basinRelation !== 'in-basin' && g.isUpstream && (
                                            <span className="ml-1.5 rounded-sm border border-[#0284C7]/60 bg-[#0284C7]/15 px-1 py-0 text-[8.5px] font-semibold text-[#0284C7] dark:text-[#38BDF8]">
                                              {g.upstreamRelation === 'mainstem' ? 'UP·M' : 'UP·T'}
                                            </span>
                                          )}
                                          {g.basinRelation === 'downstream-same-stream' && (
                                            <span className="ml-1.5 rounded-sm border border-[#0EA5E9]/50 bg-[#0EA5E9]/10 px-1 py-0 text-[8.5px] font-semibold text-[#0284C7] dark:text-[#7DD3FC]">
                                              DOWN
                                            </span>
                                          )}
                                          {g.basinRelation === 'out-of-basin' && (
                                            <span className="ml-1.5 rounded-sm border border-amber-500/60 bg-amber-500/15 px-1 py-0 text-[8.5px] font-semibold text-amber-700 dark:text-amber-300">
                                              OUT
                                            </span>
                                          )}
                                        </span>
                                        <span
                                          className="font-mono text-[10px] font-semibold"
                                          style={{ color: gMeta.colorHex }}
                                        >
                                          {gMeta.glyph} {gMeta.shortBadge}
                                        </span>
                                      </div>
                                      <div className="mt-0.5 truncate text-[10px] text-[#486581] dark:text-[#A6C0D6]">
                                        {g.name}
                                      </div>
                                      <div className="mt-1 flex items-center justify-between font-mono text-[10px] tabular-nums">
                                        <span>
                                          {g.currentStageFt != null
                                            ? `${g.currentStageFt.toFixed(2)} ft`
                                            : 'N/A'}
                                        </span>
                                        <span>
                                          {g.currentFlowCfs != null
                                            ? `${g.currentFlowCfs.toLocaleString()} cfs`
                                            : 'N/A'}
                                        </span>
                                        <span className="text-[#8DA9C4]">
                                          {g.distanceKm.toFixed(1)} km
                                        </span>
                                      </div>
                                      <div className="mt-0.5 truncate text-[9.5px] text-[#64748B] dark:text-[#8DA9C4]">
                                        {g.thresholds.source}
                                      </div>
                                    </button>
                                  );
                                })}
                            </div>
                          )}

                          {snapshot.inBasinInactiveSites && snapshot.inBasinInactiveSites.length > 0 && (
                            <div className="mt-2.5 space-y-1.5 rounded-sm border border-dashed border-[#94A3B8]/60 bg-[#F8FAFC] p-2.5 dark:border-[#475569] dark:bg-[#071524]">
                              <div className="font-mono text-[9.5px] font-semibold uppercase tracking-wider text-[#475569] dark:text-[#CBD5E1]">
                                In-Basin Non-Live USGS Sites ({snapshot.inBasinInactiveSites.length})
                              </div>
                              <div className="space-y-1.5">
                                {snapshot.inBasinInactiveSites.map((s) => (
                                  <div
                                    key={s.siteCode}
                                    className="rounded-sm border border-[#E2EBF2] bg-white/70 p-1.5 text-[10px] dark:border-[#1E3A56] dark:bg-[#0B1F33]/60"
                                  >
                                    <div className="flex items-center justify-between gap-2 font-mono">
                                      <span className="font-semibold text-[#0F172A] dark:text-[#E6F1F8]">
                                        USGS {s.siteCode}
                                      </span>
                                      <span className="text-[9px] text-[#64748B] dark:text-[#8DA9C4]">
                                        {s.distanceKm.toFixed(1)} km
                                      </span>
                                    </div>
                                    <div className="truncate text-[9.5px] text-[#486581] dark:text-[#A6C0D6]">
                                      {s.name}
                                    </div>
                                    <div className="mt-0.5 font-mono text-[9px] text-amber-700 dark:text-amber-300">
                                      {s.statusLabel}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                      </section>
                    </>
                  )}
                </div>
              </aside>
            ) : (
              <button
                type="button"
                onClick={() => setRightOpen(true)}
                className="flex w-7 shrink-0 items-center justify-center border-l border-[#D0DCE5] bg-white text-[#486581] hover:bg-[#EAF0F5] dark:border-[#284D6E] dark:bg-[#10273D] dark:text-[#A6C0D6] dark:hover:bg-[#183652]"
                title="Expand Attributes rail"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
            )}
          </div>

          {/* Bottom Docked Tray */}
          <section className="shrink-0 border-t border-[#D0DCE5] bg-white dark:border-[#284D6E] dark:bg-[#10273D]">
            <div className="flex h-8 items-center justify-between border-b border-[#EAF0F5] px-3 dark:border-[#284D6E]">
              <div className="flex items-center gap-1">
                {(
                  [
                    [
                      'hydrograph',
                      calc?.forecastSource === 'NOAA_NWM'
                        ? 'Hydrograph (NWM Flow + QPF)'
                        : calc?.forecastSource === 'NOAA_RFC'
                          ? 'Hydrograph (Obs + RFC Fcst)'
                          : '72h Hydrograph',
                    ],
                    ['gauges', `Gauges (${snapshot?.nearbyGauges.length ?? 0})`],
                    ['alerts', `Active Bulletins (${snapshot?.activeNwsAlerts.length ?? 0})`],
                    ['provenance', `Query Log (${queryLog.length})`],
                    ['exports', `Exports & Naming (${APP_PHASE})`],
                  ] as Array<[TrayTab, string]>
                ).map(([id, label]) => {
                  const active = trayTab === id && trayOpen;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        setTrayTab(id);
                        setTrayOpen(true);
                      }}
                      className={`rounded-sm px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                        active
                          ? 'bg-[#EAF0F5] text-[#0B1F33] dark:bg-[#183652] dark:text-[#00A8E8]'
                          : 'text-[#486581] hover:bg-[#F3F7FA] dark:text-[#A6C0D6] dark:hover:bg-[#183652]/60'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => setTrayOpen((o) => !o)}
                className="rounded-sm p-1 text-[#64748B] hover:bg-[#EAF0F5] dark:text-[#A6C0D6] dark:hover:bg-[#183652]"
                title={trayOpen ? 'Collapse bottom tray' : 'Expand bottom tray'}
              >
                {trayOpen ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronUp className="h-3.5 w-3.5" />
                )}
              </button>
            </div>

            {trayOpen && (
              <div className="h-[196px] overflow-y-auto px-3 py-2">
                {trayTab === 'hydrograph' &&
                  (snapshot && activeThresholds ? (
                    (calc?.forecastSource === 'NOAA_NWM' &&
                      snapshot.nwmReach &&
                      !showNearbyGaugeChart) ||
                    (calc?.forecastSource === 'NOAA_RFC' &&
                      snapshot.nwmReach &&
                      showLocalReachOnGauged) ? (
                      <NwmHydrographChart
                        nwmReach={snapshot.nwmReach}
                        precipForecast={snapshot.precipForecast}
                        antecedent={snapshot.antecedent}
                        tr55PeakRunoffCfs={calc.peakRunoffCfs}
                        darkMode={darkMode}
                        onShowGaugeStage={
                          selectedGauge
                            ? () => {
                                if (calc.forecastSource === 'NOAA_NWM') {
                                  setShowNearbyGaugeChart(true);
                                } else {
                                  setShowLocalReachOnGauged(false);
                                }
                              }
                            : undefined
                        }
                        nearbyGaugeLabel={
                          selectedGauge
                            ? selectedGauge.nwpsLid || selectedGauge.siteCode
                            : null
                        }
                      />
                    ) : (
                      <div className="flex h-full flex-col">
                        {calc?.forecastSource === 'NOAA_NWM' &&
                          snapshot.nwmReach &&
                          showNearbyGaugeChart && (
                            <div className="mb-1 flex items-center justify-between font-mono text-[9.5px] text-amber-700 dark:text-amber-300">
                              <span>
                                Viewing nearby river reference stage (
                                {selectedGauge?.nwpsLid || selectedGauge?.siteCode}) — not local creek runoff.
                              </span>
                              <button
                                type="button"
                                onClick={() => setShowNearbyGaugeChart(false)}
                                className="rounded-sm border border-[#0D9488]/60 bg-[#0D9488]/10 px-1.5 py-0.5 font-semibold text-[#0F766E] hover:bg-[#0D9488]/20 dark:border-[#2DD4BF]/50 dark:text-[#2DD4BF]"
                              >
                                ← Back to NWM Reach Flow
                              </button>
                            </div>
                          )}
                        {calc?.forecastSource === 'NOAA_RFC' && snapshot.nwmReach && (
                          <div className="mb-1 flex items-center justify-between font-mono text-[9.5px] text-[#486581] dark:text-[#A6C0D6]">
                            <span>
                              TR-55 local area:{' '}
                              {calc.runoffAreaSource === 'NLDI_REACH_BASIN'
                                ? `${calc.watershedAreaSqMi.toFixed(2)} sq mi (${calc.runoffAreaLabel})`
                                : `${calc.watershedAreaSqMi.toFixed(1)} sq mi (${calc.runoffAreaLabel})`}
                            </span>
                            <button
                              type="button"
                              onClick={() => setShowLocalReachOnGauged(true)}
                              className="rounded-sm border border-[#0D9488]/50 bg-[#0D9488]/10 px-1.5 py-0.5 font-semibold text-[#0F766E] hover:bg-[#0D9488]/20 dark:border-[#2DD4BF]/40 dark:text-[#2DD4BF]"
                            >
                              View {snapshot.nwmReach.reachName} NWM Flow →
                            </button>
                          </div>
                        )}
                        <div className="min-h-0 flex-1">
                          <HydrographChart
                            timeline={snapshot.calculation.timeline}
                            thresholds={activeThresholds}
                            darkMode={darkMode}
                            forecastSourceLabel={calc?.forecastSourceLabel}
                            distanceKm={selectedGauge?.distanceKm ?? null}
                            channelDistanceKm={calc?.channelDistanceKm ?? null}
                            channelDistanceSource={calc?.channelDistanceSource}
                            peakEpochMillis={
                              calc?.officialPeakTimeIso
                                ? Date.parse(calc.officialPeakTimeIso)
                                : null
                            }
                            gaugeLabel={
                              selectedGauge
                                ? `${selectedGauge.nwpsLid || selectedGauge.siteCode}`
                                : null
                            }
                            outOfBasinNote={
                              selectedGauge?.basinRelation === 'out-of-basin'
                                ? `${selectedGauge.nwpsLid || selectedGauge.siteCode} (${selectedGauge.distanceKm.toFixed(1)} km) is outside ${snapshot.watershed.name} HUC-12 and its connected stream network. Stage and RFC forecast reflect that river, not local creek runoff.`
                                : null
                            }
                          />
                        </div>
                      </div>
                    )
                  ) : (
                    <div className="flex h-full items-center justify-center text-xs text-[#64748B] dark:text-[#A6C0D6]">
                      {isLoadingLive
                        ? 'Loading live USGS/NOAA hydrograph series…'
                        : 'Click any point on the USGS Topo map or search an address to plot a live 72h hydrograph.'}
                    </div>
                  ))}

                {trayTab === 'gauges' && (
                  <GaugeAttributeTable
                    gauges={snapshot?.nearbyGauges ?? []}
                    selectedGaugeId={selectedGauge?.siteCode ?? null}
                    upstreamOriginLabel={snapshot?.upstreamOriginLabel ?? null}
                    upstreamOnly={upstreamOnly}
                    onToggleUpstreamOnly={() => setUpstreamOnly((prev) => !prev)}
                    onSelectGauge={handleSelectGauge}
                    onExportCsv={exportGaugesCsv}
                  />
                )}

                {trayTab === 'alerts' && (
                  <div className="space-y-2">
                    {!snapshot || snapshot.activeNwsAlerts.length === 0 ? (
                      <div className="py-6 text-center text-xs text-[#64748B] dark:text-[#A6C0D6]">
                        {snapshot
                          ? 'No active hydrologic or severe storm NWS bulletins for this point.'
                          : 'Click any point on the map or search an address to check live NOAA NWS bulletins.'}
                      </div>
                    ) : (
                      snapshot.activeNwsAlerts.map((a) => (
                        <div
                          key={a.id}
                          className="rounded-sm border border-[#284D6E] bg-[#071524] p-3 text-xs text-[#E6F1F8]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-semibold text-[#D97706]">
                              ▲ {a.event}
                            </span>
                            <span className="font-mono text-[10px] text-[#8DA9C4]">
                              {a.senderName}
                            </span>
                          </div>
                          <div className="mt-1 font-medium">{a.headline}</div>
                          <p className="mt-1 text-[11px] text-[#A6C0D6]">{a.description}</p>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {trayTab === 'provenance' && (
                  <QueryProvenancePanel
                    queryLog={queryLog}
                    scopeId={snapshot?.watershed.huc12 ?? 'point-query'}
                    loading={isLoadingLive}
                    onCopyUrl={handleCopyUrl}
                  />
                )}

                {trayTab === 'exports' && (
                  <div className="grid grid-cols-1 gap-2.5 md:grid-cols-3 lg:grid-cols-5">
                    <div className="rounded-sm border border-[#E2EBF2] bg-[#F8FAFC] p-2.5 dark:border-[#284D6E] dark:bg-[#071524]">
                      <div className="text-[11px] font-semibold">Portal Bundle (GPKG)</div>
                      <p className="mt-0.5 text-[10px] text-[#64748B] dark:text-[#8DA9C4]">
                        11 spatial layers + 10 portal tables (incl. StreamStats, GageStats &amp; CatFIM).
                      </p>
                      <button
                        type="button"
                        onClick={() => void exportGpkgBundle()}
                        disabled={!snapshot || isExportingGpkg}
                        className="mt-2 flex items-center gap-1 rounded-sm bg-[#00A8E8] px-2 py-1 text-[10px] font-semibold text-[#0B1F33] hover:bg-[#64B5F6] disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        {isExportingGpkg ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Download className="h-3 w-3" />
                        )}
                        <span>{isExportingGpkg ? 'Building GPKG…' : 'Download GPKG'}</span>
                      </button>
                    </div>

                    <div className="rounded-sm border border-[#E2EBF2] bg-[#F8FAFC] p-2.5 dark:border-[#284D6E] dark:bg-[#071524]">
                      <div className="text-[11px] font-semibold">HUC-12 / HUC-8 GeoJSON</div>
                      <p className="mt-0.5 text-[10px] text-[#64748B] dark:text-[#8DA9C4]">
                        {fullResolutionHuc12 ? 'Full raw' : 'Simplified'} HUC-12 or sub-basin.
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={exportHuc12GeoJson}
                          disabled={!snapshot}
                          className="flex items-center gap-1 rounded-sm border border-[#284D6E] bg-[#132D46] px-2 py-1 text-[10px] font-medium text-[#E6F1F8] hover:bg-[#183652] disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          <Download className="h-2.5 w-2.5 text-[#00A8E8]" />
                          <span>HUC-12</span>
                        </button>
                        <button
                          type="button"
                          onClick={exportHuc8GeoJson}
                          disabled={!snapshot?.watershed.huc8Boundary}
                          className="flex items-center gap-1 rounded-sm border border-[#284D6E] bg-[#132D46] px-2 py-1 text-[10px] font-medium text-[#E6F1F8] hover:bg-[#183652] disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          <Download className="h-2.5 w-2.5 text-[#818CF8]" />
                          <span>HUC-8</span>
                        </button>
                      </div>
                    </div>

                    <div className="rounded-sm border border-[#E2EBF2] bg-[#F8FAFC] p-2.5 dark:border-[#284D6E] dark:bg-[#071524]">
                      <div className="text-[11px] font-semibold">Flowlines / CatFIM</div>
                      <p className="mt-0.5 text-[10px] text-[#64748B] dark:text-[#8DA9C4]">
                        {snapshot?.upstreamFlowlines?.length ?? 0} NLDI segs ·{' '}
                        {snapshot?.catfim?.polygons.length ?? 0} CatFIM tiers.
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={exportFlowlinesGeoJson}
                          disabled={!snapshot?.upstreamFlowlines?.length}
                          className="flex items-center gap-1 rounded-sm border border-[#284D6E] bg-[#132D46] px-2 py-1 text-[10px] font-medium text-[#E6F1F8] hover:bg-[#183652] disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          <Download className="h-2.5 w-2.5 text-[#38BDF8]" />
                          <span>Flowlines</span>
                        </button>
                        <button
                          type="button"
                          onClick={exportCatFimGeoJson}
                          disabled={!snapshot?.catfim?.polygons.length}
                          className="flex items-center gap-1 rounded-sm border border-[#284D6E] bg-[#132D46] px-2 py-1 text-[10px] font-medium text-[#E6F1F8] hover:bg-[#183652] disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          <Download className="h-2.5 w-2.5 text-[#F87171]" />
                          <span>CatFIM</span>
                        </button>
                      </div>
                    </div>

                    <div className="rounded-sm border border-[#E2EBF2] bg-[#F8FAFC] p-2.5 dark:border-[#284D6E] dark:bg-[#071524]">
                      <div className="text-[11px] font-semibold">Gauges Table (CSV)</div>
                      <p className="mt-0.5 text-[10px] text-[#64748B] dark:text-[#8DA9C4]">
                        {snapshot?.nearbyGauges.length ?? 0} stations w/ upstream flags &amp; RFC peak.
                      </p>
                      <button
                        type="button"
                        onClick={exportGaugesCsv}
                        disabled={!snapshot?.nearbyGauges.length}
                        className="mt-2 flex items-center gap-1 rounded-sm border border-[#284D6E] bg-[#132D46] px-2 py-1 text-[10px] font-medium text-[#E6F1F8] hover:bg-[#183652] disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        <Download className="h-3 w-3 text-[#00A8E8]" />
                        <span>Download CSV</span>
                      </button>
                    </div>

                    <div className="rounded-sm border border-[#E2EBF2] bg-[#F8FAFC] p-2.5 dark:border-[#284D6E] dark:bg-[#071524]">
                      <div className="text-[11px] font-semibold">Hydrograph Series (CSV)</div>
                      <p className="mt-0.5 text-[10px] text-[#64748B] dark:text-[#8DA9C4]">
                        Obs, official RFC fcst &amp; TR-55 reference.
                      </p>
                      <button
                        type="button"
                        onClick={exportHydrographCsv}
                        disabled={!snapshot}
                        className="mt-2 flex items-center gap-1 rounded-sm border border-[#284D6E] bg-[#132D46] px-2 py-1 text-[10px] font-medium text-[#E6F1F8] hover:bg-[#183652] disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        <Download className="h-3 w-3 text-[#00A8E8]" />
                        <span>Download CSV</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>

        {/* Dedicated secondary views */}
        {activeView === 'catalog' && (
          <div className="min-h-0 flex-1 overflow-hidden">
            <DataCatalogView
              snapshot={snapshot}
              fallbackLocation={catalogCoords}
              fallbackBBox={catalogBBox}
            />
          </div>
        )}
        {activeView === 'methodology' && (
          <div className="min-h-0 flex-1 overflow-hidden">
            <MethodologyView snapshot={snapshot} selectedGauge={selectedGauge} />
          </div>
        )}
        {activeView === 'audit' && (
          <div className="min-h-0 flex-1 overflow-hidden">
            <AuditPreviewView snapshot={snapshot} selectedGauge={selectedGauge} />
          </div>
        )}
        {activeView === 'alerts' && (
          <div className="min-h-0 flex-1 overflow-hidden">
            <AlertsHookView
              snapshot={snapshot}
              minAlertTier={minAlertTier}
              onChangeMinAlertTier={setMinAlertTier}
            />
          </div>
        )}

        {/* Full Disclaimer / Public Notice Modal */}
        {showDisclaimerModal && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="disclaimer-modal-title"
            onClick={() => setShowDisclaimerModal(false)}
          >
            <div
              className="w-full max-w-lg rounded-sm border border-[#284D6E] bg-white p-5 text-[#0F172A] shadow-2xl dark:bg-[#0B1F33] dark:text-[#E6F1F8]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3 border-b border-[#D0DCE5] pb-3 dark:border-[#284D6E]">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500 dark:text-amber-400" />
                  <h2
                    id="disclaimer-modal-title"
                    className="text-sm font-semibold tracking-tight"
                  >
                    Public Screening Notice &amp; Disclaimer
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setShowDisclaimerModal(false)}
                  className="rounded-sm p-1 text-[#64748B] hover:bg-[#EAF0F5] dark:text-[#A6C0D6] dark:hover:bg-[#183652]"
                  aria-label="Close disclaimer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-[#334155] dark:text-[#CBD5E1]">
                BasinWatch is an independent, informational hydrology screening tool. It is{' '}
                <strong className="font-semibold text-[#0F172A] dark:text-white">
                  not affiliated with, endorsed by, or an official warning service of NOAA, NWS,
                  USGS, FEMA, or any emergency agency
                </strong>
                . Data are pulled live &ldquo;as-is&rdquo; from public federal and third-party
                feeds and may be delayed, incomplete, unsnapped, or unavailable. Modeled outputs
                (TR-55, NWM, StreamStats, CatFIM overlays) do{' '}
                <strong className="font-semibold text-[#0F172A] dark:text-white">not</strong>{' '}
                predict parcel-level water-surface elevation or structural flood depth and are{' '}
                <strong className="font-semibold text-[#0F172A] dark:text-white">not</strong>{' '}
                certified for engineering design, flood-zone determinations, insurance claims, or
                life-safety decisions. Always follow official NWS alerts and local emergency
                management directives.
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#D0DCE5] pt-3 text-[11px] dark:border-[#284D6E]">
                <span className="text-[#486581] dark:text-[#A6C0D6]">
                  Created by{' '}
                  <a
                    href="https://www.linkedin.com/in/drrjoe"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-[#0077B6] hover:underline dark:text-[#00A8E8]"
                  >
                    Joe Trimboli
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </span>
                <button
                  type="button"
                  onClick={() => setShowDisclaimerModal(false)}
                  className="rounded-sm bg-[#00A8E8] px-3 py-1 font-semibold text-[#0B1F33] hover:bg-[#64B5F6]"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Toast */}
        {toast && (
          <div className="pointer-events-none fixed right-5 bottom-12 z-50 rounded-sm border border-[#00A8E8] bg-[#0B1F33] px-3 py-2 font-mono text-[11px] text-[#E6F1F8]">
            {toast}
          </div>
        )}
      </div>

      {/* Slim Version & Provenance Footer */}
      <footer className="flex h-6 shrink-0 items-center justify-between border-t border-[#284D6E] bg-[#0B1F33] px-3 font-mono text-[10px] text-[#A6C0D6]">
        <span>
          BasinWatch {APP_PHASE} · v{APP_VERSION} · Created by{' '}
          <a
            href="https://www.linkedin.com/in/drrjoe"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#00A8E8] hover:underline"
          >
            Joe Trimboli
          </a>
        </span>
        <span className="hidden md:inline">
          OpenLayers + USGS Topo · Independent screening tool (not affiliated with NOAA, NWS, or USGS)
        </span>
      </footer>
    </div>
  );
}

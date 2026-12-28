/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import 'ol/ol.css';
import Map from 'ol/Map';
import View from 'ol/View';
import Feature from 'ol/Feature';
import GeoJSON from 'ol/format/GeoJSON';
import { LineString, Point, Polygon } from 'ol/geom';
import ImageLayer from 'ol/layer/Image';
import TileLayer from 'ol/layer/Tile';
import VectorLayer from 'ol/layer/Vector';
import ImageArcGISRest from 'ol/source/ImageArcGISRest';
import XYZ from 'ol/source/XYZ';
import VectorSource from 'ol/source/Vector';
import { fromLonLat, toLonLat } from 'ol/proj';
import { defaults as defaultControls, ScaleLine } from 'ol/control';
import { Circle as CircleStyle, Fill, Stroke, Style, Text } from 'ol/style';
import { Crosshair, Maximize2, Minus, Plus, ScanSearch, Search, X } from 'lucide-react';
import { LocationSearchBar } from './LocationSearchBar';
import {
  CatFimCategory,
  CatFimDisplayFilter,
  InBasinInactiveSite,
  LatLon,
  LayerState,
  OverlayLayerId,
  RISK_META,
  RiverGauge,
  SearchBBox,
  WatershedSnapshot,
} from '../types/hydrology';
import {
  USGS_TOPO_NATIVE_MAX_ZOOM,
  USGS_TOPO_TILE_URL,
} from '../config/release';

export interface MapFitRequest {
  mode:
    | 'watershed'
    | 'huc8'
    | 'nldiBasin'
    | 'streamStatsBasin'
    | 'streamGridSnap'
    | 'catfim'
    | 'flowlines'
    | 'bbox'
    | 'routing'
    | 'gauges'
    | 'target'
    | 'us';
  nonce: number;
}

interface WatershedMapProps {
  targetLocation: LatLon | null;
  searchBBox: SearchBBox | null;
  snapshot: WatershedSnapshot | null;
  selectedGauge: RiverGauge | null;
  layers: Record<OverlayLayerId, LayerState>;
  fullResolutionHuc12: boolean;
  catfimFilter: CatFimDisplayFilter;
  upstreamOnly: boolean;
  showOutOfBasinVector: boolean;
  inspectMode: boolean;
  fitRequest: MapFitRequest | null;
  darkMode: boolean;
  onSelectGauge: (siteCode: string) => void;
  onInspectCoordinate: (lat: number, lon: number) => void;
  onSelectSearchLocation: (lat: number, lon: number, label: string, source: string) => void;
  onZoomChange?: (zoom: number) => void;
}

interface HoverGaugeInfo {
  x: number;
  y: number;
  gauge?: RiverGauge;
  inactiveSite?: InBasinInactiveSite;
}

const US_CENTER_LONLAT: [number, number] = [-98.5795, 39.8283];
const US_DEFAULT_ZOOM = 4.4;

export const WatershedMap: React.FC<WatershedMapProps> = ({
  targetLocation,
  searchBBox,
  snapshot,
  selectedGauge,
  layers,
  fullResolutionHuc12,
  catfimFilter,
  upstreamOnly,
  showOutOfBasinVector,
  inspectMode,
  fitRequest,
  darkMode,
  onSelectGauge,
  onInspectCoordinate,
  onSelectSearchLocation,
  onZoomChange,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<Map | null>(null);

  const basemapLayerRef = useRef<TileLayer<XYZ> | null>(null);
  const streamGridLayerRef = useRef<ImageLayer<ImageArcGISRest> | null>(null);
  const streamGridUrlKeyRef = useRef<string>('');
  const huc8SourceRef = useRef<VectorSource>(new VectorSource());
  const bboxSourceRef = useRef<VectorSource>(new VectorSource());
  const huc12SourceRef = useRef<VectorSource>(new VectorSource());
  const nldiBasinSourceRef = useRef<VectorSource>(new VectorSource());
  const streamStatsBasinSourceRef = useRef<VectorSource>(new VectorSource());
  const catfimSourceRef = useRef<VectorSource>(new VectorSource());
  const catfimAllExtentSourceRef = useRef<VectorSource>(new VectorSource());
  const flowlinesSourceRef = useRef<VectorSource>(new VectorSource());
  const routingSourceRef = useRef<VectorSource>(new VectorSource());
  const gaugesSourceRef = useRef<VectorSource>(new VectorSource());
  const targetSourceRef = useRef<VectorSource>(new VectorSource());

  const huc8LayerRef = useRef<VectorLayer<VectorSource> | null>(null);
  const bboxLayerRef = useRef<VectorLayer<VectorSource> | null>(null);
  const huc12LayerRef = useRef<VectorLayer<VectorSource> | null>(null);
  const nldiBasinLayerRef = useRef<VectorLayer<VectorSource> | null>(null);
  const streamStatsBasinLayerRef = useRef<VectorLayer<VectorSource> | null>(null);
  const catfimLayerRef = useRef<VectorLayer<VectorSource> | null>(null);
  const flowlinesLayerRef = useRef<VectorLayer<VectorSource> | null>(null);
  const routingLayerRef = useRef<VectorLayer<VectorSource> | null>(null);
  const gaugesLayerRef = useRef<VectorLayer<VectorSource> | null>(null);
  const targetLayerRef = useRef<VectorLayer<VectorSource> | null>(null);

  const inspectModeRef = useRef(inspectMode);
  const onSelectGaugeRef = useRef(onSelectGauge);
  const onInspectCoordRef = useRef(onInspectCoordinate);
  const onZoomChangeRef = useRef(onZoomChange);
  onZoomChangeRef.current = onZoomChange;

  const [cursorCoord, setCursorCoord] = useState<{ lat: number; lon: number } | null>(null);
  const [zoomLevel, setZoomLevel] = useState<number>(US_DEFAULT_ZOOM);
  const [hoverInfo, setHoverInfo] = useState<HoverGaugeInfo | null>(null);
  const [searchOpen, setSearchOpen] = useState<boolean>(false);

  useEffect(() => {
    inspectModeRef.current = inspectMode;
  }, [inspectMode]);

  useEffect(() => {
    onSelectGaugeRef.current = onSelectGauge;
  }, [onSelectGauge]);

  useEffect(() => {
    onInspectCoordRef.current = onInspectCoordinate;
  }, [onInspectCoordinate]);

  // Initialize OpenLayers map once (USGS Topo exclusively, unrestricted zoom)
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const topoLayer = new TileLayer({
      source: new XYZ({
        url: USGS_TOPO_TILE_URL,
        maxZoom: USGS_TOPO_NATIVE_MAX_ZOOM,
        crossOrigin: 'anonymous',
        attributions: 'USGS The National Map (USGSTopo)',
      }),
      visible: layers.basemap.visible,
      opacity: layers.basemap.opacity,
    });
    basemapLayerRef.current = topoLayer;

    const huc8Layer = new VectorLayer({
      source: huc8SourceRef.current,
      style: new Style({
        fill: new Fill({ color: 'rgba(99, 102, 241, 0.14)' }),
        stroke: new Stroke({
          color: '#6366F1',
          width: 2.0,
          lineDash: [10, 6],
        }),
      }),
      zIndex: 5,
    });
    huc8LayerRef.current = huc8Layer;

    const bboxLayer = new VectorLayer({
      source: bboxSourceRef.current,
      style: new Style({
        fill: new Fill({ color: 'rgba(217, 119, 6, 0.06)' }),
        stroke: new Stroke({
          color: '#D97706',
          width: 1.75,
          lineDash: [6, 5],
        }),
      }),
      zIndex: 10,
    });
    bboxLayerRef.current = bboxLayer;

    const huc12Layer = new VectorLayer({
      source: huc12SourceRef.current,
      style: (feature) => {
        const isFallback = Boolean(feature.get('isEstimatedFallback'));
        return new Style({
          fill: new Fill({
            color: isFallback
              ? 'rgba(217, 119, 6, 0.16)'
              : 'rgba(0, 119, 182, 0.18)',
          }),
          stroke: new Stroke({
            color: isFallback ? '#D97706' : '#0077B6',
            width: 2.4,
            lineDash: isFallback ? [6, 4] : undefined,
          }),
        });
      },
      zIndex: 20,
    });
    huc12LayerRef.current = huc12Layer;

    const nldiBasinLayer = new VectorLayer({
      source: nldiBasinSourceRef.current,
      style: new Style({
        fill: new Fill({ color: 'rgba(13, 148, 136, 0.14)' }),
        stroke: new Stroke({
          color: '#0D9488',
          width: 2.2,
          lineDash: [8, 4],
        }),
      }),
      zIndex: 18,
    });
    nldiBasinLayerRef.current = nldiBasinLayer;

    const streamStatsBasinLayer = new VectorLayer({
      source: streamStatsBasinSourceRef.current,
      style: new Style({
        fill: new Fill({ color: 'rgba(16, 185, 129, 0.16)' }),
        stroke: new Stroke({
          color: '#10B981',
          width: 2.6,
        }),
      }),
      zIndex: 19,
    });
    streamStatsBasinLayerRef.current = streamStatsBasinLayer;

    const streamGridLayer = new ImageLayer<ImageArcGISRest>({
      visible: false,
      opacity: 0.85,
      minZoom: 13.5,
      zIndex: 25,
    });
    streamGridLayerRef.current = streamGridLayer;

    const catfimStyleMap: Record<CatFimCategory, Style> = {
      record: new Style({
        fill: new Fill({ color: 'rgba(236, 72, 153, 0.20)' }),
        stroke: new Stroke({ color: '#EC4899', width: 1.4, lineDash: [6, 4] }),
        zIndex: 1,
      }),
      major: new Style({
        fill: new Fill({ color: 'rgba(147, 51, 234, 0.24)' }),
        stroke: new Stroke({ color: '#9333EA', width: 1.2 }),
        zIndex: 2,
      }),
      moderate: new Style({
        fill: new Fill({ color: 'rgba(220, 38, 38, 0.26)' }),
        stroke: new Stroke({ color: '#DC2626', width: 1.1 }),
        zIndex: 3,
      }),
      minor: new Style({
        fill: new Fill({ color: 'rgba(234, 88, 12, 0.28)' }),
        stroke: new Stroke({ color: '#EA580C', width: 1.0 }),
        zIndex: 4,
      }),
      action: new Style({
        fill: new Fill({ color: 'rgba(217, 119, 6, 0.30)' }),
        stroke: new Stroke({ color: '#D97706', width: 1.0 }),
        zIndex: 5,
      }),
    };

    const catfimLayer = new VectorLayer({
      source: catfimSourceRef.current,
      style: (feature) => {
        const cat = (feature.get('category') as CatFimCategory) ?? 'action';
        return catfimStyleMap[cat];
      },
      zIndex: 22,
    });
    catfimLayerRef.current = catfimLayer;

    const flowlinesLayer = new VectorLayer({
      source: flowlinesSourceRef.current,
      style: (feature) => {
        const isTrib = feature.get('networkType') === 'tributary';
        return [
          new Style({
            stroke: new Stroke({
              color: 'rgba(255, 255, 255, 0.72)',
              width: isTrib ? 3.2 : 4.6,
              lineCap: 'round',
              lineJoin: 'round',
            }),
          }),
          new Style({
            stroke: new Stroke({
              color: isTrib ? '#38BDF8' : '#0284C7',
              width: isTrib ? 1.8 : 2.7,
              lineCap: 'round',
              lineJoin: 'round',
            }),
          }),
        ];
      },
      zIndex: 25,
    });
    flowlinesLayerRef.current = flowlinesLayer;

    const routingLayer = new VectorLayer({
      source: routingSourceRef.current,
      style: (feature) => {
        const label = String(feature.get('label') ?? '');
        const distKm = Number(feature.get('distanceKm') ?? 99);
        const isOut = Boolean(feature.get('isOutOfBasin'));
        const showLabel = Boolean(label) && distKm >= 2.0;
        return new Style({
          stroke: new Stroke({
            color: isOut ? 'rgba(100, 116, 139, 0.72)' : '#0B1F33',
            width: isOut ? 1.5 : 2,
            lineDash: isOut ? [3, 5] : [5, 5],
          }),
          text: showLabel
            ? new Text({
                text: label,
                font: isOut
                  ? '500 9.5px "JetBrains Mono", monospace'
                  : '600 10px "JetBrains Mono", monospace',
                fill: new Fill({ color: isOut ? '#475569' : '#0B1F33' }),
                stroke: new Stroke({ color: 'rgba(255, 255, 255, 0.92)', width: 3 }),
                offsetY: -10,
              })
            : undefined,
        });
      },
      zIndex: 30,
    });
    routingLayerRef.current = routingLayer;

    const gaugesLayer = new VectorLayer({
      source: gaugesSourceRef.current,
      style: (feature) => {
        const inactive = feature.get('inactiveSite') as InBasinInactiveSite | undefined;
        if (inactive) {
          return new Style({
            image: new CircleStyle({
              radius: 5.5,
              fill: new Fill({ color: 'rgba(255, 255, 255, 0.85)' }),
              stroke: new Stroke({
                color: inactive.status === 'event-only' ? '#B45309' : '#64748B',
                width: 2,
                lineDash: [2, 2],
              }),
            }),
            text: new Text({
              text: inactive.siteCode,
              font: '600 9px "JetBrains Mono", monospace',
              fill: new Fill({ color: '#475569' }),
              stroke: new Stroke({ color: 'rgba(255,255,255,0.92)', width: 2.5 }),
              offsetY: -12,
            }),
          });
        }

        const gauge = feature.get('gauge') as RiverGauge | undefined;
        const isSelected = Boolean(feature.get('selected'));
        if (!gauge) return undefined;
        const colorHex = RISK_META[gauge.currentRisk].colorHex;
        const styles: Style[] = [];

        if (isSelected) {
          styles.push(
            new Style({
              image: new CircleStyle({
                radius: 14,
                fill: new Fill({
                  color:
                    gauge.basinRelation === 'out-of-basin'
                      ? 'rgba(217, 119, 6, 0.25)'
                      : 'rgba(0, 168, 232, 0.25)',
                }),
                stroke: new Stroke({
                  color: gauge.basinRelation === 'out-of-basin' ? '#D97706' : '#00A8E8',
                  width: 2,
                }),
              }),
            }),
          );
        } else if (gauge.isUpstream) {
          styles.push(
            new Style({
              image: new CircleStyle({
                radius: 11,
                fill: new Fill({ color: 'rgba(2, 132, 199, 0.18)' }),
                stroke: new Stroke({
                  color: gauge.upstreamRelation === 'mainstem' ? '#0284C7' : '#6366F1',
                  width: 1.8,
                }),
              }),
            }),
          );
        }

        styles.push(
          new Style({
            image: new CircleStyle({
              radius: isSelected ? 8.5 : 6.5,
              fill: new Fill({ color: colorHex }),
              stroke: new Stroke({ color: '#FFFFFF', width: 2.2 }),
            }),
            text: new Text({
              text: gauge.siteCode,
              font: `${isSelected ? '700' : '600'} 10px "JetBrains Mono", monospace`,
              fill: new Fill({ color: '#0F172A' }),
              stroke: new Stroke({ color: 'rgba(255,255,255,0.95)', width: 3 }),
              offsetY: isSelected ? -18 : -14,
            }),
          }),
        );
        return styles;
      },
      zIndex: 40,
    });
    gaugesLayerRef.current = gaugesLayer;

    const targetLayer = new VectorLayer({
      source: targetSourceRef.current,
      style: [
        new Style({
          image: new CircleStyle({
            radius: 13,
            fill: new Fill({ color: 'rgba(0, 168, 232, 0.22)' }),
            stroke: new Stroke({ color: '#00A8E8', width: 1.5 }),
          }),
        }),
        new Style({
          image: new CircleStyle({
            radius: 6.5,
            fill: new Fill({ color: '#0B1F33' }),
            stroke: new Stroke({ color: '#FFFFFF', width: 2.4 }),
          }),
        }),
      ],
      zIndex: 50,
    });
    targetLayerRef.current = targetLayer;

    const map = new Map({
      target: containerRef.current,
      layers: [
        topoLayer,
        huc8Layer,
        bboxLayer,
        nldiBasinLayer,
        streamStatsBasinLayer,
        huc12Layer,
        catfimLayer,
        streamGridLayer,
        flowlinesLayer,
        routingLayer,
        gaugesLayer,
        targetLayer,
      ],
      view: new View({
        center: fromLonLat(US_CENTER_LONLAT),
        zoom: US_DEFAULT_ZOOM,
        minZoom: 0,
        maxZoom: 28,
        constrainResolution: false,
      }),
      controls: defaultControls({
        zoom: false,
        rotate: false,
        attributionOptions: { collapsible: false },
      }).extend([new ScaleLine({ units: 'us' })]),
    });

    map.on('moveend', () => {
      const z = map.getView().getZoom();
      if (typeof z === 'number') {
        setZoomLevel(z);
        onZoomChangeRef.current?.(z);
      }
    });

    map.on('pointermove', (evt) => {
      if (evt.dragging) {
        setHoverInfo(null);
        return;
      }
      const [lon, lat] = toLonLat(evt.coordinate);
      setCursorCoord({ lat, lon });

      let hitGauge: RiverGauge | null = null;
      let hitInactive: InBasinInactiveSite | null = null;
      map.forEachFeatureAtPixel(
        evt.pixel,
        (feature) => {
          const g = feature.get('gauge') as RiverGauge | undefined;
          if (g) {
            hitGauge = g;
            return true;
          }
          const inact = feature.get('inactiveSite') as InBasinInactiveSite | undefined;
          if (inact) {
            hitInactive = inact;
            return true;
          }
          return false;
        },
        { layerFilter: (l) => l === gaugesLayer },
      );

      if (hitGauge) {
        setHoverInfo({ x: evt.pixel[0], y: evt.pixel[1], gauge: hitGauge });
      } else if (hitInactive) {
        setHoverInfo({ x: evt.pixel[0], y: evt.pixel[1], inactiveSite: hitInactive });
      } else {
        setHoverInfo(null);
      }

      const targetEl = map.getTargetElement();
      if (targetEl) {
        targetEl.style.cursor = inspectModeRef.current
          ? 'crosshair'
          : hitGauge
            ? 'pointer'
            : 'crosshair';
      }
    });

    map.on('singleclick', (evt) => {
      const [lon, lat] = toLonLat(evt.coordinate);
      if (inspectModeRef.current) {
        onInspectCoordRef.current(lat, lon);
        return;
      }
      let clickedGauge = false;
      map.forEachFeatureAtPixel(
        evt.pixel,
        (feature) => {
          const g = feature.get('gauge') as RiverGauge | undefined;
          if (g) {
            onSelectGaugeRef.current(g.siteCode);
            clickedGauge = true;
            return true;
          }
          return false;
        },
        { layerFilter: (l) => l === gaugesLayer },
      );
      if (!clickedGauge) {
        onInspectCoordRef.current(lat, lon);
      }
    });

    mapRef.current = map;
    const initialTargetEl = map.getTargetElement();
    if (initialTargetEl) {
      initialTargetEl.style.cursor = 'crosshair';
    }

    const resizeObserver = new ResizeObserver(() => {
      map.updateSize();
    });
    resizeObserver.observe(containerRef.current);

    return () => {
      resizeObserver.disconnect();
      map.setTarget(undefined);
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync layer visibility & opacity immediately
  useEffect(() => {
    basemapLayerRef.current?.setVisible(layers.basemap.visible);
    basemapLayerRef.current?.setOpacity(layers.basemap.opacity);
    streamGridLayerRef.current?.setVisible(layers.streamGrid.visible);
    streamGridLayerRef.current?.setOpacity(layers.streamGrid.opacity);
    huc8LayerRef.current?.setVisible(layers.huc8.visible);
    huc8LayerRef.current?.setOpacity(layers.huc8.opacity);
    bboxLayerRef.current?.setVisible(layers.bbox.visible);
    bboxLayerRef.current?.setOpacity(layers.bbox.opacity);
    huc12LayerRef.current?.setVisible(layers.huc12.visible);
    huc12LayerRef.current?.setOpacity(layers.huc12.opacity);
    nldiBasinLayerRef.current?.setVisible(layers.nldiBasin.visible);
    nldiBasinLayerRef.current?.setOpacity(layers.nldiBasin.opacity);
    streamStatsBasinLayerRef.current?.setVisible(layers.streamStatsBasin.visible);
    streamStatsBasinLayerRef.current?.setOpacity(layers.streamStatsBasin.opacity);
    catfimLayerRef.current?.setVisible(layers.catfim.visible);
    catfimLayerRef.current?.setOpacity(layers.catfim.opacity);
    flowlinesLayerRef.current?.setVisible(layers.flowlines.visible);
    flowlinesLayerRef.current?.setOpacity(layers.flowlines.opacity);
    routingLayerRef.current?.setVisible(layers.routing.visible);
    routingLayerRef.current?.setOpacity(layers.routing.opacity);
    gaugesLayerRef.current?.setVisible(layers.gauges.visible);
    gaugesLayerRef.current?.setOpacity(layers.gauges.opacity);
    targetLayerRef.current?.setVisible(layers.target.visible);
    targetLayerRef.current?.setOpacity(layers.target.opacity);
  }, [layers]);

  // Dynamically bind StreamStats raster StreamGrid ArcGIS MapServer for the active state
  useEffect(() => {
    const lyr = streamGridLayerRef.current;
    if (!lyr) return;
    const mapUrl = snapshot?.streamStats?.streamGridMapUrl ?? null;
    const layerId = snapshot?.streamStats?.streamGridLayerId ?? null;
    const key = mapUrl && layerId != null ? `${mapUrl}#${layerId}` : '';
    if (key === streamGridUrlKeyRef.current) return;
    streamGridUrlKeyRef.current = key;
    if (mapUrl && layerId != null) {
      lyr.setSource(
        new ImageArcGISRest({
          url: mapUrl,
          crossOrigin: 'anonymous',
          ratio: 1,
          params: {
            LAYERS: `show:${layerId}`,
            FORMAT: 'png32',
            TRANSPARENT: 'true',
          },
        }),
      );
    } else {
      lyr.setSource(null);
    }
  }, [snapshot?.streamStats?.streamGridMapUrl, snapshot?.streamStats?.streamGridLayerId]);

  // Update vector features cleanly (empty when no target/snapshot selected)
  useEffect(() => {
    const huc8Src = huc8SourceRef.current;
    const bboxSrc = bboxSourceRef.current;
    const hucSrc = huc12SourceRef.current;
    const nldiBasinSrc = nldiBasinSourceRef.current;
    const streamStatsBasinSrc = streamStatsBasinSourceRef.current;
    const catfimSrc = catfimSourceRef.current;
    const flowSrc = flowlinesSourceRef.current;
    const routeSrc = routingSourceRef.current;
    const gaugeSrc = gaugesSourceRef.current;
    const targetSrc = targetSourceRef.current;

    huc8Src.clear();
    bboxSrc.clear();
    hucSrc.clear();
    nldiBasinSrc.clear();
    streamStatsBasinSrc.clear();
    catfimSrc.clear();
    catfimAllExtentSourceRef.current.clear();
    flowSrc.clear();
    routeSrc.clear();
    gaugeSrc.clear();
    targetSrc.clear();

    // 1. Search BBox (drawn whenever a target point exists)
    if (searchBBox) {
      const bboxRing = [
        fromLonLat([searchBBox.minLon, searchBBox.minLat]),
        fromLonLat([searchBBox.maxLon, searchBBox.minLat]),
        fromLonLat([searchBBox.maxLon, searchBBox.maxLat]),
        fromLonLat([searchBBox.minLon, searchBBox.maxLat]),
        fromLonLat([searchBBox.minLon, searchBBox.minLat]),
      ];
      bboxSrc.addFeature(new Feature({ geometry: new Polygon([bboxRing]) }));
    }

    // 2. Monitored Target Pin
    if (targetLocation) {
      targetSrc.addFeature(
        new Feature({
          geometry: new Point(fromLonLat([targetLocation.lon, targetLocation.lat])),
        }),
      );
    }

    // 3. Snapshot-only basin polygons, NLDI upstream flowlines, routing vector & gauges
    if (snapshot) {
      // HUC-8 sub-basin polygon
      if (snapshot.watershed.huc8Boundary) {
        for (const ring of snapshot.watershed.huc8Boundary.rings) {
          if (ring.length >= 3) {
            const coords = ring
              .filter((pt) => Number.isFinite(pt.lon) && Number.isFinite(pt.lat))
              .map((pt) => fromLonLat([pt.lon, pt.lat]));
            if (coords.length >= 3) {
              const first = coords[0];
              const last = coords[coords.length - 1];
              if (first[0] !== last[0] || first[1] !== last[1]) {
                coords.push([...first]);
              }
              huc8Src.addFeature(new Feature({ geometry: new Polygon([coords]) }));
            }
          }
        }
        huc8Src.changed();
      }

      // HUC-12 polygon (Full-res raw vs simplified ~160-vertex rings)
      const activeHuc12Rings =
        fullResolutionHuc12 && snapshot.watershed.fullRings && snapshot.watershed.fullRings.length > 0
          ? snapshot.watershed.fullRings
          : snapshot.watershed.rings;

      for (const ring of activeHuc12Rings) {
        if (ring.length >= 3) {
          const coords = ring
            .filter((pt) => Number.isFinite(pt.lon) && Number.isFinite(pt.lat))
            .map((pt) => fromLonLat([pt.lon, pt.lat]));
          if (coords.length >= 3) {
            const first = coords[0];
            const last = coords[coords.length - 1];
            if (first[0] !== last[0] || first[1] !== last[1]) {
              coords.push([...first]);
            }
            const f = new Feature({ geometry: new Polygon([coords]) });
            f.set('isEstimatedFallback', snapshot.watershed.isEstimatedFallback);
            hucSrc.addFeature(f);
          }
        }
      }
      hucSrc.changed();

      // True USGS NLDI NHDPlus upstream contributing drainage basin polygon
      if (snapshot.nldiBasin && snapshot.nldiBasin.rings.length > 0) {
        for (const ring of snapshot.nldiBasin.rings) {
          if (ring.length >= 3) {
            const coords = ring
              .filter((pt) => Number.isFinite(pt.lon) && Number.isFinite(pt.lat))
              .map((pt) => fromLonLat([pt.lon, pt.lat]));
            if (coords.length >= 3) {
              const first = coords[0];
              const last = coords[coords.length - 1];
              if (first[0] !== last[0] || first[1] !== last[1]) {
                coords.push([...first]);
              }
              nldiBasinSrc.addFeature(new Feature({ geometry: new Polygon([coords]) }));
            }
          }
        }
        nldiBasinSrc.changed();
      }

      // NOAA Static Stage-Based CatFIM polygons (largest -> smallest nested order)
      if (snapshot.catfim && snapshot.catfim.polygons.length > 0) {
        const drawOrder: Record<CatFimCategory, number> = {
          record: 0,
          major: 1,
          moderate: 2,
          minor: 3,
          action: 4,
        };
        const geoFormat = new GeoJSON();
        // Keep full CatFIM extent for zoom-to-layer even when Forecast mode hides sub-Action polygons
        const allFc = {
          type: 'FeatureCollection',
          features: snapshot.catfim.polygons.map((p) => ({
            type: 'Feature',
            properties: { category: p.category },
            geometry: p.geometry,
          })),
        };
        catfimAllExtentSourceRef.current.addFeatures(
          geoFormat.readFeatures(allFc, {
            dataProjection: 'EPSG:4326',
            featureProjection: 'EPSG:3857',
          }),
        );

        const isOutGauge = selectedGauge?.basinRelation === 'out-of-basin';
        const peakStageFt = snapshot.calculation.projectedPeakStageFt;
        const matchingPolys = snapshot.catfim.polygons
          .filter((p) => {
            if (catfimFilter === 'all') return true;
            if (catfimFilter === 'forecast') {
              if (isOutGauge || snapshot.calculation.forecastSource === 'NOAA_NWM') {
                return false;
              }
              return p.stageFt != null && peakStageFt >= p.stageFt;
            }
            return p.category === catfimFilter;
          })
          .sort((a, b) => drawOrder[a.category] - drawOrder[b.category]);

        if (matchingPolys.length > 0) {
          const fc = {
            type: 'FeatureCollection',
            features: matchingPolys.map((p) => ({
              type: 'Feature',
              properties: {
                category: p.category,
                stageFt: p.stageFt,
                ahpsLid: p.ahpsLid,
              },
              geometry: p.geometry,
            })),
          };
          const olFeatures = geoFormat.readFeatures(fc, {
            dataProjection: 'EPSG:4326',
            featureProjection: 'EPSG:3857',
          });
          catfimSrc.addFeatures(olFeatures);
        }
      }

      // USGS StreamStats pour-point delineated basin polygon
      if (snapshot.streamStats?.basin) {
        for (const ring of snapshot.streamStats.basin.rings) {
          if (ring.length >= 3) {
            const coords = ring
              .filter((pt) => Number.isFinite(pt.lon) && Number.isFinite(pt.lat))
              .map((pt) => fromLonLat([pt.lon, pt.lat]));
            if (coords.length >= 3) {
              const first = coords[0];
              const last = coords[coords.length - 1];
              if (first[0] !== last[0] || first[1] !== last[1]) {
                coords.push([...first]);
              }
              streamStatsBasinSrc.addFeature(
                new Feature({ geometry: new Polygon([coords]) }),
              );
            }
          }
        }
      }

      // USGS NLDI target-basin flowlines (mainstem + tributaries)
      if (snapshot.upstreamFlowlines) {
        for (const seg of snapshot.upstreamFlowlines) {
          if (seg.coords.length >= 2) {
            const lineCoords = seg.coords.map((pt) => fromLonLat([pt.lon, pt.lat]));
            const f = new Feature({ geometry: new LineString(lineCoords) });
            f.set('comid', seg.comid);
            f.set('networkType', seg.networkType ?? 'mainstem');
            flowSrc.addFeature(f);
          }
        }
      }

      if (selectedGauge && targetLocation) {
        const isOut = selectedGauge.basinRelation === 'out-of-basin';
        if (!isOut || showOutOfBasinVector) {
          const f = new Feature({
            geometry: new LineString([
              fromLonLat([targetLocation.lon, targetLocation.lat]),
              fromLonLat([selectedGauge.lon, selectedGauge.lat]),
            ]),
          });
          const atten = snapshot.calculation.intermediates.distanceAttenuation;
          const isNwm = snapshot.calculation.forecastSource === 'NOAA_NWM';
          const gaugeTag = selectedGauge.nwpsLid || selectedGauge.siteCode;
          f.set('distanceKm', selectedGauge.distanceKm);
          f.set('isOutOfBasin', isOut);
          f.set(
            'label',
            isOut && isNwm
              ? `Ref: ${gaugeTag} (${selectedGauge.distanceKm.toFixed(1)} km · backwater)`
              : isOut
                ? `Ref: ${gaugeTag} (${selectedGauge.distanceKm.toFixed(1)} km · out of basin)`
                : `${selectedGauge.distanceKm.toFixed(1)} km · w=${atten.toFixed(2)}`,
          );
          routeSrc.addFeature(f);
        }
      }

      for (const g of snapshot.nearbyGauges) {
        if (upstreamOnly && !g.isUpstream && g.siteCode !== selectedGauge?.siteCode) {
          continue;
        }
        const f = new Feature({
          geometry: new Point(fromLonLat([g.lon, g.lat])),
        });
        f.set('gauge', g);
        f.set('selected', g.siteCode === selectedGauge?.siteCode);
        gaugeSrc.addFeature(f);
      }

      // Render non-live in-basin USGS stream stations as hollow reference markers
      if (snapshot.inBasinInactiveSites) {
        for (const site of snapshot.inBasinInactiveSites) {
          const f = new Feature({
            geometry: new Point(fromLonLat([site.lon, site.lat])),
          });
          f.set('inactiveSite', site);
          gaugeSrc.addFeature(f);
        }
      }
    }
  }, [targetLocation, searchBBox, snapshot, selectedGauge, fullResolutionHuc12, catfimFilter, upstreamOnly, showOutOfBasinVector]);

  const fitWatershed = () => {
    const map = mapRef.current;
    if (!map) return;
    map.getView().cancelAnimations();
    if (huc12SourceRef.current.getFeatures().length > 0) {
      const extent = huc12SourceRef.current.getExtent();
      if (extent && extent.every(Number.isFinite)) {
        map.getView().fit(extent, { padding: [64, 64, 64, 64], duration: 320 });
      }
    } else if (bboxSourceRef.current.getFeatures().length > 0) {
      fitBBox();
    }
  };

  const fitBBox = () => {
    const map = mapRef.current;
    if (!map || bboxSourceRef.current.getFeatures().length === 0) return;
    map.getView().cancelAnimations();
    const extent = bboxSourceRef.current.getExtent();
    if (extent && extent.every(Number.isFinite)) {
      map.getView().fit(extent, { padding: [48, 48, 48, 48], duration: 320 });
    }
  };

  const adjustZoom = (delta: number) => {
    const view = mapRef.current?.getView();
    if (!view) return;
    const current = view.getZoom() ?? US_DEFAULT_ZOOM;
    view.animate({ zoom: Math.max(0, current + delta), duration: 180 });
  };

  const fitSourceExtent = (source: VectorSource, padding: [number, number, number, number] = [60, 60, 60, 60], maxZoom: number = 14) => {
    const map = mapRef.current;
    if (!map || source.getFeatures().length === 0) return;
    map.getView().cancelAnimations();
    const extent = source.getExtent();
    if (!extent || !extent.every(Number.isFinite)) return;
    const dx = Math.abs(extent[2] - extent[0]);
    const dy = Math.abs(extent[3] - extent[1]);
    if (dx < 50 && dy < 50) {
      map.getView().animate({
        center: [(extent[0] + extent[2]) / 2, (extent[1] + extent[3]) / 2],
        zoom: Math.min(12.5, maxZoom),
        duration: 320,
      });
    } else {
      map.getView().fit(extent, { padding, maxZoom, duration: 320 });
    }
  };

  useEffect(() => {
    if (!fitRequest || !mapRef.current) return;
    if (fitRequest.mode === 'watershed') {
      fitWatershed();
    } else if (fitRequest.mode === 'huc8') {
      fitSourceExtent(huc8SourceRef.current, [56, 56, 56, 56]);
    } else if (fitRequest.mode === 'nldiBasin') {
      fitSourceExtent(nldiBasinSourceRef.current, [56, 56, 56, 56]);
    } else if (fitRequest.mode === 'streamStatsBasin') {
      fitSourceExtent(streamStatsBasinSourceRef.current, [56, 56, 56, 56]);
    } else if (fitRequest.mode === 'streamGridSnap' && targetLocation) {
      mapRef.current.getView().cancelAnimations();
      mapRef.current.getView().animate({
        center: fromLonLat([targetLocation.lon, targetLocation.lat]),
        zoom: 15,
        duration: 360,
      });
    } else if (fitRequest.mode === 'catfim') {
      const src =
        catfimSourceRef.current.getFeatures().length > 0
          ? catfimSourceRef.current
          : catfimAllExtentSourceRef.current;
      fitSourceExtent(src, [52, 52, 52, 52], 14.5);
    } else if (fitRequest.mode === 'flowlines') {
      fitSourceExtent(flowlinesSourceRef.current, [56, 56, 56, 56]);
    } else if (fitRequest.mode === 'bbox') {
      fitBBox();
    } else if (fitRequest.mode === 'routing') {
      fitSourceExtent(routingSourceRef.current, [72, 72, 72, 72], 13.5);
    } else if (fitRequest.mode === 'gauges') {
      fitSourceExtent(gaugesSourceRef.current, [64, 64, 64, 64], 12.5);
    } else if (fitRequest.mode === 'target' && targetLocation) {
      mapRef.current.getView().animate({
        center: fromLonLat([targetLocation.lon, targetLocation.lat]),
        zoom: 12,
        duration: 320,
      });
    } else if (fitRequest.mode === 'us') {
      mapRef.current.getView().animate({
        center: fromLonLat(US_CENTER_LONLAT),
        zoom: US_DEFAULT_ZOOM,
        duration: 320,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitRequest?.nonce]);

  const isOverscaled = zoomLevel > USGS_TOPO_NATIVE_MAX_ZOOM;

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#071524]">
      <div
        ref={containerRef}
        className="h-full w-full cursor-crosshair"
      />

      {/* Top-left HUD */}
      <div className="pointer-events-none absolute top-3 left-3 flex flex-wrap items-center gap-2">
        <div
          className={`flex items-center gap-2 rounded-sm border px-2.5 py-1 text-[11px] font-mono ${
            darkMode
              ? 'border-[#284D6E] bg-[#0B1F33]/92 text-[#E6F1F8]'
              : 'border-[#D0DCE5] bg-white/92 text-[#0F172A]'
          }`}
        >
          <span className="font-semibold">USGS Topo</span>
          <span className="opacity-40">|</span>
          <span>EPSG:3857</span>
          <span className="opacity-40">|</span>
          <span className="tabular-nums">z={zoomLevel.toFixed(2)}</span>
          {isOverscaled && (
            <>
              <span className="opacity-40">|</span>
              <span className="text-amber-400">
                Upscaled (&gt;LOD {USGS_TOPO_NATIVE_MAX_ZOOM})
              </span>
            </>
          )}
        </div>

        {inspectMode && (
          <div className="flex items-center gap-1.5 rounded-sm border border-[#00A8E8] bg-[#0077B6] px-2.5 py-1 text-[11px] font-medium text-white">
            <Crosshair className="h-3.5 w-3.5" />
            <span>Click anywhere on the map to set a target point</span>
          </div>
        )}
      </div>

      {/* Top-right OpenLayers navigation controls */}
      <div className="absolute top-3 right-3 z-20 flex flex-col items-end gap-1">
        <button
          type="button"
          onClick={() => adjustZoom(1)}
          title="Zoom in (unrestricted)"
          className="flex h-8 w-8 items-center justify-center rounded-sm border border-[#D0DCE5] bg-white/95 text-[#0F172A] transition-colors hover:bg-[#EAF0F5] dark:border-[#284D6E] dark:bg-[#0B1F33]/95 dark:text-[#E6F1F8] dark:hover:bg-[#183652]"
        >
          <Plus className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => adjustZoom(-1)}
          title="Zoom out"
          className="flex h-8 w-8 items-center justify-center rounded-sm border border-[#D0DCE5] bg-white/95 text-[#0F172A] transition-colors hover:bg-[#EAF0F5] dark:border-[#284D6E] dark:bg-[#0B1F33]/95 dark:text-[#E6F1F8] dark:hover:bg-[#183652]"
        >
          <Minus className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setSearchOpen((prev) => !prev)}
          title={searchOpen ? 'Close address or coordinate search' : 'Search address or coordinates'}
          aria-expanded={searchOpen}
          aria-label="Search address or coordinates"
          className={`flex h-8 w-8 items-center justify-center rounded-sm border transition-colors ${
            searchOpen
              ? 'border-[#00A8E8] bg-[#00A8E8] text-[#0B1F33]'
              : 'border-[#D0DCE5] bg-white/95 text-[#0F172A] hover:bg-[#EAF0F5] dark:border-[#284D6E] dark:bg-[#0B1F33]/95 dark:text-[#E6F1F8] dark:hover:bg-[#183652]'
          }`}
        >
          {searchOpen ? <X className="h-4 w-4" /> : <Search className="h-4 w-4" />}
        </button>

        {searchOpen && (
          <div className="my-0.5 w-[min(320px,calc(100vw-48px))] rounded-sm border border-[#D0DCE5] bg-white/96 p-2.5 text-[#0F172A] shadow-sm dark:border-[#284D6E] dark:bg-[#0B1F33]/96 dark:text-[#E6F1F8]">
            <div className="mb-1.5 flex items-center justify-between gap-2 text-[10px]">
              <span className="font-semibold">Locate Address or Coordinates</span>
              <span className="font-mono text-[#0077B6] dark:text-[#00A8E8]">EPSG:4326</span>
            </div>
            <LocationSearchBar
              compact
              autoFocus
              placeholder="Address, city, or 38.9698, -77.1228"
              onEscape={() => setSearchOpen(false)}
              onSelectLocation={(lat, lon, label, source) => {
                setSearchOpen(false);
                onSelectSearchLocation(lat, lon, label, source);
              }}
            />
          </div>
        )}

        <button
          type="button"
          onClick={fitWatershed}
          disabled={!snapshot && !searchBBox}
          title="Fit Active Watershed"
          className="mt-1 flex h-8 w-8 items-center justify-center rounded-sm border border-[#D0DCE5] bg-white/95 text-[#0F172A] transition-colors hover:bg-[#EAF0F5] disabled:cursor-not-allowed disabled:opacity-40 dark:border-[#284D6E] dark:bg-[#0B1F33]/95 dark:text-[#E6F1F8] dark:hover:bg-[#183652]"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={fitBBox}
          disabled={!searchBBox}
          title="Fit Search Bounding Box"
          className="flex h-8 w-8 items-center justify-center rounded-sm border border-[#D0DCE5] bg-white/95 text-[#0F172A] transition-colors hover:bg-[#EAF0F5] disabled:cursor-not-allowed disabled:opacity-40 dark:border-[#284D6E] dark:bg-[#0B1F33]/95 dark:text-[#E6F1F8] dark:hover:bg-[#183652]"
        >
          <ScanSearch className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Cursor EPSG:4326 readout */}
      <div
        className={`pointer-events-none absolute bottom-3 left-32 rounded-sm border px-2 py-0.5 font-mono text-[10px] tabular-nums ${
          darkMode
            ? 'border-[#284D6E] bg-[#0B1F33]/90 text-[#E6F1F8]'
            : 'border-[#D0DCE5] bg-white/90 text-[#0F172A]'
        }`}
      >
        {cursorCoord
          ? `EPSG:4326  ${cursorCoord.lat.toFixed(6)}, ${cursorCoord.lon.toFixed(6)}`
          : targetLocation
            ? `EPSG:4326  ${targetLocation.lat.toFixed(6)}, ${targetLocation.lon.toFixed(6)}`
            : 'EPSG:4326  Drag to pan · Scroll to zoom · Click to pin point'}
      </div>

      {/* Gauge / Inactive Site Hover Tooltip */}
      {hoverInfo && hoverInfo.gauge && (
        <div
          style={{
            left: Math.min(hoverInfo.x + 14, (containerRef.current?.clientWidth ?? 800) - 240),
            top: Math.max(12, hoverInfo.y - 72),
          }}
          className="pointer-events-none absolute z-20 w-56 rounded-sm border border-[#D0DCE5] bg-white/96 p-2 text-[11px] dark:border-[#284D6E] dark:bg-[#0B1F33]/96"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono font-semibold text-[#0F172A] dark:text-[#E6F1F8]">
              {/^\d+$/.test(hoverInfo.gauge.siteCode) ? 'USGS' : 'NWPS'} {hoverInfo.gauge.siteCode}
            </span>
            <span
              className="font-mono text-[10px] font-semibold"
              style={{ color: RISK_META[hoverInfo.gauge.currentRisk].colorHex }}
            >
              {RISK_META[hoverInfo.gauge.currentRisk].glyph}{' '}
              {RISK_META[hoverInfo.gauge.currentRisk].shortBadge}
            </span>
          </div>
          <div className="mt-0.5 truncate text-[10px] text-[#486581] dark:text-[#A6C0D6]">
            {hoverInfo.gauge.name}
          </div>
          {hoverInfo.gauge.basinRelation && (
            <div
              className={`mt-1 font-mono text-[9px] font-semibold uppercase ${
                hoverInfo.gauge.basinRelation === 'in-basin'
                  ? 'text-[#1B8A5A] dark:text-[#34D399]'
                  : hoverInfo.gauge.basinRelation === 'out-of-basin'
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-[#0284C7] dark:text-[#38BDF8]'
              }`}
            >
              {hoverInfo.gauge.basinRelation === 'in-basin'
                ? 'Inside target HUC-12'
                : hoverInfo.gauge.basinRelation === 'upstream-network'
                  ? 'Upstream on connected stream'
                  : hoverInfo.gauge.basinRelation === 'downstream-same-stream'
                    ? 'Downstream on same reach'
                    : 'Outside target HUC-12 (different river)'}
            </div>
          )}
          <div className="mt-1.5 flex items-center justify-between border-t border-[#EAF0F5] pt-1 font-mono text-[10px] tabular-nums dark:border-[#284D6E]">
            <span>
              {hoverInfo.gauge.currentStageFt != null
                ? `${hoverInfo.gauge.currentStageFt.toFixed(2)} ft`
                : 'N/A'}
            </span>
            <span>
              {hoverInfo.gauge.currentFlowCfs != null
                ? `${hoverInfo.gauge.currentFlowCfs.toLocaleString()} cfs`
                : 'N/A'}
            </span>
            <span>{hoverInfo.gauge.distanceKm.toFixed(1)} km</span>
          </div>
        </div>
      )}
      {hoverInfo && hoverInfo.inactiveSite && (
        <div
          style={{
            left: Math.min(hoverInfo.x + 14, (containerRef.current?.clientWidth ?? 800) - 260),
            top: Math.max(12, hoverInfo.y - 72),
          }}
          className="pointer-events-none absolute z-20 w-60 rounded-sm border border-[#94A3B8] bg-white/96 p-2 text-[11px] dark:border-[#475569] dark:bg-[#0B1F33]/96"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono font-semibold text-[#0F172A] dark:text-[#E6F1F8]">
              USGS {hoverInfo.inactiveSite.siteCode}
            </span>
            <span className="font-mono text-[9px] font-semibold uppercase text-amber-600 dark:text-amber-400">
              Non-live
            </span>
          </div>
          <div className="mt-0.5 truncate text-[10px] text-[#486581] dark:text-[#A6C0D6]">
            {hoverInfo.inactiveSite.name}
          </div>
          <div className="mt-1 text-[10px] font-medium text-[#334155] dark:text-[#CBD5E1]">
            {hoverInfo.inactiveSite.statusLabel}
          </div>
          <div className="mt-1 flex items-center justify-between border-t border-[#EAF0F5] pt-1 font-mono text-[9.5px] text-[#64748B] dark:border-[#284D6E] dark:text-[#8DA9C4]">
            <span>Inside HUC-12</span>
            <span>{hoverInfo.inactiveSite.distanceKm.toFixed(1)} km</span>
          </div>
        </div>
      )}
    </div>
  );
};

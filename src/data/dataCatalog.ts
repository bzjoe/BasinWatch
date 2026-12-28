/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { LatLon, SearchBBox } from '../types/hydrology';

export interface DataSourceSpec {
  id: string;
  layerName: string;
  provider: string;
  role: string;
  format: string;
  crs: string;
  phaseWired: string;
  urlTemplate: string;
  spatialParams: string;
  fieldsAndFiltering: string;
  fallbackBehavior: string;
  buildLiveUrl: (loc: LatLon, bbox: SearchBBox) => string;
}

export const DATA_SOURCES: DataSourceSpec[] = [
  {
    id: 'usgs-topo-tiles',
    layerName: 'USGS Topo Basemap (Exclusive)',
    provider: 'USGS The National Map',
    role: 'Only portal basemap (no aerial imagery or secondary basemaps)',
    format: 'Raster XYZ tiles (256×256 px PNG)',
    crs: 'EPSG:3857 (Web Mercator)',
    phaseWired: 'p1 · Active Now',
    urlTemplate:
      'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}',
    spatialParams:
      'OpenLayers XYZ source with maxZoom: 16 native tiles; View uses constrainResolution: false and unrestricted zoom (overscales past LOD 16).',
    fieldsAndFiltering: 'Topographic contours, hydrography, roads, PLSS, elevation labels.',
    fallbackBehavior: 'Tiles upscale smoothly past native LOD 16 with zero blank lockout.',
    buildLiveUrl: () =>
      'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer',
  },
  {
    id: 'usgs-wbd-huc12',
    layerName: 'WBD HUC-12 Watershed Boundary',
    provider: 'USGS National Map WBD (Layer 6)',
    role: 'Delineates drainage polygon & area used in NRCS TR-55 runoff',
    format: 'ArcGIS REST JSON (rings)',
    crs: 'inSR=4326, outSR=4326',
    phaseWired: 'p2 · Live Fetch',
    urlTemplate:
      'https://hydro.nationalmap.gov/arcgis/rest/services/wbd/MapServer/6/query?geometry={lon},{lat}&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=huc12,name,areasqkm,areaacres,states&returnGeometry=true&maxAllowableOffset=0.0002&outSR=4326&f=json',
    spatialParams: 'Point-in-polygon intersect using EPSG:4326 target coordinate with maxAllowableOffset=0.0002° (~22 m).',
    fieldsAndFiltering:
      'Reads huc12, name, areasqkm, areaacres, states. Prevents multi-megabyte riverine polygons (e.g., 7.9 MB / 199k verts) while retaining full ~22 m boundary detail and ~160-vertex simplified rings.',
    fallbackBehavior:
      '12-vertex synthetic ellipse (radiusDegLat = 0.032°, 38.5 km² / 14.8 mi², isEstimatedFallback = true).',
    buildLiveUrl: (loc) =>
      `https://hydro.nationalmap.gov/arcgis/rest/services/wbd/MapServer/6/query?geometry=${loc.lon.toFixed(6)},${loc.lat.toFixed(6)}&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=huc12,name,areasqkm,areaacres,states&returnGeometry=true&outSR=4326&f=json`,
  },
  {
    id: 'usgs-wbd-huc8',
    layerName: 'WBD HUC-8 Sub-Basin Boundary',
    provider: 'USGS National Map WBD (Layer 4)',
    role: 'Parent sub-basin identifier & toggleable polygon overlay (Phase 3)',
    format: 'ArcGIS REST JSON (rings)',
    crs: 'inSR=4326, outSR=4326',
    phaseWired: 'p3 · Live Overlay',
    urlTemplate:
      'https://hydro.nationalmap.gov/arcgis/rest/services/wbd/MapServer/4/query?geometry={lon},{lat}&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=huc8,name,areasqkm,areaacres&returnGeometry=true&maxAllowableOffset=0.003&outSR=4326&f=json',
    spatialParams: 'Point-in-polygon intersect with server-side generalization (maxAllowableOffset=0.003°).',
    fieldsAndFiltering: 'Reads huc8, name, areasqkm, areaacres, and polygon rings.',
    fallbackBehavior: 'First 8 digits of huc12, or "UNASSIGNED".',
    buildLiveUrl: (loc) =>
      `https://hydro.nationalmap.gov/arcgis/rest/services/wbd/MapServer/4/query?geometry=${loc.lon.toFixed(6)},${loc.lat.toFixed(6)}&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=huc8,name,areasqkm,areaacres&returnGeometry=true&maxAllowableOffset=0.003&outSR=4326&f=json`,
  },
  {
    id: 'usgs-nldi-flowlines',
    layerName: 'NLDI Upstream Flowlines & Gauge Network',
    provider: 'USGS Water Data (NLDI / NHDPlus)',
    role: 'Draws upstream mainstem NHDPlus flowlines (80 km) and flags hydrologically upstream mainstem (UM) and tributary (UT) gauges',
    format: 'GeoJSON (LineString / Point)',
    crs: 'EPSG:4326',
    phaseWired: 'p3 · Live Overlay & Filter',
    urlTemplate:
      'https://api.water.usgs.gov/nldi/linked-data/nwissite/USGS-{siteCode}/navigation/UM/flowlines?distance=80  (+ UM/nwissite & UT/nwissite)',
    spatialParams:
      'Navigates from nearest USGS gauge (≤35 km) or falls back to /comid/position?coords=POINT(lon lat). Fetches 80 km UM flowlines, 80 km UM gauges, and 50 km UT gauges.',
    fieldsAndFiltering:
      'Reads nhdplus_comid, LineString/MultiLineString coordinates, and identifier (USGS-prefixed) to tag matching gauges as isUpstream (mainstem or tributary).',
    fallbackBehavior: 'Leaves flowlines empty and keeps all bounding-box gauges unmarked when outside NHDPlus coverage.',
    buildLiveUrl: (loc) =>
      `https://api.water.usgs.gov/nldi/linked-data/comid/position?coords=POINT(${loc.lon.toFixed(6)}%20${loc.lat.toFixed(6)})`,
  },
  {
    id: 'usgs-ogc-latest',
    layerName: 'USGS Water Data OGC (Latest Stage)',
    provider: 'USGS Water Data APIs',
    role: 'Active gage-height observations (parameter 00065) supplementing NWPS coverage',
    format: 'OGC GeoJSON (f=json)',
    crs: 'EPSG:4326',
    phaseWired: 'p2 · Live Fetch',
    urlTemplate:
      'https://api.waterdata.usgs.gov/ogcapi/v0/collections/latest-continuous/items?f=json&bbox={minLon},{minLat},{maxLon},{maxLat}&parameter_code=00065&limit=50',
    spatialParams: 'Adaptive bounding box: ±0.45° primary, expands to ±0.95° if zero stations.',
    fieldsAndFiltering:
      'Modern CORS-enabled replacement for legacy waterservices.usgs.gov/nwis/iv (which intermittently times out in browsers). Reads monitoring_location_id, value (ft), and time.',
    fallbackBehavior: 'Paired with NOAA NWPS v1; ungauged synthetic depth profile if both return empty.',
    buildLiveUrl: (_loc, b) =>
      `https://api.waterdata.usgs.gov/ogcapi/v0/collections/latest-continuous/items?f=json&bbox=${b.minLon.toFixed(6)},${b.minLat.toFixed(6)},${b.maxLon.toFixed(6)},${b.maxLat.toFixed(6)}&parameter_code=00065&limit=50`,
  },
  {
    id: 'noaa-nwps-gauges',
    layerName: 'NWPS Gauges, Flood Categories & RFC Stageflow Forecast',
    provider: 'NOAA National Water Prediction Service',
    role: 'Primary live river gauges, official Action/Minor/Moderate/Major stages, 24h observed hydrograph, and authoritative RFC forecast.data crest series',
    format: 'JSON',
    crs: 'srid=EPSG_4326',
    phaseWired: 'p2 · Live Fetch',
    urlTemplate:
      'https://api.water.noaa.gov/nwps/v1/gauges?bbox.xmin={minLon}&bbox.ymin={minLat}&bbox.xmax={maxLon}&bbox.ymax={maxLat}&srid=EPSG_4326 -> /gauges/{lid} -> /gauges/{lid}/stageflow',
    spatialParams: 'Adaptive bbox (±0.45° / ±0.95°); enriches nearest 8 gauges with /detail and nearest 2 (+ on-demand selection) with /stageflow.',
    fieldsAndFiltering:
      'Reads rfc.abbreviation, usgsId, observed & forecast stageflow series (primary, secondary, secondaryUnits/secondaryUnit, validTime, forecast.issuedTime), converts kcfs → cfs, reads flood.categories.{action,minor,moderate,major}.stage, and filters sentinel values <= -900.0.',
    fallbackBehavior: 'Uses local NRCS TR-55 projection when no official RFC forecast is published, and Hydraulic Bankfull Estimate when flood categories are absent.',
    buildLiveUrl: (_loc, b) =>
      `https://api.water.noaa.gov/nwps/v1/gauges?bbox.xmin=${b.minLon.toFixed(6)}&bbox.ymin=${b.minLat.toFixed(6)}&bbox.xmax=${b.maxLon.toFixed(6)}&bbox.ymax=${b.maxLat.toFixed(6)}&srid=EPSG_4326`,
  },
  {
    id: 'noaa-catfim',
    layerName: 'NOAA Static Stage-Based CatFIM (Gage Flood Map)',
    provider: 'NOAA/NWS National Water Center',
    role: 'Official HAND-derived flood inundation polygons at Action/Minor/Moderate/Major/Record thresholds (±5 mi of mapped AHPS gauge)',
    format: 'ArcGIS FeatureServer GeoJSON',
    crs: 'EPSG:4326 (outSR=4326)',
    phaseWired: 'p3 · Live Overlay',
    urlTemplate:
      'https://maps.water.noaa.gov/server/rest/services/fim_libs/static_stage_based_catfim/FeatureServer/{0,3,6,9,12,13}/query?where=UPPER(ahps_lid)=\'{lid}\'&outSR=4326&f=geojson',
    spatialParams:
      'Attribute query by selected gauge NWS LID; Layer 0 checks mapped status and vertical datum (NAVD88), Layers 3/6/9/12/13 return threshold polygons simplified via maxAllowableOffset=0.0001°.',
    fieldsAndFiltering:
      'Reads mapped, status, fim_version, model_version, nws_data_zero_datum, nws_data_vertical_datum_name, magnitude, stage, and stage_src. Note: NOAA experimental static library covers ~60% US population.',
    fallbackBehavior: 'Shows unmapped status reason when NOAA marks a site mapped="no" or outside the static CatFIM library.',
    buildLiveUrl: () =>
      'https://maps.water.noaa.gov/server/rest/services/fim_libs/static_stage_based_catfim/MapServer',
  },
  {
    id: 'noaa-nws-alerts',
    layerName: 'Active Hydrologic & Storm Alerts',
    provider: 'NOAA National Weather Service',
    role: 'Official watches, advisories, warnings escalating risk tier',
    format: 'GeoJSON (application/geo+json)',
    crs: 'EPSG:4326',
    phaseWired: 'p2 · Live Fetch',
    urlTemplate: 'https://api.weather.gov/alerts/active?point={lat},{lon}',
    spatialParams: 'Point query in EPSG:4326.',
    fieldsAndFiltering:
      'Filters events matching flood | rain | storm | hurricane | hydro. Escalates Flash Flood Warning / Emergency -> MAJOR, Flood Warning -> MODERATE, Watch / Advisory -> ACTION.',
    fallbackBehavior: 'Empty bulletin list if unreachable or no active alerts.',
    buildLiveUrl: (loc) =>
      `https://api.weather.gov/alerts/active?point=${loc.lat.toFixed(6)},${loc.lon.toFixed(6)}`,
  },
  {
    id: 'noaa-nws-qpf',
    layerName: 'Gridpoint Hourly QPF (Primary)',
    provider: 'NOAA National Weather Service',
    role: 'Two-step forecast office resolution & hourly rainfall/PoP series',
    format: 'GeoJSON (application/geo+json)',
    crs: 'EPSG:4326',
    phaseWired: 'p2 · Live Fetch',
    urlTemplate:
      'https://api.weather.gov/points/{lat},{lon} -> properties.forecastGridData',
    spatialParams: 'Resolves NWS office (cwa) and forecast grid cell (gridX, gridY).',
    fieldsAndFiltering:
      'Expands ISO-8601 validTime intervals (PT1H, PT6H, P1D); converts quantitativePrecipitation mm / 25.4 evenly across hours; reads probabilityOfPrecipitation; takes up to 72 hrs.',
    fallbackBehavior: 'Falls back automatically to Open-Meteo hourly forecast.',
    buildLiveUrl: (loc) =>
      `https://api.weather.gov/points/${loc.lat.toFixed(6)},${loc.lon.toFixed(6)}`,
  },
  {
    id: 'open-meteo-qpf',
    layerName: 'Hourly QPF (Fallback)',
    provider: 'Open-Meteo Forecast API',
    role: 'Global precipitation backup when NWS gridpoint QPF is unavailable',
    format: 'JSON',
    crs: 'EPSG:4326',
    phaseWired: 'p2 · Live Fallback',
    urlTemplate:
      'https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}&hourly=precipitation,precipitation_probability&forecast_days=2&precipitation_unit=inch&timezone=UTC',
    spatialParams: 'Point query (latitude, longitude) in UTC.',
    fieldsAndFiltering: 'Reads hourly.time, hourly.precipitation (in), hourly.precipitation_probability (%).',
    fallbackBehavior: 'Labels forecast as "QPF Unavailable" if both NWS and Open-Meteo fail.',
    buildLiveUrl: (loc) =>
      `https://api.open-meteo.com/v1/forecast?latitude=${loc.lat.toFixed(6)}&longitude=${loc.lon.toFixed(6)}&hourly=precipitation,precipitation_probability&forecast_days=2&precipitation_unit=inch&timezone=UTC`,
  },
  {
    id: 'streamstats-delineate',
    layerName: 'StreamStats Pour-Point Delineation (SSDelineate)',
    provider: 'USGS StreamStats v4.41',
    role: 'High-resolution pour-point watershed polygon (tightens TR-55 runoff area when snapped onto StreamGrid)',
    format: 'JSON / GeoJSON (CORS *)',
    crs: 'EPSG:4326',
    phaseWired: 'p3 · Live Overlay',
    urlTemplate:
      'https://streamstats.usgs.gov/ss-delineate/v1/delineate/sshydro/{STATE}?lat={lat}&lon={lon}',
    spatialParams:
      'Point coordinate in decimal degrees; tries border states from HUC-12 states attribute on 404. Legacy /streamstatsservices/watershed.geojson is retired (404).',
    fieldsAndFiltering:
      'Reads globalwatershed GeoJSON Polygon and Shape_Area; rejects unsnapped micro-polygons < 0.05 sq mi (130,000 m²).',
    fallbackBehavior:
      'Falls back seamlessly to USGS NLDI contributing basin or WBD HUC-12 when pin is off-grid or state is under maintenance.',
    buildLiveUrl: (loc) =>
      `https://streamstats.usgs.gov/ss-delineate/v1/delineate/sshydro/WV?lat=${loc.lat.toFixed(6)}&lon=${loc.lon.toFixed(6)}`,
  },
  {
    id: 'streamstats-streamgrid',
    layerName: 'StreamStats Raster StreamGrid Snap Layer',
    provider: 'USGS StreamStats GIS (ArcGIS 11.5)',
    role: 'Exact blue raster channel grid used by StreamStats for pour-point snapping (visible z ≥ 14)',
    format: 'ArcGIS ImageArcGISRest (png32 transparent)',
    crs: 'EPSG:3857 (export) / state MapServer',
    phaseWired: 'p3 · Live Snap Overlay',
    urlTemplate:
      'https://gis.streamstats.usgs.gov/arcgis/rest/services/stateServices/{state}/MapServer?f=json',
    spatialParams:
      'Auto-discovers StreamGrid raster layer ID per state (e.g., WV = 158, OH = 113), minScale = 36112 (~z14+).',
    fieldsAndFiltering: 'Dynamic ImageArcGISRest overlay toggled via Layers rail or Snap to StreamGrid action.',
    fallbackBehavior: 'Hidden safely if state MapServer is unavailable or zoomed out past z13.5.',
    buildLiveUrl: () =>
      'https://gis.streamstats.usgs.gov/arcgis/rest/services/stateServices/wv/MapServer?f=json',
  },
  {
    id: 'streamstats-gagestats',
    layerName: 'USGS GageStats 2.0 Historical Benchmarks',
    provider: 'USGS StreamStats GageStats v2.0',
    role: 'Published flow-duration, flood-frequency, CONTDA drainage area, years of record & citations for selected gauge',
    format: 'JSON (CORS *)',
    crs: 'EPSG:4326',
    phaseWired: 'p3 · Live Fetch',
    urlTemplate: 'https://streamstats.usgs.gov/gagestatsservices/stations/{siteCode}',
    spatialParams: 'Keyed by 8-digit USGS streamgage siteCode (paired with NSS v3.0.0 regions service).',
    fieldsAndFiltering: 'Reads CONTDA/DRNAREA, isRegulated, statistics[].value, yearsofRecord, citationURL.',
    fallbackBehavior: 'Card omitted and GeoPackage table gagestats_benchmarks flagged NOT_USED if unmapped.',
    buildLiveUrl: () =>
      'https://streamstats.usgs.gov/gagestatsservices/stations/03206000',
  },
  {
    id: 'osm-nominatim-geocode',
    layerName: 'Address & Place Geocoding (Primary)',
    provider: 'OpenStreetMap Nominatim',
    role: 'Converts street addresses, cities, and place names to EPSG:4326 coordinates',
    format: 'JSON',
    crs: 'EPSG:4326',
    phaseWired: 'p1 · Active Now',
    urlTemplate:
      'https://nominatim.openstreetmap.org/search?format=json&limit=5&countrycodes=us&q={query}',
    spatialParams: 'US-filtered text search; decimal coordinates bypass network completely.',
    fieldsAndFiltering: 'Reads display_name, lat, lon.',
    fallbackBehavior: 'Falls back to Open-Meteo Geocoding API if unavailable or empty.',
    buildLiveUrl: (loc) =>
      `https://nominatim.openstreetmap.org/search?format=json&limit=5&countrycodes=us&q=${encodeURIComponent(
        `${loc.lat.toFixed(6)}, ${loc.lon.toFixed(6)}`,
      )}`,
  },
  {
    id: 'open-meteo-geocode',
    layerName: 'Place Geocoding (Fallback)',
    provider: 'Open-Meteo Geocoding API',
    role: 'Backup city/town search when Nominatim is unavailable or returns no match',
    format: 'JSON',
    crs: 'EPSG:4326',
    phaseWired: 'p1 · Active Fallback',
    urlTemplate:
      'https://geocoding-api.open-meteo.com/v1/search?name={query}&count=5&language=en&format=json',
    spatialParams: 'Text place-name query returning up to 5 candidates.',
    fieldsAndFiltering: 'Reads name, admin1, country_code, latitude, longitude.',
    fallbackBehavior: 'Prompts user to enter decimal lat/lon or click map directly.',
    buildLiveUrl: () =>
      'https://geocoding-api.open-meteo.com/v1/search?name=Bethesda&count=5&language=en&format=json',
  },
];

export const KNOWN_GIS_LIMITATIONS = [
  {
    id: 'vertex-downsampling',
    title: 'WBD Polygon Vertex Downsampling',
    detail:
      'The Android client thins WBD HUC-12 rings via step = max(1, ringLength / 160) for mobile rendering performance. Phase 3 adds a desktop toggle to inspect full-resolution vs simplified vertices.',
  },
  {
    id: 'centroid-approx',
    title: 'Arithmetic Vertex-Average Centroid',
    detail:
      'The displayed centroid averages polygon ring vertex coordinates rather than computing a true area-weighted geometric centroid (which matters for irregular or concave catchments).',
  },
  {
    id: 'spherical-bbox',
    title: 'Spherical Distance & Fixed-Degree BBox',
    detail:
      'Station distances use spherical Haversine (R = 6,371.0 km) rather than WGS84 geodesic (Vincenty/Karney). The ±0.45° / ±0.95° search bbox narrows east–west as cos(latitude) increases.',
  },
  {
    id: 'browser-headers',
    title: 'Browser Fetch Header Restrictions',
    detail:
      'Unlike Android OkHttp, web browsers forbid setting a custom User-Agent header on fetch requests. Live queries send standard Accept: application/geo+json, application/json headers.',
  },
  {
    id: 'basin-mainstem-routing',
    title: 'HUC-12 Runoff vs Mainstem Gauge Routing',
    detail:
      'Excess runoff is generated over the HUC-12 drainage area (areasqkm) while stage baseline and thresholds belong to the selected USGS gauge, scaled by clamp(1 / (1 + distKm / 45), 0.35, 1.0).',
  },
];

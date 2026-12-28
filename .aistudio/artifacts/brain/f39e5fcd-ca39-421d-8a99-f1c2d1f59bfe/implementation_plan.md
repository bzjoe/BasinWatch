# BasinWatch Desktop — GIS Map Portal Implementation Plan

BasinWatch Desktop is reframed from a phone-style dashboard into a **map-first GIS hydrology portal** built for local development and static GitHub deployment. Every view centers on the live spatial map, exposes the exact federal sites, endpoints, projections, and parameters driving each readout, and documents how the hydrology and spatial-join pipeline functions—delivered in five interactive phases you can inspect and test step by step.

## User Review & Critical Decisions

> [!IMPORTANT]
> Because you are a GIS subject matter expert, this revised plan makes the **interactive map the primary workspace**, adds a built-in **Data Catalog & Live Query Inspector** referencing every exact URL and field from your Android codebase, and flags real geospatial nuances (downsampling, centroid approximation, Haversine vs geodesic, degree-based bboxes) rather than hiding them.

- **Confirmed Direction**: Map-first portal layout powered by **OpenLayers**; **USGS Topo only** as the basemap with **no zoom restrictions** and no aerial photography; **alert-capable architecture only** (threshold evaluation & event hooks defined, desktop notifications and polling deferred until everything works locally); **consistent phase-and-version naming scheme** for every exported download and build snapshot; full transparency into data sources, external sites, CRS/SRID assumptions, and hydrologic calculations; zero-backend static architecture suitable for local work and GitHub Pages; reuse of your existing BasinWatch emblem and watershed hero graphic; phased rollout.
- **Open Choice — Starting Theme Posture**: *Recommended default*: **Light Lab Slate** for crisp legibility beside topographic tiles, with **Deep Navy Observatory** dark mode available via a single toolbar toggle.
- **Open Choice — GIS Interoperability Scope**: Phase 3 adds **GeoJSON / CSV exports** (for dropping directly into QGIS or ArcGIS Pro), full-vs-simplified vertex inspection, and an optional **HUC-8 boundary polygon overlay**. Let me know if you want to adjust or prioritize any of those.
- **Open Choice — First Build Milestone**: *Recommended default*: Begin with **Phase 1** (Map-first shell, layers, baseline basin, 72h hydrograph, and the complete Data Catalog), or let me know if you prefer running **Phases 1 + 2** together to start immediately with live federal API calls.

---

## 1. Overview & Core Concept

- **What It Does**: A browser-based geospatial hydrology portal that renders HUC-12 watersheds, adaptive bounding-box search extents, USGS stream gauges, official NOAA flood thresholds, active NWS alerts, and precipitation forecasts on an interactive topographic map—paired with transparent NRCS TR-55 runoff modeling, a live HTTP/JSON query inspector, and SHA-256 insurance audit dossiers.
- **Target Audience / Persona**: GIS specialists, floodplain engineers, emergency managers, and technical property owners who want not just a flood status badge, but **auditable provenance**—exact source URLs, parameter codes, coordinate systems, spatial filters, and reproducible math.
- **Key Value**: Transforms scattered public federal GIS/hydrology services into one inspectable map portal with zero API keys, zero accounts, and clean static deployment.

---

## 2. User Experience & Visual Design

### Map-First GIS Portal Layout

On desktop (`1440px+`, gracefully responsive on smaller windows), the **interactive map is always front and center**, flanked by slim, collapsible GIS panels modeled after professional map portals:

1. **Compact Top Portal Ribbon (`44px`)**
   - BasinWatch emblem, active target coordinate (`lat, lon · EPSG:4326`) and HUC-12 label, single-line view switcher (**Map Portal**, **Data & Sources**, **Audit Ledger**, **Alerts**, **Methodology**), `Inspect Point` crosshair toggle, `My GPS`, theme toggle, and `Log Proof`.
2. **Left Rail — Layers & Spatial Controls (collapsible, ~300px)**
   - **Basemap**: Exclusively **USGS Topo** (`USGSTopo` National Map `XYZ` raster tile layer in OpenLayers, `EPSG:3857`) with **no zoom restrictions**—the tile source specifies native LOD 16 (`maxZoom: 16`) while the OpenLayers `View` allows continuous fractional zoom (`constrainResolution: false`, unrestricted zoom range) so tiles upscale seamlessly past LOD 16 with zero aerial photography. Includes a basemap opacity slider so you can dial back contours when examining vector overlays.
   - **Operational Overlays** (visibility checkbox + opacity slider + feature count):
     - `HUC-12 Watershed Boundary` (USGS WBD Layer 6)
     - `HUC-8 Sub-Basin Outline` (optional Phase 3 WBD Layer 4 geometry)
     - `Gauge Search BBox` (`±0.45°` primary or `±0.95°` expanded query window—makes spatial search coverage visually explicit)
     - `USGS Stream Gauges` (graduated markers colored by risk tier, synced with the attribute table)
     - `Spatial Routing Vector` (dashed connector from monitored point to selected gauge with Haversine distance & attenuation factor label)
     - `Monitored Target Pin` (GPS or clicked coordinate)
   - **Coordinate Inspector**: Validated decimal `lat / lon` inputs (`-85..85`, `-180..180`), `Fit Watershed`, and `Copy Coord`.
   - **Live Cursor Readout**: Bottom-left map HUD displaying cursor `lat, lon`, zoom level `z`, and current basemap CRS (`EPSG:3857` display / `EPSG:4326` data).
3. **Right Rail — Feature Attributes & Hydrology (collapsible, ~340px)**
   - **Watershed Attributes Card**: Raw WBD fields (`huc12`, `name`, `huc8`, `huc8Name`, `states`, `areasqkm`, `areaacres`, computed `areaSqMi`, vertex count, centroid, and `Official` vs `Synthetic Fallback` flag).
   - **Model Controls**: NRCS Curve Number selector (`Urban Impervious 88`, `Suburban Mixed 78`, `Agricultural 72`, `Forested Natural 62`) with instant recomputation of `S`, `Ia`, `Tc`, `Tp`, `qp`, peak stage, risk tier, and confidence score.
   - **4 Calibrated KPI Readouts**: Observed Stage + `dH/dt`, Projected Peak + lead time, 24h / 48h QPF, Small-Basin Peak Runoff (`cfs`).
   - **Nearby Gauges Attribute List**: Click any gauge row to re-route stage projections and highlight it on the map; displays `siteCode`, distance (`km`), stage (`ft`), flow (`cfs`), risk tier, and threshold provenance (`NOAA NWPS Official` vs `Hydraulic Bankfull Estimate`).
4. **Bottom Collapsible Tray (`220px–280px`)**
   - Tab A — **72h Stage & QPF Hydrograph**: Interactive SVG/Canvas timeline (`-24h` observed to `+48h` forecast) with hourly rainfall bars, dashed threshold lines (`ACT/MIN/MOD/MAJ`), vertical `NOW` anchor, and crosshair scrubber tooltip.
   - Tab B — **Active NWS Alerts**: Official hydrology/severe storm bulletins covering the target point with severity, effective/expiry window, and sender office.
   - Tab C — **Live Query & Provenance Inspector**: Real-time table of every HTTP request issued for the active location—exact clickable URL, provider, status code, latency (`ms`), feature/record count, fallback badge, and expandable raw JSON preview.
5. **Dedicated Portal Views** (accessible from the top ribbon without losing map state):
   - **Data & Sources Catalog**: Interactive documentation matrix listing every site, endpoint template, parameter code, spatial reference, sentinel filter, and fallback behavior—plus clickable live-link builders for the active coordinate.
   - **Audit Ledger (Insurance)**: `localStorage` history with deterministic `SHA-256` digests (`BW-YYYYMMDD-<HUC8>-<HASH6>`), methodology card, copy/download 4-section `.txt` verification dossier, delete, and JSON ledger import/export.
   - **Alerts (Thresholds & Future Delivery Hook)**: Displays active official NWS bulletins and lets you inspect/configure minimum trigger tiers (`ACTION`–`MAJOR`) using the deterministic risk-evaluation engine—**alert-capable by design**, while deferring browser notification permissions, background polling, and push delivery until everything works locally.
   - **Methodology & Help**: Step-by-step architecture walkthrough, complete rendered NRCS TR-55 & rating-curve formulas populated with the *active basin's live numbers*, GIS nuance/limitation disclosures, and the independent-tool disclaimer (not affiliated with or endorsed by NOAA or USGS).

### Visual Identity & Theme

- **Aesthetic Direction**: Precision GIS cartography and laboratory telemetry—monochromatic flat surfaces, crisp `1px` hairline borders, dense yet legible spatial controls, and zero decorative blur or pill clutter.
- **Color Palette & Tokens** (preserving your Android brand palette):
  - *Light Lab Slate (default)*: `--background: #F3F7FA`, `--surface: #FFFFFF`, `--surface-subtle: #EAF0F5`, `--border: #D0DCE5`, `--foreground: #0F172A`, `--muted: #486581`.
  - *Deep Navy Observatory (toggle)*: `--background: #071524`, `--surface: #10273D`, `--surface-subtle: #183652`, `--border: #284D6E`, `--foreground: #E6F1F8`, `--muted: #A6C0D6`.
  - *Hydrology Accents*: Deep Navy `#0B1F33`, Hydro Cyan `#0077B6`, Telemetry Cyan `#00A8E8`, Soft Ice `#E0F2FE`.
  - *Semantic Risk Tiers* (always paired with explicit text label + glyph, never hue alone): Normal `#1B8A5A`, Action `#D97706`, Minor `#EA580C`, Moderate `#DC2626`, Major `#9333EA`.
- **Typography & Assets**: `IBM Plex Sans` for UI labels/headers + `JetBrains Mono` with `tabular-nums` for every coordinate, gauge stage, flow rate, HTTP status, latency, and SHA-256 digest. Reuses your existing BasinWatch emblem and dark topographic watershed hero graphic directly inside the portal branding and catalog/methodology headers.

---

## 3. Data Sources, Exact Sites & GIS Specifications

Every live data source below is pulled straight from your uploaded Android implementation (`HydroApiClient` and `WatershedMapView`)—zero API keys required:

| Layer / Feed | Provider & Base URL | Format & CRS | Spatial / Query Parameters | Key Fields & Filtering Rules | Fallback Behavior |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **HUC-12 Watershed** | USGS National Map WBD `https://hydro.nationalmap.gov/arcgis/rest/services/wbd/MapServer/6/query` | ArcGIS JSON (`rings`), `inSR=4326`, `outSR=4326` | `geometry={lon},{lat}`, `geometryType=esriGeometryPoint`, `spatialRel=esriSpatialRelIntersects` | `huc12`, `name`, `areasqkm`, `areaacres`, `states`; Android downsamples rings via `step = max(1, len / 160)` | Synthetic 12-vertex ellipse (`radiusDegLat = 0.032°`, `38.5 km² / 14.8 mi²`, `isEstimatedFallback = true`) |
| **HUC-8 Sub-Basin** | USGS National Map WBD `https://hydro.nationalmap.gov/arcgis/rest/services/wbd/MapServer/4/query` | ArcGIS JSON (`returnGeometry=false` in Android; optional `true` in Phase 3) | Point-in-polygon intersect (`EPSG:4326`) | `huc8`, `name` | First 8 digits of `huc12` / `"UNASSIGNED"` |
| **Stream Gauges (24h)** | USGS NWIS Instantaneous Values `https://waterservices.usgs.gov/nwis/iv/` | WaterML-style JSON (`format=json`), `EPSG:4326` | `bBox={minLon},{minLat},{maxLon},{maxLat}`, `parameterCd=00065,00060,00045`, `period=PT24H`, `siteStatus=active` | `00065` stage (ft), `00060` flow (cfs), `00045` precip (in); filters values `<= -999.0`; sorts by Haversine distance, keeps top 15 | Primary `±0.45°` bbox; expands to `±0.95°` if zero stations return |
| **Official Flood Stages** | NOAA National Water Prediction Service `https://api.water.noaa.gov/nwps/v1/gauges` | JSON, `srid=EPSG_4326` | `bbox.xmin/ymin/xmax/ymax` matching NWIS bbox | Joined to NWIS via `usgsId`; reads `flood.categories.{action,minor,moderate,major}.stage`; filters values `<= -900.0` | Hydraulic bankfull estimate anchored to min 24h observed stage |
| **Active Flood Alerts** | NOAA National Weather Service `https://api.weather.gov/alerts/active` | GeoJSON (`application/geo+json`), `EPSG:4326` | `point={lat},{lon}` | Keeps events matching `flood`, `rain`, `storm`, `hurricane`, or `hydro`; escalates risk tier | Empty list if unavailable or no active alerts |
| **Hourly QPF (Primary)** | NOAA NWS Points & Gridpoint `https://api.weather.gov/points/{lat},{lon}` → `properties.forecastGridData` | GeoJSON, `EPSG:4326` | Two-step lookup via NWS forecast office grid (`cwa`, `gridX`, `gridY`) | `quantitativePrecipitation` (`mm / 25.4` divided evenly across ISO-8601 duration hours), `probabilityOfPrecipitation`; caps at 72 hrs | Falls back automatically to Open-Meteo if NWS grid fails or returns empty |
| **Hourly QPF (Fallback)** | Open-Meteo Forecast API `https://api.open-meteo.com/v1/forecast` | JSON, `EPSG:4326` | `hourly=precipitation,precipitation_probability`, `forecast_days=2`, `precipitation_unit=inch`, `timezone=UTC` | Hourly precipitation (in) and PoP (%) | Marked `"QPF Unavailable"` if both sources fail |
| **Topo Basemap (Only)** | USGS The National Map `https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}` | Raster tiles (`256px`), `EPSG:3857` | OpenLayers `XYZ` (`maxZoom: 16` source) with unrestricted smooth `View` zoom | Topographic contours, hydrography, roads, elevation labels (no aerial photography or secondary basemaps) | OpenLayers seamlessly overscales LOD 16 tiles at any deeper zoom |

> [!NOTE]
> **GIS Transparency — Known Limitations Inherited from the Android Codebase**
> Both this plan and the in-app Data Catalog clearly surface these technical details so you can evaluate or refine them later:
> 1. **Vertex Downsampling**: Android thins WBD rings to ~160 vertices for mobile performance; Phase 3 adds a toggle to inspect full-resolution vs simplified vertices.
> 2. **Vertex-Average Centroid**: The reported centroid is the arithmetic mean of ring vertices rather than an area-weighted geometric centroid.
> 3. **Spherical & Fixed-Degree Geometry**: Station distance uses spherical Haversine (`R = 6,371 km`) rather than WGS84 geodesic, and the `±0.45° / ±0.95°` bbox narrows east–west at higher latitudes.
> 4. **Browser Header Constraint**: Unlike Android OkHttp, web browsers disallow custom `User-Agent` headers on `fetch`; standard `Accept: application/geo+json, application/json` headers are sent instead.
> 5. **Basin vs Mainstem Routing**: Runoff is computed over the HUC-12 area (`areasqkm`) while stage baseline/thresholds come from the nearest selected USGS gauge, attenuated by `clamp(1 / (1 + distKm / 45), 0.35, 1.0)`.

---

## 4. Key Product Decisions & Trade-Offs

- **Map-First Portal vs Multi-Tab Card Dashboard**
  - *Chosen Approach*: Keep the **OpenLayers** map persistently visible as the primary stage, with collapsible GIS Layer Rail, Attribute/Hydrology Rail, and Bottom Time-Series/Query Tray.
  - *Why*: Matches how GIS professionals actually work—inspecting polygons, bboxes, gauges, hydrographs, and source JSON simultaneously while leveraging OpenLayers' native projection transforms (`EPSG:4326` ↔ `EPSG:3857`), vector styling, scale bar, and GeoJSON read/write utilities.
  - *Alternatives Considered*: Keeping the 5-tab mobile card layout wastes desktop screen area and hides spatial relationships.

- **Keyless Public Services & Static GitHub Pages Deployment**
  - *Chosen Approach*: Direct client-side `fetch` to USGS/NOAA/Open-Meteo + OpenLayers keyless `USGS Topo` tiles + `localStorage` persistence + Web Crypto `SHA-256` digests + relative Vite asset configuration.
  - *Why*: Zero API keys, zero server maintenance, and straightforward local development and GitHub Pages hosting.
  - *Alternatives Considered*: Backend proxies or cloud databases add setup and hosting overhead unrelated to exploring and sharing a public-data GIS portal.

- **Phased Development Roadmap (5 Interactive Milestones)**
  1. **Phase 1 (`p1` · `v0.1.0`) — Map-First Portal Shell, Offline GIS Layers & Data Catalog** *(Complete)*: Full-viewport **OpenLayers** map using **USGS Topo exclusively** with unrestricted smooth zoom, native scale bar & cursor coordinates, Layer Control Rail with opacity sliders & bbox overlay, Coordinate Inspector, Attribute/Hydrology Rail with exact TypeScript NRCS TR-55 engine, optional offline sample basins, collapsible 72h Hydrograph tray, and the complete **Data & Sources** catalog.
  2. **Phase 2 (`p2` · `v0.2.0`) — Live Federal Feeds & Query Provenance Inspector** *(Complete)*: Wired live USGS WBD (HUC-12/HUC-8), NOAA NWPS v1 (gauges, official flood categories, 24h observed stageflow, and **authoritative RFC official forecasts**), USGS Water Data OGC API (`latest-continuous`), NOAA NWS alerts & gridpoint QPF, and Open-Meteo fallback; added adaptive `0.45° → 0.95°` bbox visualization, crosshair click-to-inspect mode, NWS Active Bulletins tray tab, and the Query & Provenance Inspector (clickable URLs, latency, status, fallback badges, and versioned JSON provenance export).
  3. **Phase 3 (`p3` · `v0.3.0`) — GIS Analysis & Interoperability Tools**: Toggleable **HUC-8 boundary polygon overlay**, **USGS NLDI / NHDPlus flowline visual overlay** (upstream/downstream reach geometry for hydrologic connectivity context), **Full vs Simplified geometry** vertex toggle, native OpenLayers **GeoJSON export** (HUC-12, HUC-8, gauge points, search bbox, spatial join line for QGIS/ArcGIS Pro), **CSV export** (gauge table & hydrograph), and sortable gauge attribute table.
  4. **Phase 4 (`p4` · `v0.4.0`) — Insurance Audit Ledger & Dossier Tools**: `localStorage`-persisted audit log, Web Crypto `SHA-256` digests (`BW-YYYYMMDD-<HUC8>-<HASH6>`), methodology card, copy/download `.txt` verification dossier, delete, and JSON backup import/export.
  5. **Phase 5 (`p5` · `v0.5.0`) — Alert-Capable Hooks, Methodology Guide & Local/GitHub Polish**: Define clean alert-evaluation hooks and saved threshold preferences (without implementing browser notification delivery or background polling yet), complete the live-populated Operations & Methodology Guide, keyboard polish, and local/GitHub Pages static build readiness (`v1.0.0` reserved for the first full post-validation release).
  6. **Additional Features (Final Phase)**: Deferred convenience enhancements—desktop **My GPS** geolocation button and an **in-tray expandable raw JSON preview** inside the Query Log (currently opens raw JSON in a new tab).

- **Standardized Download & Release Naming Scheme**
  - *Canonical Pattern*: `basinwatch_p<phase>_v<major>.<minor>.<patch>_<artifact>_<scope-id>_<YYYYMMDDTHHmmZ>.<ext>`
  - *Why*: Lowercase ASCII with `_` field separators, `-` within slugs/IDs, zero spaces, and basic ISO-8601 UTC timestamps keep every file Windows/macOS/Linux-safe, GIS-catalog friendly, and chronologically sortable—driven by a single centralized `APP_PHASE` / `APP_VERSION` constant shown in the portal footer and embedded inside exported JSON/GeoJSON/TXT headers (`basinwatch_phase`, `basinwatch_version`, `exported_at_utc`, `crs`) so provenance survives renaming.

| Download Type | Example Filename |
| :--- | :--- |
| **Query Provenance Trace (JSON)** | `basinwatch_p2_v0.2.0_query-trace_020700100104_20261220T2200Z.json` |
| **HUC-12 Watershed (GeoJSON)** | `basinwatch_p3_v0.3.0_huc12_020700100104_20261220T2200Z.geojson` |
| **Full Portal Bundle (GeoJSON)** | `basinwatch_p3_v0.3.0_portal-bundle_020700100104_20261220T2200Z.geojson` |
| **Nearby Gauges Table (CSV)** | `basinwatch_p3_v0.3.0_gauges_020700100104_20261220T2200Z.csv` |
| **72h Hydrograph Series (CSV)** | `basinwatch_p3_v0.3.0_hydrograph-72h_01646500_20261220T2200Z.csv` |
| **Verification Dossier (TXT)** | `basinwatch_p4_v0.4.0_dossier_BW-20261220-02070010-A1B2C3_20261220T2200Z.txt` |
| **Audit Ledger Backup (JSON)** | `basinwatch_p4_v0.4.0_audit-ledger_all_20261220T2200Z.json` |
| **Source / Build Snapshot (ZIP / Tag)** | `basinwatch_p1_v0.1.0_source.zip` · git tag `p1-v0.1.0` |

---

## 5. Technical Architecture & Data Strategy

### System Architecture Diagram

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                    BasinWatch Desktop — GIS Portal                      │
│                                                                         │
│  ┌───────────────────────────────────────────────────────────────────┐  │
│  │  Portal Ribbon (Logo · Target EPSG:4326 · Views · Inspect · GPS)  │  │
│  └───────────────────────────────────────────────────────────────────┘  │
│                                   │                                     │
│  ┌──────────────────┬─────────────┴─────────────┬────────────────────┐  │
│  │  Left GIS Rail   │  Primary OpenLayers Map   │  Right Attribute   │  │
│  │ • USGS Topo Only │ • USGS Topo (Free Zoom)   │   & Model Rail     │  │
│  │ • Overlay Toggle │ • HUC-12 / HUC-8 Polygons │ • WBD Attributes   │  │
│  │   & Opacity      │ • 0.45° / 0.95° BBox      │ • CN Preset Tuner  │  │
│  │ • Coord Input    │ • Risk-Colored Gauges     │ • 4 KPI Readouts   │  │
│  │ • Cursor HUD     │ • Spatial Routing Vector  │ • Gauge Table      │  │
│  └──────────────────┴─────────────┬─────────────┴────────────────────┘  │
│                                   │                                     │
│  ┌────────────────────────────────┴──────────────────────────────────┐  │
│  │  Bottom Docked Tray: [72h Hydrograph] [NWS Alerts] [Query Log]    │  │
│  └────────────────────────────────┬──────────────────────────────────┘  │
│                                   ▼                                     │
│  ┌───────────────────────────────────────────────────────────────────┐  │
│  │          Central Portal State & Spatial Controller                │  │
│  └───────┬───────────────────────┬──────────────────────────┬────────┘  │
│          │                       │                          │           │
│          ▼                       ▼                          ▼           │
│  ┌────────────────┐    ┌──────────────────┐     ┌────────────────────┐  │
│  │Hydrology Engine│    │ Federal Telemetry│     │ Interop, Audit &   │  │
│  │ (Pure TS Math) │    │  & Trace Logger  │     │ Local Persistence  │  │
│  │                │    │                  │     │                    │  │
│  │ • Haversine    │    │ • WBD HUC12/HUC8 │     │ • GeoJSON / CSV    │  │
│  │ • Bankfull Est │    │ • NWIS PT24H IV  │     │ • localStorage     │  │
│  │ • dH/dt (3hr)  │    │ • NWPS Threshold │     │ • Web Crypto       │  │
│  │ • NRCS TR-55   │    │ • NWS Alerts/QPF │     │   SHA-256 Digest   │  │
│  │ • SCS Unit Hyd │    │ • Open-Meteo Fbk │     │ • TXT Dossier Gen  │  │
│  │ • Q^0.40 Curve │    │ • URL/JSON Trace │     │ • Alert Hook Ready │  │
│  └────────────────┘    └──────────────────┘     └────────────────────┘  │
└─────────────────────────────────────────────────────────────────────────┘
```

### How the Hydrology & Spatial Pipeline Functions

1. **Spatial Intersect & Query Extent**: Given target `(lat, lon)` in `EPSG:4326`, the portal queries USGS WBD Layer 6 (HUC-12 polygon) and Layer 4 (HUC-8 metadata) in parallel. Concurrently, it computes a `±0.45°` bounding box (~50 km latitudinally) and queries USGS NWIS and NOAA NWPS; if zero active gauges exist, it expands automatically to `±0.95°` (~105 km) and draws the active box on the map.
2. **Attribute Join & Quality Filtering**: NWIS time series (`00065`, `00060`, `00045`) are grouped by `siteCode`, stripping sentinel values `<= -999.0`. NOAA NWPS flood-stage categories are joined by `usgsId`, stripping values `<= -900.0`. Stations without official thresholds fall back to hydraulic bankfull estimates (`action = base + max(2.5, spread * 1.4)`, then `+1.8 / +2.5 / +3.5 ft`).
3. **Precipitation Resolution**: NWS `/points` resolves the forecast office (`cwa`) and grid `(gridX, gridY)` and expands ISO-8601 `validTime` durations (`mm / 25.4` evenly across hours). If empty or unreachable, Open-Meteo supplies 48h hourly precipitation (`in`) and PoP (`%`).
4. **Deterministic NRCS TR-55 & Unit Hydrograph**:
   - Potential retention `S = (1000 / CN) - 10`, initial abstraction `Ia = 0.2S`, Time of Concentration `Tc = clamp(0.85 × A^0.38, 0.8, 18.0)` hr, lag `0.6 × Tc`, unit peak time `Tp = max(0.5, 0.5 + lag)`, peak factor `qp = 484 × A / Tp`.
   - Hourly cumulative excess runoff `Q = (P - Ia)² / (P - Ia + S)` is differentiated into incremental pulses and convolved with a triangular unit hydrograph (`Tb = 2.67 × Tp`, kernel clamped `3..36` hrs).
5. **Stage-Discharge Routing & Risk Escalation**:
   - Distance attenuation `clamp(1 / (1 + dKm / 45), 0.35, 1.0)` scales runoff onto the selected gauge's baseflow (`max(15, flow)` or `1.6 × A`). Stage delta uses a power-law relation `ratingScale × (((Q0 + ΔQ) / Q0)^0.40 - 1)` plus decaying 3-hour `dH/dt` momentum.
   - Final risk tier takes the maximum severity of projected peak stage vs escalated NWS alerts (`Flash Flood Warning / Emergency → MAJOR`, `Flood Warning → MODERATE`, `Flood Watch / Advisory → ACTION`). Confidence starts at `94%` with explicit deductions for ungauged (`-32`), `>25 km` (`-12`), `>60 km` (`-14`), estimated thresholds (`-6`), fallback polygon (`-10`), and missing QPF (`-15`), clamped `35–98%`.
6. **Provenance Trace Capture**: Every API call writes a structured trace record (`endpoint`, `provider`, `url`, `status`, `durationMs`, `featureCount`, `fallbackUsed`, `sampleJson`) directly into portal state so you can inspect the exact payload behind every layer and calculation.

### Interactive Component & State Mapping

- **Layer Checkboxes & Opacity Sliders**: Update OpenLayers layer `setVisible()` and `setOpacity()` immediately without refetching.
- **Map Inspect Click / Coordinate Input / GPS**: Validates `lat/lon`, aborts any stale request, clears and rebuilds the trace log, executes all federal queries in parallel, re-centers/fits bounds, and retains the last valid basin if offline.
- **Gauge Row or Map Marker Click**: Updates `selectedGaugeId`, redraws the spatial routing vector line, updates active marker highlight, and recomputes projections and flood threshold lines synchronously.
- **Curve Number Preset**: Updates `cn` and instantaneously recalculates runoff, hydrograph curve, peak stage, risk tier, and methodology equations.
- **GeoJSON / CSV / Trace / Audit Export**: Routes every download through a single filename builder (`basinwatch_p<phase>_v<version>_<artifact>_<scope-id>_<YYYYMMDDTHHmmZ>.<ext>`), embeds matching phase/version/CRS metadata inside JSON, GeoJSON, and TXT payloads, and saves via browser Blob downloads.

---

> [!NOTE]
> Please review the updated plan including the standardized **phase-and-version download naming scheme**. Approve when ready to begin **Phase 1 (`p1 · v0.1.0`)**, or let me know if you'd like any adjustment to the pattern or milestone scope.

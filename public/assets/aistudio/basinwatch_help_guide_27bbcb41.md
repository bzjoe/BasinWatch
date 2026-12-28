# BasinWatch Operations & Warning Guide

How to navigate BasinWatch, interpret hydrograph and map telemetry, and understand how flood warnings are calculated for your selected watershed—including small HUC-12 creeks.

---

## Currently Selected Watershed *(Dynamic Section)*

When a watershed is active, the Help page displays live parameters for your selected basin:

- **Header:** `<Watershed Name> (HUC-12 <HUC-12 Code>)`
- **Metrics:** `Area: <X.X> sq mi • Land-Cover CN: <CN> • Concentration Time Tc: <X.X> hrs`
- **Routing Summary:**
  - *When a USGS gauge is within 100 km:*  
    `Warnings for this basin currently route predicted runoff onto USGS <Site Code> (<Gauge Name>, <X.X> km away) using <Threshold Source>.`
  - *When un-gauged (> 100 km from nearest USGS station):*  
    `No active USGS stream gauge is within 100 km of this coordinate, so warnings use local HUC-12 QPF runoff modeling and hydraulic depth estimates.`
- **Triggers:**  
  `Triggers — Action: <X.X ft> | Minor: <X.X ft> | Moderate: <X.X ft> | Major: <X.X ft>`

---

## How Flood Warnings Work for Your Watershed

### 1. HUC-12 Small-Watershed Resolution
From your device GPS (or any point you tap on the map), BasinWatch queries the USGS Watershed Boundary Dataset to isolate your exact 12-digit Hydrologic Unit (HUC-12, typically 10–40 sq mi) rather than broad county-wide averages.

### 2. Real-Time River Gauge & Rain Fusion
The app pulls 15-minute observed stage (ft), streamflow (cfs), and 3-hour rate of rise (dH/dt) from nearby USGS NWIS stations, official flood categories from NOAA NWPS, active NOAA NWS weather bulletins, and 48-hour Quantitative Precipitation Forecasts (QPF).

### 3. NRCS TR-55 Small-Basin Runoff Calculation
Using your selected land-cover Curve Number (CN 62 Forested to CN 88 Urban), BasinWatch calculates soil retention `S = (1000 / CN) - 10`, excess rainfall runoff, and watershed Time of Concentration (Tc). Smaller HUC-12 basins produce shorter Tc values so flash-flood surges are detected earlier.

### 4. Stage Routing & Un-Rated Creek Protection
Hourly excess runoff is convolved through a triangular unit hydrograph and routed onto your selected gauge using a `Q^0.40` stage-discharge relation plus current momentum (dH/dt). If a small creek gauge lacks official NOAA flood categories, BasinWatch derives a Hydraulic Bankfull Reference from observed flow variance so small watersheds still trigger timely warnings.

### 5. Threshold Crossing & NWS Bulletin Escalation
Your projected 48-hour peak stage is checked against Action, Minor, Moderate, and Major thresholds. If an active NOAA NWS Flood Watch, Flood Warning, or Flash Flood Warning covers your point, BasinWatch automatically elevates the risk level to match or exceed the official bulletin.

---

## Warning Tiers & Push Notification Behavior

- **NORMAL — Normal Baseflow**  
  Streamflow and watershed runoff remain below bankfull action levels.

- **ACTION — Action Stage / Advisory**  
  Bankfull approach detected. Monitor low-lying drainage and basement sump pumps.

- **MINOR — Minor Flood Stage**  
  Minor overbank flooding expected in low-lying roads, yards, and small tributaries.

- **MODERATE — Moderate Flood Stage**  
  Inundation of structures and secondary roads possible. Document property state & elevate valuables.

- **MAJOR — Major / Flash Flood**  
  Life-threatening inundation probable. Follow local emergency evacuation directives immediately.

> **Push Notification Schedule:** Background Watch runs every 15 minutes when enabled. Urgent push notifications fire immediately whenever risk reaches your chosen trigger stage or escalates to a higher tier (with a 2-hour repeat cooldown at the same tier), and each alert is automatically logged to the Insurance Ledger.

---

## Using BasinWatch Tabs & Controls

### Watershed Tab (Dashboard)
Review your HUC-12 basin status, observed vs. projected peak stage, and 24h/48h QPF. Drag or tap across the 72-hour Hydrograph to inspect any hour, tap Curve Number chips (Urban / Suburban / Ag / Forested) to match local imperviousness, or tap any nearby USGS gauge card to re-route projections onto that station.

### Map Tab (Interactive Basin Visualization)
Switch between USGS Topo contours and Street tiles, view the shaded HUC-12 watershed polygon, and tap colored gauge markers to inspect stage and flood thresholds. Enable 'Inspect Any Basin' (or long-press anywhere on the map) to evaluate another creek or property, or tap 'My GPS' to return to your location.

### Insurance Tab (Audit Ledger & Dossiers)
Tap 'Create Certified Snapshot Now' at any time to seal current GPS coordinates, HUC-12 ID, USGS gauge values, NOAA QPF, and runoff parameters with a UTC timestamp and SHA-256 digest. Tap 'Export / Share Verification Dossier' on any record to send a formatted underwriting/claims report.

### Alerts Tab (Thresholds & Coordinate Inspector)
Configure your minimum alert tier (Action through Major), toggle 15-minute background monitoring, send a test urgent alert to verify notification sound/banner delivery, or type decimal Latitude/Longitude coordinates to check another location.

*Action Button in App:* **Configure Alert Thresholds & Test Push**

---

## Data Provenance & Notice

Data Provenance: BasinWatch consumes public telemetry from USGS NWIS, USGS National Map WBD, NOAA NWPS, and NOAA NWS APIs. BasinWatch is an independent hydrologic monitoring application and is not affiliated with or endorsed by NOAA or USGS. Always heed official local emergency evacuation orders.

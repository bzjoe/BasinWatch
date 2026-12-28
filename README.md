# BasinWatch Desktop — GIS Hydrology Portal (`p3 · v0.3.0`)

Map-first desktop hydrology and watershed portal built with **React**, **TypeScript**, **Vite**, **Tailwind CSS**, and **OpenLayers** using exclusively the **USGS Topo** basemap (`EPSG:3857`) with unrestricted smooth zoom (overscaling past native LOD 16, no aerial imagery).

## Run Locally

- **Windows (zero install — recommended):** Double-click `launch_basinwatch.bat` in the project folder. It serves the prebuilt `portal/` bundle over `http://127.0.0.1:3000/` using built-in Windows PowerShell (no Node.js, Python, or admin rights required) and opens your default browser automatically.
- **Developer mode (optional, requires Node.js 18+):**

```bash
npm install
npm run dev
```

Open `http://localhost:3000` in your browser.

### Rebuild Standalone `portal/` Bundle & Verify Types

```bash
npm run lint
npm run build:portal
```

## Deploy to GitHub Pages

The root **`index.html`**, **`assets/`**, and **`.nojekyll`** are the compiled runnable site (matching `portal/`). Push the repo to GitHub and keep **Settings → Pages → Deploy from a branch (`main` / `/ (root)`)** — no GitHub Actions required.

During development, Vite uses `app.vite.html` as the source template; `npm run build:portal` regenerates both root `index.html` + `assets/` and `portal/`.

## Phase & Version Naming Scheme

- **Phase Tag**: `p3-v0.3.0` (`basinwatch_p3_v0.3.0_source.zip`)
- **Exported Files**:
  `basinwatch_p<phase>_v<major>.<minor>.<patch>_<artifact>_<scope-id>_<YYYYMMDDTHHmmZ>.<ext>`

## Data Sources & Disclaimer

All public endpoints (USGS WBD HUC-12/HUC-8, USGS NLDI / NHDPlus flowlines & upstream network, USGS Water Data OGC API, NOAA NWPS v1, NOAA NWS, Open-Meteo, OSM Nominatim, Open-Meteo Geocoding) require zero API keys and are cataloged in-app under **Data & Sources**.

BasinWatch Desktop is an independent hydrology visualization tool and is not affiliated with or endorsed by NOAA, NWS, or USGS.

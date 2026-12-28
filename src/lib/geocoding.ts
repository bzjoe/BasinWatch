/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface GeocodingResult {
  id: string;
  label: string;
  lat: number;
  lon: number;
  source: 'Direct Coordinates' | 'OSM Nominatim' | 'Open-Meteo Geocoding';
}

/**
 * Parses common decimal coordinate strings without network access:
 * - "38.9698, -77.1228"
 * - "38.9698 -77.1228"
 * - "38.9698N 77.1228W" / "38.9698° N, 77.1228° W"
 */
export function parseCoordinateInput(raw: string): { lat: number; lon: number } | null {
  const cleaned = raw.trim().replace(/°/g, '');
  if (!cleaned) return null;

  // Cardinal suffix form: 38.96 N, 77.12 W
  const cardinal = cleaned.match(
    /^([+-]?\d+(?:\.\d+)?)\s*([NnSs])[\s,;]+([+-]?\d+(?:\.\d+)?)\s*([EeWw])$/,
  );
  if (cardinal) {
    let lat = Number.parseFloat(cardinal[1]);
    let lon = Number.parseFloat(cardinal[3]);
    if (cardinal[2].toUpperCase() === 'S') lat = -Math.abs(lat);
    if (cardinal[4].toUpperCase() === 'W') lon = -Math.abs(lon);
    if (lat >= -85 && lat <= 85 && lon >= -180 && lon <= 180) {
      return { lat, lon };
    }
    return null;
  }

  // Plain decimal pair: 38.9698, -77.1228
  const plain = cleaned.match(/^([+-]?\d+(?:\.\d+)?)[\s,;]+([+-]?\d+(?:\.\d+)?)$/);
  if (plain) {
    const lat = Number.parseFloat(plain[1]);
    const lon = Number.parseFloat(plain[2]);
    if (
      !Number.isNaN(lat) &&
      !Number.isNaN(lon) &&
      lat >= -85 &&
      lat <= 85 &&
      lon >= -180 &&
      lon <= 180
    ) {
      return { lat, lon };
    }
  }
  return null;
}

/**
 * Resolves a street address, city, ZIP, or place name to EPSG:4326 coordinates.
 * Primary: OpenStreetMap Nominatim (keyless, CORS-friendly).
 * Fallback: Open-Meteo Geocoding API (keyless, CORS-friendly).
 */
export async function searchLocations(
  query: string,
  signal?: AbortSignal,
): Promise<GeocodingResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  // 1. Direct coordinate match (instant, offline)
  const direct = parseCoordinateInput(trimmed);
  if (direct) {
    return [
      {
        id: `coord-${direct.lat.toFixed(6)}-${direct.lon.toFixed(6)}`,
        label: `Direct Coordinate (${direct.lat.toFixed(6)}, ${direct.lon.toFixed(6)})`,
        lat: direct.lat,
        lon: direct.lon,
        source: 'Direct Coordinates',
      },
    ];
  }

  // 2. OpenStreetMap Nominatim (US-prioritized street addresses & places)
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&countrycodes=us&q=${encodeURIComponent(
      trimmed,
    )}`;
    const resp = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal,
    });
    if (resp.ok) {
      const data = (await resp.json()) as Array<{
        place_id?: number;
        display_name?: string;
        lat?: string;
        lon?: string;
      }>;
      if (Array.isArray(data) && data.length > 0) {
        const mapped = data
          .map((item, idx) => {
            const lat = Number.parseFloat(item.lat ?? '');
            const lon = Number.parseFloat(item.lon ?? '');
            if (Number.isNaN(lat) || Number.isNaN(lon)) return null;
            return {
              id: `nom-${item.place_id ?? idx}`,
              label: item.display_name ?? `${lat.toFixed(6)}, ${lon.toFixed(6)}`,
              lat,
              lon,
              source: 'OSM Nominatim' as const,
            };
          })
          .filter((x): x is NonNullable<typeof x> => x !== null);
        if (mapped.length > 0) return mapped;
      }
    }
  } catch (err) {
    if (signal?.aborted) throw err;
  }

  // 3. Fallback: Open-Meteo Geocoding API (cities, towns, ZIP-adjacent names)
  try {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
      trimmed,
    )}&count=5&language=en&format=json`;
    const resp = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal,
    });
    if (resp.ok) {
      const data = (await resp.json()) as {
        results?: Array<{
          id?: number;
          name?: string;
          admin1?: string;
          country_code?: string;
          latitude?: number;
          longitude?: number;
        }>;
      };
      if (Array.isArray(data.results) && data.results.length > 0) {
        return data.results
          .map((item, idx) => {
            if (typeof item.latitude !== 'number' || typeof item.longitude !== 'number') {
              return null;
            }
            const parts = [item.name, item.admin1, item.country_code].filter(Boolean);
            return {
              id: `om-${item.id ?? idx}`,
              label: parts.join(', '),
              lat: item.latitude,
              lon: item.longitude,
              source: 'Open-Meteo Geocoding' as const,
            };
          })
          .filter((x): x is NonNullable<typeof x> => x !== null);
      }
    }
  } catch (err) {
    if (signal?.aborted) throw err;
  }

  return [];
}

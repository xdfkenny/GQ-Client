/** Small geo helpers for drawing on the map (no library needed). */
import type { Polygon } from "geojson";

const R = 6371.008;

export interface Point {
  lat: number;
  lon: number;
}

/** Great-circle distance in km. */
export function gcdKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dl = ((lon2 - lon1) * Math.PI) / 180;
  const x =
    Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
}

/** Longitude folded back into [-180, 180), for placing markers. */
export function wrapLon(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

/**
 * Point at `distKm` from (lat, lon) along `bearingDeg` (clockwise from north).
 * The longitude is left unwrapped on purpose, so a circle that crosses the
 * date line stays a continuous ring instead of a band across the whole map.
 */
export function destination(lat: number, lon: number, bearingDeg: number, distKm: number): Point {
  const br = (bearingDeg * Math.PI) / 180;
  const p1 = (lat * Math.PI) / 180;
  const l1 = (lon * Math.PI) / 180;
  const d = distKm / R;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(br));
  const l2 =
    l1 +
    Math.atan2(Math.sin(br) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return { lat: (p2 * 180) / Math.PI, lon: (l2 * 180) / Math.PI };
}

/** A ring of `radiusKm` around a point, as a polygon the map can draw. */
export function circlePolygon(lat: number, lon: number, radiusKm: number, steps = 180): Polygon {
  const ring: number[][] = [];
  for (let i = 0; i <= steps; i++) {
    const p = destination(lat, lon, (i * 360) / steps, radiusKm);
    ring.push([p.lon, p.lat]);
  }
  return { type: "Polygon", coordinates: [ring] };
}

/** Colour of a quake marker by magnitude. */
export function magColor(mag: number): string {
  if (mag >= 6) return "#ff2d2d";
  if (mag >= 5) return "#ff8c00";
  if (mag >= 4) return "#ffd200";
  return "#4fc3f7";
}

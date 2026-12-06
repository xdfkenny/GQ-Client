/**
 * Estimated MMI footprint of an earthquake.
 *
 * The attenuation model is radial, so the felt area is a set of nested
 * contours: the radius at which the estimated MMI drops below each level. The
 * map draws them as coloured bands that move and resize with every revision of
 * the hypocenter (position, depth, magnitude), which is what makes the affected
 * area visible even when no admin-region sample point happens to fall inside
 * it.
 */
import { mmiStyle } from "@/domain/mmi";
import { estimateShaking } from "@/domain/shaking";
import { destination } from "@/lib/geo";
import type { Quake } from "@/lib/status";

export interface IntensityRing {
  mmi: number;
  radiusKm: number;
  color: string;
}

const MIN_MMI = 2; // MMI I is not reachable from the modelled shindo index
const MAX_MMI = 10;
const SEARCH_KM = 3000;

function radiusForMmi(eq: Quake, level: number, depthKm: number, maxKm: number): number {
  const epicenter = { lat: eq.lat, lon: eq.lon };
  if (estimateShaking(epicenter, epicenter, depthKm, eq.magnitude).mmi < level) return 0;
  let lo = 0;
  let hi = maxKm;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    const point = destination(eq.lat, eq.lon, 0, mid);
    if (estimateShaking(epicenter, point, depthKm, eq.magnitude).mmi >= level) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** Nested felt-area contours for one quake, strongest level first. */
export function quakeIntensityRings(eq: Quake): IntensityRing[] {
  if (!Number.isFinite(eq.magnitude) || eq.magnitude <= 0) return [];
  if (!Number.isFinite(eq.lat) || !Number.isFinite(eq.lon)) return [];
  const depthKm = Math.max(Number.isFinite(eq.depth) ? eq.depth : 10, 1);
  const epicenter = { lat: eq.lat, lon: eq.lon };
  const epicenterMmi = estimateShaking(epicenter, epicenter, depthKm, eq.magnitude).mmi;
  const top = Math.min(MAX_MMI, epicenterMmi);
  if (top < MIN_MMI) return [];

  const rings: IntensityRing[] = [];
  for (let mmi = top; mmi >= MIN_MMI; mmi--) {
    const radiusKm = radiusForMmi(eq, mmi, depthKm, SEARCH_KM);
    if (radiusKm > 0.5) rings.push({ mmi, radiusKm, color: mmiStyle(mmi).bg });
  }
  return rings;
}

/**
 * Expanding P/S wavefronts for the map, plus the energy limit that makes
 * them fade out: a wavefront is drawn at the distance its wave has travelled
 * (inverted from the TREM travel-time table, not a constant speed), and it
 * disappears once the shaking there would no longer be perceptible.
 */
import { waveTimeByDistance } from "@/domain/countdown";
import { intensityFloatToMmi, mmiColor } from "@/domain/mmi";
import { estimateShaking } from "@/domain/shaking";

const LAT_KM = 111.32;

/** Distance (km) reached by `wave` at `elapsedSec` after origin, inverted from
 *  the travel-time table by bisection (travel time is monotonic in distance). */
export function radiusForTravel(
  depthKm: number,
  elapsedSec: number,
  wave: "P" | "S",
  maxKm = 2500,
): number {
  if (!(elapsedSec > 0)) return 0;
  if (waveTimeByDistance(depthKm, maxKm, wave) <= elapsedSec) return maxKm;
  let lo = 0;
  let hi = maxKm;
  for (let i = 0; i < 22; i++) {
    const mid = (lo + hi) / 2;
    if (waveTimeByDistance(depthKm, mid, wave) <= elapsedSec) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** Farthest distance from the epicenter where the quake is still perceivable
 *  (shindo >= 0.5); the wavefronts fade to nothing there. */
export function energyRadiusKm(
  eq: { lat: number; lon: number; depth: number; mag: number },
  maxKm = 3000,
): number {
  if (!(eq.mag > 0)) return 0;
  let last = 0;
  for (let r = 25; r <= maxKm; r += 25) {
    const point = { lat: eq.lat + r / LAT_KM, lon: eq.lon };
    const s = estimateShaking({ lat: eq.lat, lon: eq.lon }, point, eq.depth, eq.mag);
    if (s.shindo >= 0.5) last = r;
  }
  return last;
}

/** Minimum visual propagation radius so even small live global quakes show expanding rings. */
export function visualWaveRadiusKm(eq: { lat: number; lon: number; depth: number; mag: number }): number {
  return Math.max(energyRadiusKm(eq), Math.max(150, Math.round(eq.mag * 70)));
}

/** Official MMI intensity colour for Venezuela/Americas; empty when not felt (< MMI I). */
export function shindoColor(shindo: number): string {
  const mmi = intensityFloatToMmi(shindo);
  return mmi > 0 ? mmiColor(mmi) : "";
}

/** How opaque the intensity fill is: stronger shaking, more solid colour. */
export function shindoAlpha(shindo: number): number {
  return Math.min(0.82, 0.3 + Math.max(0, shindo) * 0.09);
}


/**
 * EEW countdown math — native port of the `trem-eew-countdown-plugin`
 * community extension (the most widely-used TREM plugin). Given an active EEW
 * and the user's configured location (`location-code`), it computes:
 *   - P-wave / S-wave travel times (seconds) from the precomputed time table
 *   - the predicted intensity at that location
 * so the countdown overlay can show "Intensidad IV · llega en 15 s" like the
 * plugin did.
 *
 * The intensity comes from `domain/shaking.ts`. It used to be computed here
 * by a private `pgaAt()` that had drifted from the map overlay's model: it
 * skipped the PGV branch above shindo 4.5, so on strong events the countdown
 * and the map gave different answers for the same earthquake.
 */
import timeJson from "@/data/time.json";

import { estimateShaking, greatCircleKm } from "./shaking";
import { intensityFloatToInt as intensity_float_to_int } from "./utils";

interface TimeTableRow {
  P: number;
  S: number;
  D: number;
  R: number;
}
type TimeTable = Record<string, TimeTableRow[]>;

const timeTable = timeJson as unknown as TimeTable;

/** Farthest distance the travel-time table actually models. Past this the
 *  lookup would silently return the last row's time, so a countdown "to the
 *  S wave" would be a fabricated ETA (and could fire minutes after origin). */
const MAX_TABLE_KM = Math.max(
  ...Object.values(timeTable).map((rows) => rows[rows.length - 1]?.R ?? 0),
);

export interface CountdownResult {
  /** distance epicenter → location (km) */
  dist: number;
  /** P-wave travel time from origin (seconds) */
  pTravel: number;
  /** S-wave travel time from origin (seconds) */
  sTravel: number;
  /** P-wave arrival (seconds from now; negative once arrived) */
  pSec: number;
  /** S-wave arrival (seconds from now; negative once arrived) */
  sSec: number;
  /** predicted intensity (0–9 int bucket) at this location */
  intensity: number;
  /** predicted intensity float (0–9+) */
  intensityFloat: number;
  /** true when the location is inside the P/S warning window */
  valid: boolean;
}

function closestDepth(depthKm: number): string {
  const keys = Object.keys(timeTable).map(Number);
  return keys.reduce((prev, curr) =>
    Math.abs(curr - depthKm) < Math.abs(prev - depthKm) ? curr : prev,
  ).toString();
}

/**
 * Travel time (s) for a wave type at a given hypocentral distance, by
 * interpolating the precomputed time table (identical to the plugin's
 * `waveTimeByDistance`).
 */
export function waveTimeByDistance(depthKm: number, distKm: number, wave: "P" | "S"): number {
  const table = timeTable[closestDepth(depthKm)];
  if (!table || table.length < 2) return 0;
  let prev: TimeTableRow | null = null;
  for (const row of table) {
    if (row.R >= distKm) {
      if (!prev) return row[wave];
      const tDiff = row[wave] - prev[wave];
      const rDiff = row.R - prev.R;
      const rOffset = distKm - prev.R;
      return prev[wave] + (rDiff ? (rOffset / rDiff) * tDiff : 0);
    }
    prev = row;
  }
  const last = table[table.length - 1];
  return last[wave];
}

/**
 * Countdown for an EEW at the user's configured location.
 * `elapsedSec` = seconds since the event origin.
 */
export function computeCountdown(
  eq: { lat: number; lon: number; depth: number; mag: number },
  location: { lat: number; lon: number },
  elapsedSec: number,
): CountdownResult {
  const depth = Math.max(eq.depth, 1);
  const epicentralKm = greatCircleKm(eq.lat, eq.lon, location.lat, location.lon);

  const pTravel = waveTimeByDistance(depth, epicentralKm, "P");
  const sTravel = waveTimeByDistance(depth, epicentralKm, "S");
  const pSec = pTravel - elapsedSec;
  const sSec = sTravel - elapsedSec;

  const shaking = estimateShaking(eq, location, depth, eq.mag);
  const intensityFloat = shaking.shindo;
  const intensity = intensity_float_to_int(intensityFloat);

  return {
    dist: epicentralKm,
    pTravel,
    sTravel,
    pSec,
    sSec,
    intensity,
    intensityFloat: Math.round(intensityFloat * 10) / 10,
    // warn for any location with a meaningful S-wave ETA within ~180s or lingering up to 30s post-S
    valid: epicentralKm <= MAX_TABLE_KM && pTravel >= 0 && sSec >= -30 && sSec <= 180,
  };
}

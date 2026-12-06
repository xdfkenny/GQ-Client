/**
 * Drill: the Venezuela 2026 doublet, simulated only inside this client.
 *
 * It never reaches the proxy or its list, so rehearsing cannot be mistaken
 * for a real event anywhere else. The two hypocentres are the real
 * 24/06/2026 events: M7.2 San Felipe first, then M7.5 Catia La Mar / La
 * Guaira 33 s later. The primary is La Guaira because it is the one closest
 * to Caracas; the San Felipe entry exists so the doublet path (two live
 * quakes, two fields, two wave sets) is exercised by pressing T.
 */
import { gcdKm } from "./geo";
import type { Quake } from "./status";
import { waveTimeByDistance } from "@/domain/countdown";

export interface Drill {
  primary: Quake;
  partner: Quake;
  /** seconds between the primary origin and the S wave at home */
  sTravelSec: number;
  distanceKm: number;
}

export function makeVenezuelaDoublet(home: { lat: number; lon: number }): Drill {
  const now = Date.now();
  const primary: Quake = {
    uuid: `drill-la-guaira-${now}`,
    lat: 10.6,
    lon: -67.22,
    depth: 10,
    magnitude: 7.5,
    origin: now,
    region: "SIMULACIÓN · Doblete Venezuela · La Guaira (M7.5)",
    source: "simulacion",
  };
  const partner: Quake = {
    uuid: `drill-san-felipe-${now}`,
    lat: 10.37,
    lon: -68.56,
    depth: 10,
    magnitude: 7.2,
    origin: now - 33_000,
    region: "SIMULACIÓN · Doblete Venezuela · San Felipe (M7.2)",
    source: "simulacion",
  };
  const distanceKm = gcdKm(home.lat, home.lon, primary.lat, primary.lon);
  const sTravelSec = waveTimeByDistance(primary.depth, distanceKm, "S");
  return { primary, partner, sTravelSec, distanceKm };
}

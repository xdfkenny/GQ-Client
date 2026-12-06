/**
 * Drill: a fake earthquake that exists only inside this client.
 *
 * It never reaches the proxy or its list, so rehearsing cannot be mistaken
 * for a real event anywhere else. The epicentre is placed so that the S wave
 * arrives at home about `targetSec` seconds from now according to the travel
 * time table, which gives the full long countdown time to play out.
 */
import { destination, wrapLon } from "./geo";
import type { Quake } from "./status";
import { radiusForTravel } from "./wavefront";

export interface Drill {
  quake: Quake;
  /** seconds between origin and the S wave reaching home */
  sTravelSec: number;
  distanceKm: number;
}

export function makeDrill(home: { lat: number; lon: number }, targetSec = 45): Drill {
  const depth = 12;
  const magnitude = 6.4;
  const bearing = 100; // just east of the coast, over the sea
  const distanceKm = radiusForTravel(depth, targetSec, "S");
  const point = destination(home.lat, home.lon, bearing, distanceKm);
  const quake: Quake = {
    uuid: `drill-${Date.now()}`,
    lat: point.lat,
    lon: wrapLon(point.lon),
    depth,
    magnitude,
    origin: Date.now(),
    region: "SIMULACIÓN · sismo de prueba",
    source: "simulacion",
  };
  return { quake, sTravelSec: targetSec, distanceKm };
}

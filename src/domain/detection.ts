/**
 * JQuake-style detection areas for unconfirmed movement.
 *
 * GlobalQuake reports a cluster as a centroid plus a level, while the stations
 * that actually triggered it carry the `eventMode` flag. JQuake draws a green
 * rectangle around the triggered stations while it only has an unconfirmed
 * detection, so the map shows where the movement is being seen instead of a
 * precise epicentre that does not exist yet.
 */
import { gcdKm } from "@/lib/geo";
import type { DetectionArea } from "@/lib/regionMap";
import type { Cluster, StationTuple } from "@/lib/status";

/** Extra margin around the outermost triggered station, in degrees (~6 km). */
const PAD_DEG = 0.055;
/** Smallest half-size, so a one-station detection still gets a visible square. */
const MIN_HALF_DEG = 0.075;

function box(centerLat: number, centerLon: number, halfLat: number, halfLon: number): DetectionArea {
  const hLat = Math.max(halfLat, MIN_HALF_DEG) + PAD_DEG;
  const hLon = Math.max(halfLon, MIN_HALF_DEG) + PAD_DEG;
  return {
    minLat: centerLat - hLat,
    maxLat: centerLat + hLat,
    minLon: centerLon - hLon,
    maxLon: centerLon + hLon,
  };
}

/**
 * One rectangle per cluster, covering the triggered stations nearest to it.
 *
 * Stations are assigned to their nearest cluster centroid. Longitudes are
 * unwrapped around the centroid so a detection that crosses the date line
 * stays one rectangle instead of spanning the whole planet.
 */
export function clusterDetectionAreas(clusters: Cluster[], stations: StationTuple[]): DetectionArea[] {
  if (clusters.length === 0) return [];

  const groups: Array<Array<[number, number]>> = clusters.map(() => []);
  for (const [lon, lat, , flags] of stations) {
    if ((flags & 1) === 0) continue;
    let nearest = 0;
    let nearestKm = Infinity;
    for (let i = 0; i < clusters.length; i++) {
      const km = gcdKm(lat, lon, clusters[i].lat, clusters[i].lon);
      if (km < nearestKm) {
        nearestKm = km;
        nearest = i;
      }
    }
    // Event mode is per station, not per cluster: without a radius cap an
    // unrelated station on another continent would stretch the box across the
    // whole map. The cap grows with the cluster level, like its display area.
    const assignKm = 200 + Math.max(0, clusters[nearest].level) * 100;
    if (nearestKm <= assignKm) groups[nearest].push([lon, lat]);
  }

  const withCluster = (area: DetectionArea, cluster: Cluster): DetectionArea => ({
    ...area,
    uuid: cluster.uuid,
    lat: cluster.lat,
    lon: cluster.lon,
    level: cluster.level,
  });

  return clusters.map((cluster, i) => {
    const points = groups[i];
    // The cluster level is GlobalQuake's confidence/extent signal: the area
    // grows as more consistent picks join, even before there is a hypocenter.
    const radiusKm = 35 + Math.max(0, cluster.level) * 30;
    const minHalfLat = radiusKm / 111.32;
    const minHalfLon = radiusKm / (111.32 * Math.max(0.2, Math.cos((Math.abs(cluster.lat) * Math.PI) / 180)));
    if (points.length === 0) {
      return withCluster(box(cluster.lat, cluster.lon, minHalfLat, minHalfLon), cluster);
    }

    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLonOff = Infinity;
    let maxLonOff = -Infinity;
    for (const [lon, lat] of points) {
      minLat = Math.min(minLat, lat);
      maxLat = Math.max(maxLat, lat);
      const lonOff = ((lon - cluster.lon + 540) % 360) - 180;
      minLonOff = Math.min(minLonOff, lonOff);
      maxLonOff = Math.max(maxLonOff, lonOff);
    }

    return withCluster(
      box(
        (minLat + maxLat) / 2,
        cluster.lon + (minLonOff + maxLonOff) / 2,
        Math.max((maxLat - minLat) / 2, minHalfLat),
        Math.max((maxLonOff - minLonOff) / 2, minHalfLon),
      ),
      cluster,
    );
  });
}

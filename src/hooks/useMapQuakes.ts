import { useEffect, useMemo, type RefObject } from "react";

import { gcdKm } from "@/lib/geo";
import type { MapQuake, RegionMap } from "@/lib/regionMap";
import type { Quake } from "@/lib/status";

interface Args {
  mapReady: boolean;
  liveQuakes: Quake[];
  drill: Quake | null;
  selectedQuakeId: string | null;
  homeLat: number;
  homeLon: number;
  mapRef: RefObject<RegionMap | null>;
}

/** Live quakes projected to the map blob layer (title/detail texts included). */
export function useMapQuakes({
  mapReady,
  liveQuakes,
  drill,
  selectedQuakeId,
  homeLat,
  homeLon,
  mapRef,
}: Args): MapQuake[] {
  const mapQuakes = useMemo<MapQuake[]>(() => {
    const list: MapQuake[] = [];
    for (const q of liveQuakes) {
      const id = String(q.uuid ?? `live-${q.origin}`);
      const depthStr = Number.isFinite(q.depth) ? q.depth.toFixed(0) : "—";
      const qIsDrill = q.source === "simulacion" || (!!drill && q === drill);
      list.push({
        id,
        lat: q.lat,
        lon: q.lon,
        magnitude: q.magnitude,
        title: qIsDrill ? `SIMULACIÓN · M${q.magnitude.toFixed(1)}` : `M${q.magnitude.toFixed(1)} — EN CURSO`,
        detail: `${q.region ?? q.source ?? "Epicentro"} · ${gcdKm(homeLat, homeLon, q.lat, q.lon).toFixed(0)} km de casa`,
        subdetail: `Prof. ${depthStr} km`,
        active: true,
        drill: qIsDrill,
        selected: selectedQuakeId === id,
      });
    }
    return list;
  }, [liveQuakes, drill, selectedQuakeId, homeLat, homeLon]);

  useEffect(() => {
    if (mapReady) mapRef.current?.setQuakes(mapQuakes);
  }, [mapQuakes, mapReady, mapRef]);

  return mapQuakes;
}

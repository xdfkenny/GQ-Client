import { useEffect, useRef, type RefObject } from "react";

import type { RegionMap } from "@/lib/regionMap";
import type { Settings } from "@/lib/status";

interface Args {
  mapReady: boolean;
  loaded: boolean;
  settings: Settings;
  mapRef: RefObject<RegionMap | null>;
}

/** Home marker, alert-radius ring and the initial map view (once). */
export function useHomeMarker({ mapReady, loaded, settings, mapRef }: Args): void {
  const centredRef = useRef(false);

  useEffect(() => {
    if (!mapReady || !loaded) return;
    const first = !centredRef.current;
    centredRef.current = true;
    mapRef.current?.setHome(
      settings.homeLat,
      settings.homeLon,
      settings.maxKm,
      first ? settings.defaultView : "none",
    );
  }, [mapReady, loaded, settings.homeLat, settings.homeLon, settings.maxKm, settings.defaultView, mapRef]);
}

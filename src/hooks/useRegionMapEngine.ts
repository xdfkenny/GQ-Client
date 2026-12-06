import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import type { FeatureCollection } from "geojson";

import { clusterDetectionAreas } from "@/domain/detection";
import { RegionMap, type HoverRegion, type StationHover } from "@/lib/regionMap";
import type { Cluster, Settings, StationTuple } from "@/lib/status";

interface Args {
  capitals: FeatureCollection | null;
  mapEl: RefObject<HTMLDivElement | null>;
  mapRef: RefObject<RegionMap | null>;
  stationsRef: RefObject<StationTuple[]>;
  pickingHome: boolean;
  showStations: boolean;
  clusters: Cluster[] | undefined;
  setSettings: Dispatch<SetStateAction<Settings>>;
  setDraftLat: Dispatch<SetStateAction<string>>;
  setDraftLon: Dispatch<SetStateAction<string>>;
  setPickingHome: Dispatch<SetStateAction<boolean>>;
  setSelectedQuakeId: Dispatch<SetStateAction<string | null>>;
  setCinemaPausedUntil: Dispatch<SetStateAction<number>>;
}

export interface MapEngine {
  mapReady: boolean;
  mapError: string | null;
  hover: HoverRegion | null;
  stationHover: StationHover | null;
}

/**
 * Owns the maplibre instance: creation/teardown plus the small view-level
 * synchronisation effects (pick mode, station layer, cluster layer).
 */
export function useRegionMapEngine({
  capitals,
  mapEl,
  mapRef,
  stationsRef,
  pickingHome,
  showStations,
  clusters,
  setSettings,
  setDraftLat,
  setDraftLon,
  setPickingHome,
  setSelectedQuakeId,
  setCinemaPausedUntil,
}: Args): MapEngine {
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [hover, setHover] = useState<HoverRegion | null>(null);
  const [stationHover, setStationHover] = useState<StationHover | null>(null);

  // Callbacks are read through refs so the map is created once per capitals load.
  const handlersRef = useRef({
    setSettings,
    setDraftLat,
    setDraftLon,
    setPickingHome,
    setSelectedQuakeId,
    setCinemaPausedUntil,
  });
  // Refreshed after every render instead of during it: writing a ref while
  // rendering is what made React re-run work it could not see.
  useEffect(() => {
    handlersRef.current = {
      setSettings,
      setDraftLat,
      setDraftLon,
      setPickingHome,
      setSelectedQuakeId,
      setCinemaPausedUntil,
    };
  });

  useEffect(() => {
    if (!capitals || !mapEl.current) return;
    let cancelled = false;
    RegionMap.create(mapEl.current, capitals)
      .then((map) => {
        if (cancelled) {
          map.destroy();
          return;
        }
        map.onHover = setHover;
        map.onStationHover = setStationHover;
        map.onSelectQuake = (id) => handlersRef.current.setSelectedQuakeId(id);
        map.onPickHome = (lat, lon) => {
          handlersRef.current.setSettings((prev) => ({ ...prev, homeLat: lat, homeLon: lon }));
          handlersRef.current.setDraftLat(String(lat));
          handlersRef.current.setDraftLon(String(lon));
          handlersRef.current.setPickingHome(false);
        };
        map.onUserCameraMove = () => {
          handlersRef.current.setCinemaPausedUntil(Date.now() + 25_000);
        };
        mapRef.current = map;
        setMapReady(true);
      })
      .catch((e) => setMapError(String((e as Error)?.message ?? e)));
    return () => {
      cancelled = true;
      mapRef.current?.destroy();
      mapRef.current = null;
      setMapReady(false);
    };
  }, [capitals, mapEl, mapRef]);

  useEffect(() => {
    if (mapReady) mapRef.current?.setPickMode(pickingHome);
  }, [mapReady, pickingHome, mapRef]);

  useEffect(() => {
    if (mapReady) mapRef.current?.setStations(stationsRef.current, showStations);
  }, [mapReady, showStations, mapRef, stationsRef]);

  useEffect(() => {
    if (mapReady) {
      mapRef.current?.setDetectionAreas(clusterDetectionAreas(clusters ?? [], stationsRef.current));
    }
  }, [mapReady, clusters, mapRef, stationsRef]);

  return { mapReady, mapError, hover, stationHover };
}

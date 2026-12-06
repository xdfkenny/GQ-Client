import { useEffect, useState, type RefObject } from "react";

import { gcdKm } from "@/lib/geo";
import { radiusForTravel, visualWaveRadiusKm } from "@/lib/wavefront";
import type { RegionMap } from "@/lib/regionMap";
import type { Cluster, Quake, Settings } from "@/lib/status";
import type { CinemaFocus } from "@/lib/uiTypes";

interface Args {
  mapReady: boolean;
  settings: Settings;
  pickingHome: boolean;
  showSettings: boolean;
  homeEewGate: boolean;
  homeQuake: Quake | null;
  isDrill: boolean;
  cinemaPausedUntil: number;
  liveQuakes: Quake[];
  clusters: Cluster[] | undefined;
  mapRef: RefObject<RegionMap | null>;
  lastCinemaFocusRef: RefObject<CinemaFocus | null>;
  wasInActionRef: RefObject<boolean>;
}

export interface CinematicDirector {
  cinemaCycleTick: number;
  cinemaTargetLabel: string | null;
}

/**
 * Cinematic mode: the 1 s cycle timer plus the camera director with its
 * priority ladder (home EEW / drill → manual pause → worldwide quakes →
 * clusters → quiet world).
 */
export function useCinematicDirector({
  mapReady,
  settings,
  pickingHome,
  showSettings,
  homeEewGate,
  homeQuake,
  isDrill,
  cinemaPausedUntil,
  liveQuakes,
  clusters,
  mapRef,
  lastCinemaFocusRef,
  wasInActionRef,
}: Args): CinematicDirector {
  const [cinemaCycleTick, setCinemaCycleTick] = useState(0);
  const [cinemaTargetLabel, setCinemaTargetLabel] = useState<string | null>(null);

  const homeLat = settings.homeLat;
  const homeLon = settings.homeLon;
  const cinematicMode = settings.cinematicMode;
  const defaultView = settings.defaultView;

  useEffect(() => {
    if (!cinematicMode) {
      setCinemaTargetLabel(null);
      return;
    }
    const id = window.setInterval(() => setCinemaCycleTick((n) => n + 1), 1000);
    return () => window.clearInterval(id);
  }, [cinematicMode]);

  useEffect(() => {
    if (!mapReady || !cinematicMode || pickingHome || showSettings) return;
    const now = Date.now();

    // Priority 1: Home EEW or active drill always overrides manual pause
    if (homeEewGate && homeQuake) {
      const key = `home:${String(homeQuake.uuid ?? homeQuake.origin)}`;
      const prev = lastCinemaFocusRef.current;
      const movedKm = prev ? gcdKm(prev.lat, prev.lon, homeQuake.lat, homeQuake.lon) : Infinity;
      if (!prev || prev.key !== key || movedKm > 25) {
        lastCinemaFocusRef.current = {
          key,
          at: now,
          radiusKm: 0,
          lat: homeQuake.lat,
          lon: homeQuake.lon,
        };
        wasInActionRef.current = true;
        mapRef.current?.focus(homeQuake.lat, homeQuake.lon, homeLat, homeLon);
      }
      setCinemaTargetLabel(isDrill ? "Simulación" : "Alerta en casa");
      return;
    }

    if (now < cinemaPausedUntil) {
      setCinemaTargetLabel("Pausa manual");
      return;
    }

    // Priority 2: Active worldwide earthquakes
    if (liveQuakes.length > 0) {
      const sorted = [...liveQuakes].sort((a, b) => b.magnitude - a.magnitude);
      const q = sorted[Math.floor(cinemaCycleTick / 12) % sorted.length];
      const depth = Math.max(q.depth || 10, 1);
      const elapsed = Math.max(0, (now - q.origin) / 1000);
      const sR = Math.min(
        radiusForTravel(depth, elapsed, "S"),
        visualWaveRadiusKm({ lat: q.lat, lon: q.lon, depth, mag: q.magnitude }),
      );
      const key = `quake:${String(q.uuid ?? q.origin)}`;
      const prev = lastCinemaFocusRef.current;
      const movedKm = prev ? gcdKm(prev.lat, prev.lon, q.lat, q.lon) : Infinity;
      if (
        !prev ||
        prev.key !== key ||
        movedKm > 25 ||
        (now - prev.at > 10_000 && Math.abs(sR - prev.radiusKm) > 180)
      ) {
        lastCinemaFocusRef.current = { key, at: now, radiusKm: sR, lat: q.lat, lon: q.lon };
        wasInActionRef.current = true;
        mapRef.current?.focusAction(q.lat, q.lon, Math.max(120, sR));
      }
      setCinemaTargetLabel(`M${q.magnitude.toFixed(1)} · ${q.region ?? "Sismo activo"}`);
      return;
    }

    // Priority 3: GlobalQuake early detection clusters
    const clusterList = clusters ?? [];
    if (clusterList.length > 0) {
      const top = [...clusterList].sort((a, b) => b.level - a.level)[0];
      const key = `cluster:${top.uuid}`;
      const prev = lastCinemaFocusRef.current;
      const movedKm = prev ? gcdKm(prev.lat, prev.lon, top.lat, top.lon) : Infinity;
      if (!prev || prev.key !== key || movedKm > 25) {
        lastCinemaFocusRef.current = { key, at: now, radiusKm: 90, lat: top.lat, lon: top.lon };
        wasInActionRef.current = true;
        mapRef.current?.focusAction(top.lat, top.lon, 90);
      }
      setCinemaTargetLabel(`Cluster nivel ${top.level}`);
      return;
    }

    // Priority 4: Quiet world — return gracefully after 16s
    setCinemaTargetLabel(null);
    if (wasInActionRef.current && lastCinemaFocusRef.current && now - lastCinemaFocusRef.current.at > 16_000) {
      wasInActionRef.current = false;
      lastCinemaFocusRef.current = null;
      if (defaultView === "home") {
        mapRef.current?.recenterHome(homeLat, homeLon);
      } else {
        mapRef.current?.setViewWorld();
      }
    }
  }, [
    mapReady,
    cinematicMode,
    defaultView,
    homeLat,
    homeLon,
    pickingHome,
    showSettings,
    homeEewGate,
    homeQuake,
    isDrill,
    cinemaPausedUntil,
    liveQuakes,
    clusters,
    cinemaCycleTick,
    mapRef,
    lastCinemaFocusRef,
    wasInActionRef,
  ]);

  return { cinemaCycleTick, cinemaTargetLabel };
}

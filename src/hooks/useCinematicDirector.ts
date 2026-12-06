import { useEffect, useMemo, type RefObject } from "react";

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
  /** Wall-clock timestamp of the last animation tick (see useAnimationClock). */
  clock: number;
  cinemaPausedUntil: number;
  liveQuakes: Quake[];
  /** Quake shown in the card; the camera follows this one. */
  primaryQuake: Quake | null;
  clusters: Cluster[] | undefined;
  mapRef: RefObject<RegionMap | null>;
  lastCinemaFocusRef: RefObject<CinemaFocus | null>;
  wasInActionRef: RefObject<boolean>;
}

export interface CinematicDirector {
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
  clock,
  cinemaPausedUntil,
  liveQuakes,
  primaryQuake,
  clusters,
  mapRef,
  lastCinemaFocusRef,
  wasInActionRef,
}: Args): CinematicDirector {
  const homeLat = settings.homeLat;
  const homeLon = settings.homeLon;
  const cinematicMode = settings.cinematicMode;
  const defaultView = settings.defaultView;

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
      return;
    }

    if (now < cinemaPausedUntil) {
      return;
    }

    // Priority 2: the quake shown in the card (so the card and the camera
    // never point at different events).
    const q = primaryQuake ?? liveQuakes[0];
    if (q) {
      const depth = Math.max(q.depth || 10, 1);
      const elapsed = Math.max(0, (now - q.origin) / 1000);
      // The camera stays with the felt/visible area; it must not zoom out for
      // a wavefront that has already faded away.
      const sR = Math.min(
        radiusForTravel(depth, elapsed, "S"),
        visualWaveRadiusKm({ lat: q.lat, lon: q.lon, depth, mag: q.magnitude }),
      );
      const key = `quake:${String(q.uuid ?? q.origin)}`;
      const prev = lastCinemaFocusRef.current;
      const movedKm = prev ? gcdKm(prev.lat, prev.lon, q.lat, q.lon) : Infinity;
      if (!prev || prev.key !== key || movedKm > 25 || (now - prev.at > 10_000 && Math.abs(sR - prev.radiusKm) > 180)) {
        lastCinemaFocusRef.current = { key, at: now, radiusKm: sR, lat: q.lat, lon: q.lon };
        wasInActionRef.current = true;
        mapRef.current?.focusAction(q.lat, q.lon, Math.max(120, sR));
      }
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
      return;
    }

    // Priority 4: Quiet world — return gracefully after 16s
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
    primaryQuake,
    clusters,
    mapRef,
    lastCinemaFocusRef,
    wasInActionRef,
  ]);

  /**
   * The label is derived from the same priority ladder the camera follows, so
   * it no longer has to be pushed into state from inside the effect (that
   * cascade of renders was the source of the `set-state-in-effect` warning).
   */
  const cinemaTargetLabel = useMemo<string | null>(() => {
    if (!cinematicMode) return null;
    if (homeEewGate && homeQuake) return isDrill ? "Simulación" : "Alerta en casa";
    if (clock < cinemaPausedUntil) return "Pausa manual";
    const q = primaryQuake ?? liveQuakes[0];
    if (q) {
      return `M${q.magnitude.toFixed(1)} · ${q.region ?? "Sismo activo"}`;
    }
    const clusterList = clusters ?? [];
    if (clusterList.length > 0) {
      const top = [...clusterList].sort((a, b) => b.level - a.level)[0];
      return `Cluster nivel ${top.level}`;
    }
    return null;
  }, [cinematicMode, homeEewGate, homeQuake, isDrill, clock, cinemaPausedUntil, liveQuakes, primaryQuake, clusters]);

  return { cinemaTargetLabel };
}

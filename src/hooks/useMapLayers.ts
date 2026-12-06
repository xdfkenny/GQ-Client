import { useEffect, useMemo, type RefObject } from "react";

import { quakeHexShakemap, SMALL_QUAKE_MAG } from "@/domain/hexShake";
import { quakeIntensityRings } from "@/domain/intensityField";
import { intensityFloatToMmi, mmiColor, mmiRoman } from "@/domain/mmi";
import { estimateShaking } from "@/domain/shaking";
import { gcdKm } from "@/lib/geo";
import type { QuakeIntensityField, RegionMap, RegionStyle, WaveRingSpec } from "@/lib/regionMap";
import type { Quake } from "@/lib/status";
import { radiusForTravel, shindoAlpha, shindoColor, visualWaveRadiusKm } from "@/lib/wavefront";
import type { RegionCenter } from "@/lib/staticData";

interface Args {
  mapReady: boolean;
  liveQuakes: Quake[];
  /** Quake currently shown in the big card; its wave gates the station colours. */
  primaryQuake: Quake | null;
  regionCenters: RegionCenter[];
  /** 10 Hz animation tick. */
  clock: number;
  mapRef: RefObject<RegionMap | null>;
}

/** TREM choropleth, modelled MMI bands, station wave gate and P/S wavefronts. */
export function useMapLayers({ mapReady, liveQuakes, primaryQuake, regionCenters, clock, mapRef }: Args): void {
  const regionStyles = useMemo(() => {
    if (liveQuakes.length === 0 || regionCenters.length === 0) return null;
    const best = new Map<string, { shindo: number; style: RegionStyle & { label?: string } }>();
    for (const eq of liveQuakes) {
      // Small events must not paint a whole region: they use the hex shakemap.
      if (eq.magnitude < SMALL_QUAKE_MAG) continue;
      const depth = Math.max(eq.depth || 10, 1);
      const maxR = visualWaveRadiusKm({ lat: eq.lat, lon: eq.lon, depth, mag: eq.magnitude });
      const maxDeg = Math.min(28, maxR / 111.32 + 2);
      const epicenter = { lat: eq.lat, lon: eq.lon };
      let nearest: RegionCenter | null = null;
      let nearestKm = Infinity;
      for (const r of regionCenters) {
        const km = gcdKm(eq.lat, eq.lon, r.lat, r.lon);
        if (km < nearestKm) {
          nearestKm = km;
          nearest = r;
        }
        if (Math.abs(r.lat - eq.lat) > maxDeg) continue;
        const s = estimateShaking(epicenter, { lat: r.lat, lon: r.lon }, depth, eq.magnitude);
        if (s.shindo < 0.5) continue;
        const prev = best.get(r.id);
        if (prev && prev.shindo >= s.shindo) continue;
        const color = shindoColor(s.shindo);
        if (!color) continue;
        const level = intensityFloatToMmi(s.shindo);
        best.set(r.id, {
          shindo: s.shindo,
          style: {
            color,
            alpha: shindoAlpha(s.shindo),
            label: `Intensidad ${mmiRoman(level)} · ${gcdKm(epicenter.lat, epicenter.lon, r.lat, r.lon).toFixed(0)} km`,
          },
        });
      }

      // The nearest region centre is often hundreds of km from the epicentre
      // (one sample per state), so a small quake would colour nothing. Tint the
      // closest region with the epicentral MMI as a coarse "affected state"
      // hint; the nested MMI bands show the real footprint on top of it.
      const epicenterMmi = estimateShaking(epicenter, epicenter, depth, eq.magnitude).mmi;
      if (nearest && epicenterMmi >= 2) {
        const prev = best.get(nearest.id);
        if (!prev || prev.shindo < 0.5) {
          best.set(nearest.id, {
            shindo: 0.5,
            style: {
              color: mmiColor(epicenterMmi),
              alpha: 0.3,
              label: `Epicentro cercano · MMI ${mmiRoman(epicenterMmi)}`,
            },
          });
        }
      }
    }
    if (best.size === 0) return null;
    const styles = new Map<string, RegionStyle & { label?: string }>();
    for (const [id, v] of best) styles.set(id, v.style);
    return styles;
  }, [liveQuakes, regionCenters]);

  useEffect(() => {
    if (mapReady) mapRef.current?.setChoropleth(regionStyles);
  }, [mapReady, regionStyles, mapRef]);

  const intensityFields = useMemo<QuakeIntensityField[]>(() => {
    return liveQuakes
      .filter((eq) => eq.magnitude >= SMALL_QUAKE_MAG)
      .map((eq) => ({ lat: eq.lat, lon: eq.lon, rings: quakeIntensityRings(eq) }))
      .filter((field) => field.rings.length > 0);
  }, [liveQuakes]);

  useEffect(() => {
    if (mapReady) mapRef.current?.setIntensityField(intensityFields);
  }, [mapReady, intensityFields, mapRef]);

  const hexCells = useMemo(() => {
    return liveQuakes.flatMap((eq) => (eq.magnitude < SMALL_QUAKE_MAG ? quakeHexShakemap(eq) : []));
  }, [liveQuakes]);

  useEffect(() => {
    if (mapReady) mapRef.current?.setHexShakemap(hexCells);
  }, [mapReady, hexCells, mapRef]);

  // Keep the station colours behind the primary quake's S wave. The index in
  // the map throttles rebuilds to once per second as the front advances.
  useEffect(() => {
    if (!mapReady) return;
    if (!primaryQuake) {
      mapRef.current?.setStationWaveGate(null);
      return;
    }
    const depthKm = Math.max(primaryQuake.depth || 10, 1);
    mapRef.current?.setStationWaveGate({
      lat: primaryQuake.lat,
      lon: primaryQuake.lon,
      depthKm,
      originMs: primaryQuake.origin,
      maxKm: visualWaveRadiusKm({
        lat: primaryQuake.lat,
        lon: primaryQuake.lon,
        depth: depthKm,
        mag: primaryQuake.magnitude,
      }),
    });
  }, [mapReady, primaryQuake, clock, mapRef]);

  const waveRings = useMemo<WaveRingSpec[]>(() => {
    if (liveQuakes.length === 0) return [];
    // Timestamp of the last animation tick (see `useAnimationClock`): pure to
    // read during render, so the rings stay in step with the shared clock.
    const now = clock;
    const rings: WaveRingSpec[] = [];
    for (const eq of liveQuakes) {
      const elapsed = (now - eq.origin) / 1000;
      const depth = Math.max(eq.depth || 10, 1);
      // The ring keeps advancing (it never freezes at the felt radius), but
      // once it is past the felt area it fades out over a margin. Small
      // events therefore disappear on their own, like GlobalQuake, instead of
      // leaving a giant circle on the map for minutes.
      const feltR = visualWaveRadiusKm({ lat: eq.lat, lon: eq.lon, depth, mag: eq.magnitude });
      const outerR = feltR + Math.max(200, eq.magnitude * 40);
      const pR = radiusForTravel(depth, elapsed, "P", 2500);
      const sR = radiusForTravel(depth, elapsed, "S", 2500);
      const fade = (r: number) => {
        if (r <= 0 || r >= outerR) return 0;
        if (r <= feltR) return 1;
        return 1 - (r - feltR) / (outerR - feltR);
      };
      const pA = fade(pR);
      const sA = fade(sR);
      if (pA > 0.01) rings.push({ lat: eq.lat, lon: eq.lon, wave: "P", radiusKm: pR, alpha: pA });
      if (sA > 0.01) rings.push({ lat: eq.lat, lon: eq.lon, wave: "S", radiusKm: sR, alpha: sA });
    }
    return rings;
  }, [liveQuakes, clock]);

  useEffect(() => {
    if (mapReady) mapRef.current?.setMultiWaves(waveRings);
  }, [mapReady, waveRings, mapRef]);
}

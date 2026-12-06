import type { Feature, FeatureCollection } from "geojson";
import { mmiStyle } from "@/domain/mmi";

export interface RegionCenter {
  id: string;
  iso: string;
  name: string;
  lon: number;
  lat: number;
}

export interface CityPreset {
  name: string;
  lat: number;
  lon: number;
}

export const HOME_PRESETS: CityPreset[] = [
  { name: "Caracas", lat: 10.48304, lon: -66.88477 },
  { name: "Mérida", lat: 8.58972, lon: -71.15611 },
  { name: "Cumaná", lat: 10.45397, lon: -64.18256 },
  { name: "Valencia", lat: 10.16202, lon: -68.00765 },
  { name: "Maracaibo", lat: 10.6417, lon: -71.6125 },
  { name: "San Cristóbal", lat: 7.76694, lon: -72.225 },
];

export const MMI_LEGEND = [
  { level: 1, label: "I" },
  { level: 2, label: "II" },
  { level: 3, label: "III" },
  { level: 4, label: "IV" },
  { level: 5, label: "V" },
  { level: 6, label: "VI" },
  { level: 7, label: "VII" },
  { level: 8, label: "VIII" },
  { level: 9, label: "IX" },
  { level: 10, label: "X+" },
].map((item) => ({ ...item, ...mmiStyle(item.level) }));

export const STATION_LEGEND = [
  { label: "Normal", color: "#22c55e" },
  { label: "Elevado", color: "#facc15" },
  { label: "Evento", color: "#f97316" },
  { label: "Fuerte", color: "#ef4444" },
  { label: "Extremo", color: "#e879f9" },
];

export const THRESHOLD_PRESETS = [
  { label: "Solo fuertes", minMag: 5.0, desc: "M 5.0+" },
  { label: "Equilibrado", minMag: 3.5, desc: "M 3.5+" },
  { label: "Todas", minMag: 2.0, desc: "M 2.0+" },
];

/** Seconds the simulated drill keeps its card on screen after the S arrival. */
export const DRILL_LINGER_SEC = 25;

export async function loadCapitals(): Promise<FeatureCollection> {
  const csv = await (await fetch("/geo/capitals.csv")).text();
  const features: Feature[] = [];
  for (const line of csv.trim().split(/\r?\n/).slice(1)) {
    const c = line.split(",");
    const lat = Number(c[2]);
    const lon = Number(c[3]);
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      features.push({
        type: "Feature",
        properties: { name: c[1] },
        geometry: { type: "Point", coordinates: [lon, lat] },
      });
    }
  }
  return { type: "FeatureCollection", features };
}

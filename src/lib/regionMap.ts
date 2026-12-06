/**
 * The map of the client: MapLibre GL drawing ONLY our own vector data plus
 * live GlobalQuake station markers, unconfirmed detection areas, TREM
 * choropleth, and simultaneous worldwide P/S wavefront rings.
 *
 *   regions.pmtiles  layer "a"  states / provinces  (id, iso, name)
 *                    layer "c"  country outline   (iso)
 */
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import type * as MaplibreTypes from "maplibre-gl";
import type { FeatureCollection } from "geojson";
import type { PMTiles as PmtilesArchive, Protocol as PmtilesProtocol } from "pmtiles";

import { waveTimeByDistance } from "@/domain/countdown";
import type { HexCell } from "@/domain/hexShake";
import { circlePolygon, gcdKm, wrapLon } from "./geo";
import type { StationTuple } from "./status";

/**
 * maplibre-gl plus pmtiles are by far the heaviest dependencies of the app and
 * they are only needed once a map container exists. They are therefore pulled
 * in through a dynamic import: the first paint ships the application shell and
 * the map runtime arrives in its own chunk (stylesheet included).
 */
let maplibregl!: typeof import("maplibre-gl");
let PmtilesArchiveCtor!: typeof import("pmtiles").PMTiles;
let PmtilesProtocolCtor!: typeof import("pmtiles").Protocol;
let protocol!: PmtilesProtocol;
let libsPromise: Promise<void> | null = null;

function ensureMapLibs(): Promise<void> {
  if (!libsPromise) {
    libsPromise = Promise.all([
      import("maplibre-gl"),
      import("maplibre-gl/dist/maplibre-gl.css"),
      import("pmtiles"),
    ])
      .then(([ml, , pm]) => {
        maplibregl = ml;
        PmtilesArchiveCtor = pm.PMTiles;
        PmtilesProtocolCtor = pm.Protocol;
        maplibregl.setWorkerUrl(workerUrl);
        protocol = new PmtilesProtocolCtor();
        try {
          maplibregl.addProtocol("pmtiles", protocol.tile);
        } catch {
          // Already registered (hot reload): the existing protocol is reused.
        }
      })
      .catch((err) => {
        libsPromise = null;
        throw err;
      });
  }
  return libsPromise;
}

const SEA = "#0C0E13";
const LAND = "#151821";
const STATE_LINE = "#252A36";
const COUNTRY_LINE = "#3F4B5E";
const ARCHIVE_KEY = "regions";
const WORLD_VIEW = { center: [-66.885, 14] as [number, number], zoom: 2.0 };
const HOME_ZOOM = 5.4;
type MMap = MaplibreTypes.Map;
const MAX_TILE_ZOOM = 9;

export const MAP_ATTRIBUTION =
  "Límites: <a href='https://www.geoboundaries.org/' target='_blank' rel='noreferrer'>geoBoundaries</a> " +
  "(CC BY 4.0, CC BY 3.0 IGO, ODbL o dominio público según el país)";

export interface RegionStyle {
  color: string;
  alpha: number;
}

export interface HoverRegion {
  name: string;
  iso: string;
  intensity?: string;
  lngLat?: { lat: number; lon: number };
}

export interface StationHover {
  code: string;
  ratio: number;
  eventMode: boolean;
  hasData: boolean;
}

export interface MapQuake {
  id: string;
  lat: number;
  lon: number;
  magnitude: number;
  title: string;
  detail: string;
  subdetail?: string;
  active?: boolean;
  drill?: boolean;
  selected?: boolean;
}

export interface WaveRingSpec {
  lat: number;
  lon: number;
  wave: "P" | "S";
  radiusKm: number;
  alpha: number;
}

/** The moving S-wave front used to keep station colours behind the wave. */
export interface StationWaveGate {
  lat: number;
  lon: number;
  depthKm: number;
  originMs: number;
  maxKm: number;
}

/** Nested MMI bands for one quake's modelled felt area. */
export interface QuakeIntensityField {
  lat: number;
  lon: number;
  rings: Array<{ mmi: number; radiusKm: number; color: string }>;
}

/** Axis-aligned rectangle of a JQuake-style detection area. */
export interface DetectionArea {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
  /** Cluster identity, used for the unconfirmed "?" marker. */
  uuid?: string;
  lat?: number;
  lon?: number;
  level?: number;
}

let archivePromise: Promise<PmtilesArchive> | null = null;
function loadRegionsArchive(): Promise<PmtilesArchive> {
  if (!archivePromise) {
    archivePromise = (async () => {
      await ensureMapLibs();
      const res = await fetch("/geo/regions.pmtiles");
      if (!res.ok) throw new Error(`regions.pmtiles: HTTP ${res.status}`);
      const data = await res.arrayBuffer();
      const archive = new PmtilesArchiveCtor({
        getKey: () => ARCHIVE_KEY,
        getBytes: async (offset, length) => ({ data: data.slice(offset, offset + length) }),
      });
      protocol.add(archive);
      return archive;
    })().catch((err) => {
      archivePromise = null;
      throw err;
    });
  }
  return archivePromise;
}

function stationLevel(ratio: number, flags: number): number {
  const eventMode = (flags & 1) !== 0;
  const hasData = (flags & 2) !== 0;
  if (!hasData && !eventMode) return 0;
  if (ratio >= 10000) return 5;
  if (ratio >= 1000) return 4;
  if (ratio >= 64 || (eventMode && ratio >= 24)) return 3;
  if (ratio >= 12 || eventMode) return 2;
  return hasData ? 1 : 0;
}

const TRIANGLE_SPECS: ReadonlyArray<{ id: string; fill: string; stroke: string; strokeWidth: number }> = [
  { id: "tri-0", fill: "#334155", stroke: "#090d13", strokeWidth: 1.8 },
  { id: "tri-1", fill: "#22c55e", stroke: "#090d13", strokeWidth: 2.0 },
  { id: "tri-2", fill: "#facc15", stroke: "#090d13", strokeWidth: 2.2 },
  { id: "tri-3", fill: "#f97316", stroke: "#ffffff", strokeWidth: 2.4 },
  { id: "tri-4", fill: "#ef4444", stroke: "#ffffff", strokeWidth: 2.6 },
  { id: "tri-5", fill: "#e879f9", stroke: "#ffffff", strokeWidth: 2.8 },
];

function createTriangleImageData(
  fill: string,
  stroke: string,
  strokeWidth: number,
): { width: number; height: number; data: Uint8Array } {
  const size = 32;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return { width: size, height: size, data: new Uint8Array(size * size * 4) };
  }
  ctx.clearRect(0, 0, size, size);
  ctx.beginPath();
  ctx.moveTo(16, 3.5);
  ctx.lineTo(26.8, 22.3);
  ctx.lineTo(5.2, 22.3);
  ctx.closePath();
  ctx.lineJoin = "round";
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = strokeWidth;
  ctx.strokeStyle = stroke;
  ctx.stroke();
  const img = ctx.getImageData(0, 0, size, size);
  return { width: size, height: size, data: new Uint8Array(img.data.buffer) };
}

function createHomeCrossImageData(): { width: number; height: number; data: Uint8Array } {
  const size = 32;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return { width: size, height: size, data: new Uint8Array(size * size * 4) };

  ctx.translate(size / 2, size / 2);
  ctx.lineCap = "round";
  const arm = 11;
  const path = new Path2D();
  path.moveTo(-arm, 0);
  path.lineTo(arm, 0);
  path.moveTo(0, -arm);
  path.lineTo(0, arm);

  // Dark halo first, then a crisp white cross: one small image replaces the
  // old DOM marker (halo + dot + label) with a single WebGL symbol.
  ctx.strokeStyle = "rgba(9,13,19,0.95)";
  ctx.lineWidth = 10;
  ctx.stroke(path);
  ctx.strokeStyle = "#f8fafc";
  ctx.lineWidth = 5;
  ctx.stroke(path);

  const img = ctx.getImageData(0, 0, size, size);
  return { width: size, height: size, data: new Uint8Array(img.data.buffer) };
}

function registerStationTriangles(map: MMap): void {
  for (const spec of TRIANGLE_SPECS) {
    if (!map.hasImage(spec.id)) {
      map.addImage(
        spec.id,
        createTriangleImageData(spec.fill, spec.stroke, spec.strokeWidth),
        { pixelRatio: 2 },
      );
    }
  }
  if (!map.hasImage("home-cross")) {
    map.addImage("home-cross", createHomeCrossImageData(), { pixelRatio: 2 });
  }
}

function quakeSignature(q: MapQuake): string {
  return `${q.lat.toFixed(4)}|${q.lon.toFixed(4)}|${q.magnitude.toFixed(2)}|${!!q.active}|${!!q.drill}|${!!q.selected}|${q.title}|${q.detail}|${q.subdetail ?? ""}`;
}

function applyQuakeElement(el: HTMLElement, q: MapQuake): void {
  const stroke = q.drill ? "#7C3AED" : "#E5484D";
  el.className =
    "quake-dot" +
    (q.active ? " quake-dot-active" : "") +
    (q.drill ? " quake-dot-drill" : "") +
    (q.selected ? " quake-dot-selected" : "");
  el.textContent = "";

  const svgNs = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNs, "svg");
  svg.setAttribute("width", "26");
  svg.setAttribute("height", "26");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("epicenter-x");

  const outer1 = document.createElementNS(svgNs, "line");
  outer1.setAttribute("x1", "5");
  outer1.setAttribute("y1", "5");
  outer1.setAttribute("x2", "19");
  outer1.setAttribute("y2", "19");
  outer1.setAttribute("stroke", "#FFFFFF");
  outer1.setAttribute("stroke-width", "5.5");
  outer1.setAttribute("stroke-linecap", "round");

  const outer2 = document.createElementNS(svgNs, "line");
  outer2.setAttribute("x1", "19");
  outer2.setAttribute("y1", "5");
  outer2.setAttribute("x2", "5");
  outer2.setAttribute("y2", "19");
  outer2.setAttribute("stroke", "#FFFFFF");
  outer2.setAttribute("stroke-width", "5.5");
  outer2.setAttribute("stroke-linecap", "round");

  const inner1 = document.createElementNS(svgNs, "line");
  inner1.setAttribute("x1", "5");
  inner1.setAttribute("y1", "5");
  inner1.setAttribute("x2", "19");
  inner1.setAttribute("y2", "19");
  inner1.setAttribute("stroke", stroke);
  inner1.setAttribute("stroke-width", "3");
  inner1.setAttribute("stroke-linecap", "round");

  const inner2 = document.createElementNS(svgNs, "line");
  inner2.setAttribute("x1", "19");
  inner2.setAttribute("y1", "5");
  inner2.setAttribute("x2", "5");
  inner2.setAttribute("y2", "19");
  inner2.setAttribute("stroke", stroke);
  inner2.setAttribute("stroke-width", "3");
  inner2.setAttribute("stroke-linecap", "round");

  svg.append(outer1, outer2, inner1, inner2);
  el.appendChild(svg);

  const label = document.createElement("span");
  label.className = "epicenter-mag-pill";
  label.textContent = `M ${q.magnitude.toFixed(1)}`;
  el.appendChild(label);
}

function buildPopupNode(q: MapQuake): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "map-popup";

  const titleEl = document.createElement("div");
  titleEl.className = "map-popup-title";
  titleEl.textContent = q.title;
  wrap.appendChild(titleEl);

  const detailEl = document.createElement("div");
  detailEl.className = "map-popup-detail";
  detailEl.textContent = q.detail;
  wrap.appendChild(detailEl);

  if (q.subdetail) {
    const subEl = document.createElement("div");
    subEl.className = "map-popup-sub";
    subEl.textContent = q.subdetail;
    wrap.appendChild(subEl);
  }
  return wrap;
}

export class RegionMap {
  private map: MMap;
  private quakeMarkers = new Map<string, MaplibreTypes.Marker>();
  private quakeSigs = new Map<string, string>();
  private clusterMarkers = new Map<string, MaplibreTypes.Marker>();
  private coloredIds = new Set<string>();
  private stationTuples: StationTuple[] = [];
  private stationVisible = true;
  private stationGate: StationWaveGate | null = null;
  private stationGateSig = "";
  private stationGateSec = -1;
  private hoveredId: string | number | null = null;
  private pickMode = false;
  onHover: ((info: HoverRegion | null) => void) | null = null;
  onStationHover: ((info: StationHover | null) => void) | null = null;
  onSelectQuake: ((id: string) => void) | null = null;
  onPickHome: ((lat: number, lon: number) => void) | null = null;
  onUserCameraMove: (() => void) | null = null;

  private constructor(map: MMap) {
    this.map = map;
  }

  /** Load the tiles and start the map. Rejects when WebGL is unavailable. */
  static async create(container: HTMLElement, capitals: FeatureCollection): Promise<RegionMap> {
    await ensureMapLibs();
    await loadRegionsArchive();

    const style: MaplibreTypes.StyleSpecification = {
      version: 8,
      sources: {
        regions: { type: "vector", url: `pmtiles://${ARCHIVE_KEY}`, promoteId: "id", maxzoom: MAX_TILE_ZOOM },
        capitals: { type: "geojson", data: capitals },
        ring: { type: "geojson", data: emptyCollection() },
        home: { type: "geojson", data: emptyCollection() },
        stations: { type: "geojson", data: emptyCollection() },
        detection: { type: "geojson", data: emptyCollection() },
        intensity: { type: "geojson", data: emptyCollection() },
        hex: { type: "geojson", data: emptyCollection() },
        waves: { type: "geojson", data: emptyCollection() },
      },
      layers: [
        { id: "sea", type: "background", paint: { "background-color": SEA } },
        {
          id: "land",
          type: "fill",
          source: "regions",
          "source-layer": "a",
          paint: {
            "fill-color": LAND,
            "fill-opacity": 1,
          },
        },
        {
          id: "choropleth",
          type: "fill",
          source: "regions",
          "source-layer": "a",
          paint: {
            "fill-color": ["coalesce", ["feature-state", "color"], "rgba(0,0,0,0)"],
            "fill-opacity": ["coalesce", ["feature-state", "alpha"], 0],
          },
        },
        {
          // Modelled felt area: nested MMI bands around the current hypocenter.
          id: "intensity-fill",
          type: "fill",
          source: "intensity",
          paint: {
            "fill-color": ["get", "color"],
            "fill-opacity": 0.24,
          },
        },
        {
          id: "intensity-line",
          type: "line",
          source: "intensity",
          paint: {
            "line-color": ["get", "color"],
            "line-width": 1,
            "line-opacity": 0.5,
          },
        },
        {
          // Small-quake shakemap: a mosaic of MMI-coloured hexagons.
          id: "hex-fill",
          type: "fill",
          source: "hex",
          paint: {
            "fill-color": ["get", "color"],
            "fill-opacity": 0.55,
          },
        },

        {
          id: "states",
          type: "line",
          source: "regions",
          "source-layer": "a",
          layout: { "line-join": "round", "line-cap": "round" },
          paint: {
            "line-color": STATE_LINE,
            "line-width": ["interpolate", ["linear"], ["zoom"], 2, 0.25, 5, 0.55, 9, 1.15],
          },
        },
        {
          id: "countries",
          type: "line",
          source: "regions",
          "source-layer": "c",
          layout: { "line-join": "round", "line-cap": "round" },
          paint: {
            "line-color": COUNTRY_LINE,
            "line-width": ["interpolate", ["linear"], ["zoom"], 2, 0.65, 5, 1.15, 9, 1.9],
          },
        },
        {
          id: "state-hover",
          type: "line",
          source: "regions",
          "source-layer": "a",
          layout: { "line-join": "round", "line-cap": "round" },
          paint: {
            "line-color": "#93c5fd",
            "line-width": 1.6,
            "line-opacity": ["case", ["boolean", ["feature-state", "hover"], false], 0.8, 0],
          },
        },
        {
          id: "capitals",
          type: "circle",
          source: "capitals",
          paint: {
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 3, 0.7, 7, 2.2],
            "circle-color": "#8fa1b5",
            "circle-opacity": 0.6,
          },
        },
        {
          id: "ring",
          type: "line",
          source: "ring",
          paint: { "line-color": "#2D7FF9", "line-width": 1.1, "line-opacity": 0.34 },
        },
        {
          // GlobalQuake-style event halo: a ring under every station that is
          // currently in event mode, coloured by its current level.
          id: "stations-event-ring",
          type: "circle",
          source: "stations",
          filter: ["==", ["get", "eventMode"], true],
          paint: {
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 1.5, 5, 6, 10, 10, 14],
            "circle-color": "rgba(0,0,0,0)",
            "circle-stroke-width": 1.7,
            "circle-stroke-color": [
              "match",
              ["get", "lvl"],
              0, "#334155",
              1, "#22c55e",
              2, "#facc15",
              3, "#f97316",
              4, "#ef4444",
              "#e879f9",
            ],
            "circle-stroke-opacity": 0.82,
          },
        },
        {
          id: "stations-layer",
          type: "symbol",
          source: "stations",
          layout: {
            "icon-image": ["concat", "tri-", ["to-string", ["get", "lvl"]]],
            "icon-allow-overlap": true,
            "icon-ignore-placement": true,
            "icon-anchor": "center",
            "symbol-sort-key": ["get", "lvl"],
            "icon-size": [
              "interpolate",
              ["linear"],
              ["zoom"],
              1.5,
              ["match", ["get", "lvl"], 0, 0.44, 1, 0.58, 2, 0.78, 3, 0.94, 4, 1.1, 1.26],
              6.0,
              ["match", ["get", "lvl"], 0, 0.68, 1, 0.9, 2, 1.14, 3, 1.3, 4, 1.48, 1.68],
            ],
          },
          paint: {
            "icon-opacity": [
              "match",
              ["get", "lvl"],
              0, 0.48,
              1, 0.9,
              0.98,
            ],
          },
        },
        {
          // Home: one simple cross, rendered by WebGL instead of a DOM marker.
          id: "home-cross-layer",
          type: "symbol",
          source: "home",
          layout: {
            "icon-image": "home-cross",
            "icon-allow-overlap": true,
            "icon-ignore-placement": true,
            "icon-anchor": "center",
            "icon-size": ["interpolate", ["linear"], ["zoom"], 2, 0.85, 7, 1.25],
          },
        },
        {
          // JQuake-style detection area: a crisp green rectangle around the
          // stations that triggered an unconfirmed detection.
          id: "detection-area",
          type: "line",
          source: "detection",
          paint: {
            "line-color": "#35E06B",
            "line-width": 2.5,
            "line-opacity": 0.95,
          },
        },
        {
          id: "wave-s-fill",
          type: "fill",
          source: "waves",
          filter: ["==", ["get", "wave"], "S"],
          paint: {
            "fill-color": "#E5484D",
            "fill-opacity": ["*", ["coalesce", ["get", "alpha"], 0], 0.06],
          },
        },
        {
          id: "wave-s",
          type: "line",
          source: "waves",
          filter: ["==", ["get", "wave"], "S"],
          layout: { "line-cap": "round" },
          paint: {
            "line-color": "#E5484D",
            "line-width": 3.4,
            "line-dasharray": [3, 2],
            "line-opacity": ["coalesce", ["get", "alpha"], 0],
          },
        },
        {
          // P on top: when both waves have reached their maximum radius they
          // overlap, and the dashed blue ring must remain visible over the S.
          id: "wave-p",
          type: "line",
          source: "waves",
          filter: ["==", ["get", "wave"], "P"],
          layout: { "line-cap": "round" },
          paint: {
            "line-color": "#2D7FF9",
            "line-width": 2.4,
            "line-dasharray": [2, 2],
            "line-opacity": ["*", ["coalesce", ["get", "alpha"], 0], 0.95],
          },
        },
      ],
    };

    const map = new maplibregl.Map({
      container,
      style,
      center: WORLD_VIEW.center,
      zoom: WORLD_VIEW.zoom,
      minZoom: 1.1,
      maxZoom: 14,
      attributionControl: false,
    });
    map.addControl(
      new maplibregl.AttributionControl({ compact: true, customAttribution: MAP_ATTRIBUTION }),
      "bottom-right",
    );
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");

    const region = new RegionMap(map);

    map.on("style.load", () => {
      registerStationTriangles(map);
    });
    map.on("styleimagemissing", (e: MaplibreTypes.MapStyleImageMissingEvent) => {
      if (e.id.startsWith("tri-")) {
        registerStationTriangles(map);
      }
    });

    map.on("movestart", (e: MaplibreTypes.MapLibreEvent & { originalEvent?: Event }) => {
      if (e.originalEvent) {
        region.onUserCameraMove?.();
      }
    });

    map.on("mousemove", "stations-layer", (e: MaplibreTypes.MapLayerMouseEvent) => {
      const f = e.features?.[0];
      if (!f) return;
      map.getCanvas().style.cursor = region.pickMode ? "crosshair" : "pointer";
      const p = f.properties as {
        code?: string;
        ratio?: number;
        eventMode?: boolean;
        hasData?: boolean;
      };
      region.onStationHover?.({
        code: String(p.code ?? ""),
        ratio: Number(p.ratio ?? 0),
        eventMode: Boolean(p.eventMode),
        hasData: Boolean(p.hasData),
      });
    });

    map.on("mouseleave", "stations-layer", () => {
      map.getCanvas().style.cursor = region.pickMode ? "crosshair" : "";
      region.onStationHover?.(null);
    });

    map.on("mousemove", "land", (e: MaplibreTypes.MapLayerMouseEvent) => {
      const f = e.features?.[0];
      if (!f) return;
      map.getCanvas().style.cursor = region.pickMode ? "crosshair" : "pointer";
      const nextId = f.id ?? null;
      if (region.hoveredId !== nextId) {
        if (region.hoveredId !== null) {
          map.setFeatureState(
            { source: "regions", sourceLayer: "a", id: region.hoveredId },
            { hover: false },
          );
        }
        if (nextId !== null) {
          map.setFeatureState(
            { source: "regions", sourceLayer: "a", id: nextId },
            { hover: true },
          );
        }
        region.hoveredId = nextId;
      }
      const p = f.properties as { name?: string; iso?: string };
      const state =
        nextId !== null
          ? map.getFeatureState({ source: "regions", sourceLayer: "a", id: nextId })
          : null;
      region.onHover?.({
        name: p.name ?? "",
        iso: p.iso ?? "",
        intensity: state && typeof state.label === "string" ? state.label : undefined,
        lngLat: { lat: e.lngLat.lat, lon: e.lngLat.lng },
      });
    });

    map.on("mouseleave", "land", () => {
      map.getCanvas().style.cursor = region.pickMode ? "crosshair" : "";
      if (region.hoveredId !== null) {
        map.setFeatureState(
          { source: "regions", sourceLayer: "a", id: region.hoveredId },
          { hover: false },
        );
        region.hoveredId = null;
      }
      region.onHover?.(null);
    });

    map.on("click", (e: MaplibreTypes.MapMouseEvent) => {
      if (!region.pickMode) return;
      region.onPickHome?.(
        Number(e.lngLat.lat.toFixed(5)),
        Number(wrapLon(e.lngLat.lng).toFixed(5)),
      );
    });

    await new Promise<void>((resolve, reject) => {
      map.once("load", () => {
        registerStationTriangles(map);
        resolve();
      });
      map.once("error", (e: MaplibreTypes.ErrorEvent) => reject(new Error(e.error?.message ?? "map error")));
    });
    return region;
  }

  /** Enable or disable click-on-map home picking. */
  setPickMode(on: boolean): void {
    this.pickMode = on;
    this.map.getCanvas().style.cursor = on ? "crosshair" : "";
  }

  /** Home cross and alert radius ring; optionally centres to world or home view. */
  setHome(lat: number, lon: number, radiusKm: number, centreMode: "world" | "home" | "none"): void {
    (this.map.getSource("home") as MaplibreTypes.GeoJSONSource | undefined)?.setData({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {},
          geometry: { type: "Point", coordinates: [wrapLon(lon), lat] },
        },
      ],
    });
    (this.map.getSource("ring") as MaplibreTypes.GeoJSONSource | undefined)?.setData(circlePolygon(lat, lon, radiusKm));
    if (centreMode === "home") {
      this.map.jumpTo({ center: [lon, lat], zoom: HOME_ZOOM });
    } else if (centreMode === "world") {
      this.map.jumpTo({ center: WORLD_VIEW.center, zoom: WORLD_VIEW.zoom });
    }
  }

  /** Smoothly fly back to the configured home marker. */
  recenterHome(lat: number, lon: number): void {
    this.map.flyTo({ center: [lon, lat], zoom: HOME_ZOOM, duration: 1000 });
  }

  /** Smoothly fly out to the global seismic overview. */
  setViewWorld(): void {
    this.map.flyTo({ center: WORLD_VIEW.center, zoom: WORLD_VIEW.zoom, duration: 1200 });
  }

  /** Render live GlobalQuake colored station dots on the WebGL layer. */
  setStations(tuples: StationTuple[], visible: boolean): void {
    this.stationTuples = tuples;
    this.stationVisible = visible;
    this.rebuildStations();
  }

  private rebuildStations(): void {
    if (this.map.getLayer("stations-layer")) {
      this.map.setLayoutProperty("stations-layer", "visibility", this.stationVisible ? "visible" : "none");
    }
    const src = this.map.getSource("stations") as MaplibreTypes.GeoJSONSource | undefined;
    if (!src || !this.stationVisible) return;

    const gate = this.stationGate;
    const now = Date.now();
    const features: GeoJSON.Feature[] = new Array(this.stationTuples.length);
    for (let i = 0; i < this.stationTuples.length; i++) {
      const [lon, lat, ratio, flags, code] = this.stationTuples[i];
      const hasData = (flags & 2) !== 0;
      const ahead = gate ? this.stationAheadOfWave(lat, lon, gate, now) : false;
      features[i] = {
        type: "Feature",
        properties: {
          code,
          ratio,
          eventMode: (flags & 1) !== 0,
          hasData,
          // A station that has not been reached by the S wave yet stays in its
          // "receiving" colour instead of flashing the live detection colour
          // ahead of the wavefront.
          lvl: ahead ? (hasData ? 1 : 0) : stationLevel(ratio, flags),
        },
        geometry: { type: "Point", coordinates: [wrapLon(lon), lat] },
      };
    }
    src.setData({ type: "FeatureCollection", features });
  }

  private stationAheadOfWave(lat: number, lon: number, gate: StationWaveGate, nowMs: number): boolean {
    const distKm = gcdKm(gate.lat, gate.lon, lat, lon);
    if (distKm > gate.maxKm) return false;
    return (nowMs - gate.originMs) / 1000 < waveTimeByDistance(gate.depthKm, distKm, "S");
  }

  /** Move the S-wave gate; rebuilds at most once per second while it travels. */
  setStationWaveGate(gate: StationWaveGate | null): void {
    const sig = gate ? `${gate.lat}|${gate.lon}|${gate.depthKm}|${gate.originMs}|${gate.maxKm}` : "";
    const sec = gate ? Math.floor((Date.now() - gate.originMs) / 1000) : -1;
    if (sig === this.stationGateSig && sec === this.stationGateSec) return;
    this.stationGateSig = sig;
    this.stationGateSec = sec;
    this.stationGate = gate;
    if (this.stationTuples.length > 0) this.rebuildStations();
  }

  /** Render JQuake-style detection areas while the movement is still unconfirmed. */
  setDetectionAreas(areas: DetectionArea[]): void {
    const src = this.map.getSource("detection") as MaplibreTypes.GeoJSONSource | undefined;
    if (!src) return;
    const features: GeoJSON.Feature[] = areas.map((a) => ({
      type: "Feature",
      properties: {},
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [a.minLon, a.minLat],
            [a.maxLon, a.minLat],
            [a.maxLon, a.maxLat],
            [a.minLon, a.maxLat],
            [a.minLon, a.minLat],
          ],
        ],
      },
    }));
    src.setData({ type: "FeatureCollection", features });
    this.syncClusterMarkers(areas);
  }

  /** "?" marker at every unconfirmed cluster centroid, alongside its green area. */
  private syncClusterMarkers(areas: DetectionArea[]): void {
    const live = new Set<string>();
    for (const area of areas) {
      if (!area.uuid || typeof area.lat !== "number" || typeof area.lon !== "number") continue;
      if (!Number.isFinite(area.lat) || !Number.isFinite(area.lon)) continue;
      live.add(area.uuid);
      let marker = this.clusterMarkers.get(area.uuid);
      if (!marker) {
        const root = document.createElement("div");
        const inner = document.createElement("div");
        inner.className = "cluster-marker";
        inner.title = "Movimiento detectado sin confirmar";
        const q = document.createElement("span");
        q.className = "cluster-q";
        q.textContent = "?";
        const tag = document.createElement("span");
        tag.className = "cluster-tag";
        inner.append(q, tag);
        root.appendChild(inner);
        marker = new maplibregl.Marker({ element: root, anchor: "center" })
          .setLngLat([wrapLon(area.lon), area.lat])
          .addTo(this.map);
        this.clusterMarkers.set(area.uuid, marker);
      } else {
        marker.setLngLat([wrapLon(area.lon), area.lat]);
      }
      const tag = marker.getElement().querySelector(".cluster-tag");
      if (tag) tag.textContent = `M? · Nivel ${area.level ?? 0}`;
    }
    for (const [uuid, marker] of this.clusterMarkers) {
      if (!live.has(uuid)) {
        marker.remove();
        this.clusterMarkers.delete(uuid);
      }
    }
  }

  /** Draw the small-quake MMI hexagon mosaic. */
  setHexShakemap(cells: HexCell[]): void {
    const src = this.map.getSource("hex") as MaplibreTypes.GeoJSONSource | undefined;
    if (!src) return;
    const features: GeoJSON.Feature[] = cells.map((cell) => ({
      type: "Feature",
      properties: { color: cell.color, mmi: cell.mmi },
      geometry: { type: "Polygon", coordinates: [cell.ring] },
    }));
    src.setData({ type: "FeatureCollection", features });
  }

  /** Draw the nested MMI bands that show how far each quake is felt. */
  setIntensityField(fields: QuakeIntensityField[]): void {
    const src = this.map.getSource("intensity") as MaplibreTypes.GeoJSONSource | undefined;
    if (!src) return;
    const features: GeoJSON.Feature[] = [];
    for (const field of fields) {
      const rings = [...field.rings]
        .filter((ring) => ring.radiusKm > 0.5)
        .sort((a, b) => b.radiusKm - a.radiusKm);
      for (let i = 0; i < rings.length; i++) {
        const outer = circlePolygon(field.lat, field.lon, rings[i].radiusKm, 128);
        const coordinates = [outer.coordinates[0]];
        if (i + 1 < rings.length) {
          const inner = circlePolygon(field.lat, field.lon, rings[i + 1].radiusKm, 128);
          // The hole must wind opposite to the outer ring for even-odd filling.
          coordinates.push([...inner.coordinates[0]].reverse());
        }
        features.push({
          type: "Feature",
          properties: { color: rings[i].color, mmi: rings[i].mmi },
          geometry: { type: "Polygon", coordinates },
        });
      }
    }
    src.setData({ type: "FeatureCollection", features });
  }

  /** Draw P and S wavefront rings for any number of simultaneous global earthquakes. */
  setMultiWaves(rings: WaveRingSpec[]): void {
    const src = this.map.getSource("waves") as MaplibreTypes.GeoJSONSource | undefined;
    if (!src) return;
    const features: GeoJSON.Feature[] = rings.map((w) => ({
      type: "Feature",
      properties: { wave: w.wave, alpha: Math.max(0, Math.min(1, w.alpha)) },
      geometry: circlePolygon(w.lat, wrapLon(w.lon), w.radiusKm, 180),
    }));
    src.setData({ type: "FeatureCollection", features });
  }

  /** Replace or update quake markers; updates element & popup when state changes. */
  setQuakes(quakes: MapQuake[]): void {
    const wanted = new Set(quakes.map((q) => q.id));
    for (const [id, marker] of this.quakeMarkers) {
      if (!wanted.has(id)) {
        marker.remove();
        this.quakeMarkers.delete(id);
        this.quakeSigs.delete(id);
      }
    }
    for (const q of quakes) {
      const lngLat: [number, number] = [wrapLon(q.lon), q.lat];
      const sig = quakeSignature(q);
      const existing = this.quakeMarkers.get(q.id);
      if (existing) {
        existing.setLngLat(lngLat);
        if (this.quakeSigs.get(q.id) !== sig) {
          const inner = existing.getElement().firstElementChild as HTMLElement | null;
          if (inner) applyQuakeElement(inner, q);
          existing.getPopup()?.setDOMContent(buildPopupNode(q));
          this.quakeSigs.set(q.id, sig);
        }
        continue;
      }

      // MapLibre owns the root element; className rewrites only touch the inner child.
      const el = document.createElement("div");
      const inner = document.createElement("div");
      el.appendChild(inner);
      applyQuakeElement(inner, q);
      el.addEventListener("click", () => {
        this.onSelectQuake?.(q.id);
      });

      const popup = new maplibregl.Popup({ offset: 14, closeButton: false }).setDOMContent(
        buildPopupNode(q),
      );
      const marker = new maplibregl.Marker({ element: el, anchor: "center" })
        .setLngLat(lngLat)
        .setPopup(popup)
        .addTo(this.map);
      this.quakeMarkers.set(q.id, marker);
      this.quakeSigs.set(q.id, sig);
    }
  }

  /** Colour every region by how hard it shakes; null clears the colours. */
  setChoropleth(styles: Map<string, RegionStyle & { label?: string }> | null): void {
    for (const id of this.coloredIds) {
      this.map.setFeatureState(
        { source: "regions", sourceLayer: "a", id },
        { color: null, alpha: null, label: null },
      );
    }
    this.coloredIds.clear();
    if (!styles) return;
    for (const [id, style] of styles) {
      this.map.setFeatureState({ source: "regions", sourceLayer: "a", id }, { ...style });
      this.coloredIds.add(id);
    }
  }

  /** Move the camera so both home and the epicentre are in view. */
  focus(lat: number, lon: number, homeLat: number, homeLon: number): void {
    const b = new maplibregl.LngLatBounds()
      .extend([wrapLon(lon), lat])
      .extend([homeLon, homeLat]);
    this.map.fitBounds(b, { padding: 110, maxZoom: 6.4, duration: 1400 });
  }

  /** Cinematic camera focus on an active global quake or cluster zone. */
  focusAction(lat: number, lon: number, radiusKm: number): void {
    const zoom = radiusKm >= 600 ? 3.8 : radiusKm >= 300 ? 4.6 : radiusKm >= 120 ? 5.4 : 6.2;
    this.map.flyTo({
      center: [wrapLon(lon), lat],
      zoom,
      duration: 1300,
    });
  }

  /** Focus a single earthquake point and open its popup if present. */
  focusPoint(lat: number, lon: number, id?: string): void {
    this.map.flyTo({
      center: [wrapLon(lon), lat],
      zoom: Math.max(this.map.getZoom(), 5.8),
      duration: 900,
    });
    if (id) {
      const marker = this.quakeMarkers.get(id);
      const popup = marker?.getPopup();
      if (marker && popup && !popup.isOpen()) {
        marker.togglePopup();
      }
    }
  }

  destroy(): void {
    this.map.remove();
  }
}

function emptyCollection(): FeatureCollection {
  return { type: "FeatureCollection", features: [] };
}
